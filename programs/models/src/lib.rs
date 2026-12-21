//! mindit_models — compact, verifiable commitments for the living model network.
//!
//! This program stores hashes, roots and ownership — never weights. A
//! `ModelAccount` commits to a model version: who owns it, which version it
//! descends from, its artifact Merkle root and optional commitments to base
//! weights, adapter, dataset and evaluation artifacts.
//!
//! IMPORTANT: a registered hash proves a commitment to particular bytes. It does
//! not prove that a model was honestly trained, that its evaluation is honest,
//! or that the weights are useful. Verification of bytes happens off-chain
//! against the content-addressed vault and is then attested on this account by
//! an authorized signer.
//!
//! Account layout is bounded and carries a `layout_version` byte plus reserved
//! bytes so fields can be appended in a migration without breaking readers.

use anchor_lang::prelude::*;

declare_id!("83YUsgG4BQXoLpTkWX4is1RgHPyhv6Wf9owqmktrPRbY");

pub const LAYOUT_VERSION: u8 = 1;
pub const MAX_URI_LEN: usize = 200;
pub const MAX_LICENSE_LEN: usize = 64;
pub const MAX_ENDPOINT_LEN: usize = 160;
pub const MAX_ARTIFACTS: u16 = 64;

pub const KIND_BASE: u8 = 0;
pub const KIND_FINETUNE: u8 = 1;
pub const KIND_ADAPTER: u8 = 2;
pub const KIND_QUANTIZED: u8 = 3;
pub const KIND_RAG: u8 = 4;

#[program]
pub mod mindit_models {
    use super::*;

    /// create the singleton registry config. `admin` is the only key allowed to
    /// attest artifact verification for models it does not own.
    pub fn initialize_registry(ctx: Context<InitializeRegistry>) -> Result<()> {
        let config = &mut ctx.accounts.config;
        config.admin = ctx.accounts.admin.key();
        config.layout_version = LAYOUT_VERSION;
        config.model_count = 0;
        config.bump = ctx.bumps.config;
        Ok(())
    }

    /// register a new model version. the signer becomes the owner. `parent`
    /// must be an existing ModelAccount when provided (enforced by the caller /
    /// off-chain registry so branches stay consistent).
    pub fn register_model(ctx: Context<RegisterModel>, args: RegisterModelArgs) -> Result<()> {
        require!(args.artifact_root != [0u8; 32], ModelsError::EmptyCommitment);
        require!(args.artifact_count > 0 && args.artifact_count <= MAX_ARTIFACTS, ModelsError::BadArtifactCount);
        require!(args.kind <= KIND_RAG, ModelsError::InvalidKind);
        require!(args.metadata_uri.len() <= MAX_URI_LEN, ModelsError::UriTooLong);
        require!(args.license.len() <= MAX_LICENSE_LEN, ModelsError::LicenseTooLong);
        require!(args.endpoint.len() <= MAX_ENDPOINT_LEN, ModelsError::EndpointTooLong);
        require_keys_neq!(args.model_id_hash, [0u8; 32], ModelsError::EmptyCommitment);
        require_keys_neq!(args.version_hash, [0u8; 32], ModelsError::EmptyCommitment);

        let model = &mut ctx.accounts.model;
        model.layout_version = LAYOUT_VERSION;
        model.bump = ctx.bumps.model;
        model.owner = ctx.accounts.owner.key();
        model.kind = args.kind;
        model.model_id_hash = args.model_id_hash;
        model.family_hash = args.family_hash;
        model.version_hash = args.version_hash;
        model.parent = args.parent;
        model.artifact_root = args.artifact_root;
        model.base_hash = args.base_hash;
        model.adapter_hash = args.adapter_hash;
        model.dataset_hash = args.dataset_hash;
        model.eval_hash = args.eval_hash;
        model.artifact_count = args.artifact_count;
        model.metadata_uri = args.metadata_uri;
        model.license = args.license;
        model.endpoint = args.endpoint;
        model.published_at = Clock::get()?.unix_timestamp;
        model.verified = false;
        model.verified_at = 0;
        model.verified_by = Pubkey::default();
        model.reserved = [0u8; 32];

        let config = &mut ctx.accounts.config;
        config.model_count = config.model_count.checked_add(1).ok_or(ModelsError::Overflow)?;

        emit!(ModelRegistered {
            model: model.key(),
            owner: model.owner,
            parent: model.parent,
            kind: model.kind,
            artifact_root: model.artifact_root,
            layout_version: model.layout_version,
        });
        Ok(())
    }

    /// attest that the artifacts were re-hashed off-chain and match the
    /// committed root. allowed for the model owner or the registry admin.
    pub fn verify_model(ctx: Context<VerifyModel>) -> Result<()> {
        let model = &mut ctx.accounts.model;
        let signer = ctx.accounts.authority.key();
        require!(signer == model.owner || signer == ctx.accounts.config.admin, ModelsError::Unauthorized);

        model.verified = true;
        model.verified_at = Clock::get()?.unix_timestamp;
        model.verified_by = signer;

        emit!(ModelVerified {
            model: model.key(),
            verified_by: signer,
            artifact_root: model.artifact_root,
        });
        Ok(())
    }

    /// owner-only: point the model at an inference endpoint (openai-compatible).
    pub fn set_endpoint(ctx: Context<UpdateEndpoint>, endpoint: String) -> Result<()> {
        require!(endpoint.len() <= MAX_ENDPOINT_LEN, ModelsError::EndpointTooLong);
        require_keys_eq!(ctx.accounts.model.owner, ctx.accounts.owner.key(), ModelsError::Unauthorized);
        ctx.accounts.model.endpoint = endpoint;
        Ok(())
    }
}

#[derive(Accounts)]
pub struct InitializeRegistry<'info> {
    #[account(init, payer = admin, space = 8 + RegistryConfig::INIT_SPACE, seeds = [b"registry"], bump)]
    pub config: Account<'info, RegistryConfig>,
    #[account(mut)]
    pub admin: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(args: RegisterModelArgs)]
pub struct RegisterModel<'info> {
    #[account(mut, seeds = [b"registry"], bump = config.bump)]
    pub config: Account<'info, RegistryConfig>,
    #[account(
        init,
        payer = owner,
        space = 8 + ModelAccount::MAX_SIZE,
        seeds = [b"model", owner.key().as_ref(), &args.model_id_hash, &args.version_hash],
        bump
    )]
    pub model: Account<'info, ModelAccount>,
    #[account(mut)]
    pub owner: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct VerifyModel<'info> {
    #[account(seeds = [b"registry"], bump = config.bump)]
    pub config: Account<'info, RegistryConfig>,
    #[account(mut, seeds = [b"model", model.owner.as_ref(), &model.model_id_hash, &model.version_hash], bump = model.bump)]
    pub model: Account<'info, ModelAccount>,
    pub authority: Signer<'info>,
}

#[derive(Accounts)]
pub struct UpdateEndpoint<'info> {
    #[account(mut, seeds = [b"model", model.owner.as_ref(), &model.model_id_hash, &model.version_hash], bump = model.bump)]
    pub model: Account<'info, ModelAccount>,
    pub owner: Signer<'info>,
}

#[account]
#[derive(InitSpace)]
pub struct RegistryConfig {
    pub admin: Pubkey,
    pub layout_version: u8,
    pub bump: u8,
    pub model_count: u64,
}

#[account]
pub struct ModelAccount {
    pub layout_version: u8,
    pub bump: u8,
    pub owner: Pubkey,
    pub model_id_hash: [u8; 32],
    pub family_hash: [u8; 32],
    pub version_hash: [u8; 32],
    pub parent: Option<Pubkey>,
    pub kind: u8,
    pub artifact_root: [u8; 32],
    pub artifact_count: u16,
    pub base_hash: Option<[u8; 32]>,
    pub adapter_hash: Option<[u8; 32]>,
    pub dataset_hash: Option<[u8; 32]>,
    pub eval_hash: Option<[u8; 32]>,
    pub published_at: i64,
    pub verified: bool,
    pub verified_at: i64,
    pub verified_by: Pubkey,
    pub metadata_uri: String,
    pub license: String,
    pub endpoint: String,
    pub reserved: [u8; 32],
}

impl ModelAccount {
    /// fixed upper bound for the account: 8 discriminator + all fields with
    /// bounded string prefixes. keep this in sync with the struct above.
    pub const MAX_SIZE: usize = 1 + 1 + 32 + 32 + 32 + 32 + 33 + 1 + 32 + 2 + 33 * 4 + 8 + 1 + 8 + 32
        + (4 + MAX_URI_LEN) + (4 + MAX_LICENSE_LEN) + (4 + MAX_ENDPOINT_LEN) + 32;
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct RegisterModelArgs {
    pub kind: u8,
    pub model_id_hash: [u8; 32],
    pub family_hash: [u8; 32],
    pub version_hash: [u8; 32],
    pub parent: Option<Pubkey>,
    pub artifact_root: [u8; 32],
    pub artifact_count: u16,
    pub base_hash: Option<[u8; 32]>,
    pub adapter_hash: Option<[u8; 32]>,
    pub dataset_hash: Option<[u8; 32]>,
    pub eval_hash: Option<[u8; 32]>,
    pub metadata_uri: String,
    pub license: String,
    pub endpoint: String,
}

#[event]
pub struct ModelRegistered {
    pub model: Pubkey,
    pub owner: Pubkey,
    pub parent: Option<Pubkey>,
    pub kind: u8,
    pub artifact_root: [u8; 32],
    pub layout_version: u8,
}

#[event]
pub struct ModelVerified {
    pub model: Pubkey,
    pub verified_by: Pubkey,
    pub artifact_root: [u8; 32],
}

#[error_code]
pub enum ModelsError {
    #[msg("commitment must not be all zeroes")]
    EmptyCommitment,
    #[msg("artifact count must be between 1 and 64")]
    BadArtifactCount,
    #[msg("unknown model kind")]
    InvalidKind,
    #[msg("metadata uri is too long")]
    UriTooLong,
    #[msg("license is too long")]
    LicenseTooLong,
    #[msg("endpoint is too long")]
    EndpointTooLong,
    #[msg("signer is not allowed to do this")]
    Unauthorized,
    #[msg("numeric overflow")]
    Overflow,
}
