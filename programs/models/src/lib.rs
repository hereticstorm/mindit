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

declare_id!("wkpjYYcViwr7uLq6QoHn9FxQqDY13gViBWCCMPhBrn2");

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

/// settlement batches cap the receipt count so totals stay bounded and cheap.
pub const MAX_RECEIPTS_PER_BATCH: u32 = 100_000;
/// contribution kinds: research_note(0) training_example(1) agent_trajectory(2)
/// eval_example(3) correction(4) knowledge(5) — mirrors packages/network.
pub const MAX_CONTRIBUTION_KIND: u8 = 5;
pub const AGENT_STATUS_ACTIVE: u8 = 0;
pub const AGENT_STATUS_DORMANT: u8 = 1;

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
        require!(args.model_id_hash != [0u8; 32], ModelsError::EmptyCommitment);
        require!(args.version_hash != [0u8; 32], ModelsError::EmptyCommitment);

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

    /// create the settlement head. The head is a singleton that orders every
    /// SettlementBatch on-chain: each batch points at the previous one, so the
    /// full settlement history is a linked list that anyone can walk.
    pub fn initialize_settlement(ctx: Context<InitializeSettlement>) -> Result<()> {
        let head = &mut ctx.accounts.head;
        head.layout_version = LAYOUT_VERSION;
        head.bump = ctx.bumps.head;
        head.authority = ctx.accounts.authority.key();
        head.batch_count = 0;
        head.last_batch = Pubkey::default();
        head.total_usage_micros = 0;
        head.total_creator_micros = 0;
        head.total_treasury_micros = 0;
        head.reserved = [0u8; 32];
        Ok(())
    }

    /// commit a settlement batch: a Merkle root over per-usage receipts plus the
    /// aggregate micro-USD totals. No funds move here — this is the public,
    /// tamper-evident commitment that the off-chain ledger batch exists and what
    /// it totalled at settlement time. Receipt inclusion is proven off-chain
    /// against `merkle_root`.
    pub fn settle_batch(ctx: Context<SettleBatch>, args: SettleBatchArgs) -> Result<()> {
        require!(args.batch_id_hash != [0u8; 32], ModelsError::EmptyCommitment);
        require!(args.batch_hash != [0u8; 32], ModelsError::EmptyCommitment);
        require!(args.merkle_root != [0u8; 32], ModelsError::EmptyCommitment);
        require!(
            args.receipt_count > 0 && args.receipt_count <= MAX_RECEIPTS_PER_BATCH,
            ModelsError::BadReceiptCount
        );
        let split = args
            .creator_micros
            .checked_add(args.treasury_micros)
            .ok_or(ModelsError::Overflow)?;
        require!(split <= args.usage_micros, ModelsError::InvalidSplit);
        require!(args.period_end >= args.period_start, ModelsError::InvalidPeriod);

        let head = &mut ctx.accounts.head;
        require_keys_eq!(head.authority, ctx.accounts.authority.key(), ModelsError::Unauthorized);

        let batch = &mut ctx.accounts.batch;
        batch.layout_version = LAYOUT_VERSION;
        batch.bump = ctx.bumps.batch;
        batch.authority = ctx.accounts.authority.key();
        batch.batch_id_hash = args.batch_id_hash;
        batch.batch_hash = args.batch_hash;
        batch.merkle_root = args.merkle_root;
        batch.receipt_count = args.receipt_count;
        batch.usage_micros = args.usage_micros;
        batch.creator_micros = args.creator_micros;
        batch.treasury_micros = args.treasury_micros;
        batch.prev_batch = head.last_batch;
        batch.sequence = head.batch_count.checked_add(1).ok_or(ModelsError::Overflow)?;
        batch.period_start = args.period_start;
        batch.period_end = args.period_end;
        batch.settled_at = Clock::get()?.unix_timestamp;
        batch.reserved = [0u8; 32];

        head.batch_count = batch.sequence;
        head.last_batch = batch.key();
        head.total_usage_micros = head
            .total_usage_micros
            .checked_add(args.usage_micros)
            .ok_or(ModelsError::Overflow)?;
        head.total_creator_micros = head
            .total_creator_micros
            .checked_add(args.creator_micros)
            .ok_or(ModelsError::Overflow)?;
        head.total_treasury_micros = head
            .total_treasury_micros
            .checked_add(args.treasury_micros)
            .ok_or(ModelsError::Overflow)?;

        emit!(BatchSettled {
            batch: batch.key(),
            authority: batch.authority,
            merkle_root: batch.merkle_root,
            receipt_count: batch.receipt_count,
            usage_micros: batch.usage_micros,
            creator_micros: batch.creator_micros,
            treasury_micros: batch.treasury_micros,
            sequence: batch.sequence,
        });
        Ok(())
    }

    /// permissionless attestation that a contribution was accepted, including
    /// its content hashes, reward and the dataset manifest it went into. The
    /// attester key is part of the PDA, so independent validators can each
    /// attest the same contribution without overwriting one another.
    pub fn attest_contribution(ctx: Context<AttestContribution>, args: AttestContributionArgs) -> Result<()> {
        require!(args.contribution_id_hash != [0u8; 32], ModelsError::EmptyCommitment);
        require!(args.author_hash != [0u8; 32], ModelsError::EmptyCommitment);
        require!(args.content_hash != [0u8; 32], ModelsError::EmptyCommitment);
        require!(args.normalized_hash != [0u8; 32], ModelsError::EmptyCommitment);
        require!(args.dataset_hash != [0u8; 32], ModelsError::EmptyCommitment);
        require!(args.kind <= MAX_CONTRIBUTION_KIND, ModelsError::InvalidKind);

        let attestation = &mut ctx.accounts.attestation;
        attestation.layout_version = LAYOUT_VERSION;
        attestation.bump = ctx.bumps.attestation;
        attestation.attester = ctx.accounts.attester.key();
        attestation.contribution_id_hash = args.contribution_id_hash;
        attestation.author_hash = args.author_hash;
        attestation.content_hash = args.content_hash;
        attestation.normalized_hash = args.normalized_hash;
        attestation.dataset_hash = args.dataset_hash;
        attestation.reward_micros = args.reward_micros;
        attestation.kind = args.kind;
        attestation.attested_at = Clock::get()?.unix_timestamp;
        attestation.reserved = [0u8; 32];

        emit!(ContributionAttested {
            attestation: attestation.key(),
            attester: attestation.attester,
            contribution_id_hash: attestation.contribution_id_hash,
            content_hash: attestation.content_hash,
            reward_micros: attestation.reward_micros,
        });
        Ok(())
    }

    /// register an on-chain budget policy for an agent. The authority (owner)
    /// is the only key allowed to record tasks or change the status. Budgets
    /// are integer micro-USD units — in this build they mirror sandbox credit,
    /// not real funds.
    pub fn register_agent(ctx: Context<RegisterAgent>, args: RegisterAgentArgs) -> Result<()> {
        require!(args.agent_id_hash != [0u8; 32], ModelsError::EmptyCommitment);
        require!(args.budget_micros > 0, ModelsError::ZeroAmount);
        require!(args.max_task_micros > 0, ModelsError::ZeroAmount);
        require!(args.max_task_micros <= args.budget_micros, ModelsError::TaskExceedsMax);
        if let Some(model_key_hash) = args.model_key_hash {
            require!(model_key_hash != [0u8; 32], ModelsError::EmptyCommitment);
        }

        let now = Clock::get()?.unix_timestamp;
        let policy = &mut ctx.accounts.policy;
        policy.layout_version = LAYOUT_VERSION;
        policy.bump = ctx.bumps.policy;
        policy.authority = ctx.accounts.authority.key();
        policy.agent_id_hash = args.agent_id_hash;
        policy.model_key_hash = args.model_key_hash;
        policy.budget_micros = args.budget_micros;
        policy.spent_micros = 0;
        policy.max_task_micros = args.max_task_micros;
        policy.tasks_completed = 0;
        policy.tasks_failed = 0;
        policy.status = AGENT_STATUS_ACTIVE;
        policy.created_at = now;
        policy.updated_at = now;
        policy.reserved = [0u8; 32];

        emit!(AgentRegistered {
            policy: policy.key(),
            authority: policy.authority,
            agent_id_hash: policy.agent_id_hash,
            budget_micros: policy.budget_micros,
            max_task_micros: policy.max_task_micros,
        });
        Ok(())
    }

    /// record one agent task and debit its cost from the on-chain budget. The
    /// program — not the server — enforces the caps: a task that would push
    /// `spent_micros` over `budget_micros`, or cost more than `max_task_micros`,
    /// is rejected, and each task id can only be recorded once (PDA receipt).
    pub fn record_agent_task(ctx: Context<RecordAgentTask>, args: RecordAgentTaskArgs) -> Result<()> {
        require!(args.task_id_hash != [0u8; 32], ModelsError::EmptyCommitment);
        require!(args.cost_micros <= ctx.accounts.policy.max_task_micros, ModelsError::TaskExceedsMax);

        let policy = &mut ctx.accounts.policy;
        require_keys_eq!(policy.authority, ctx.accounts.authority.key(), ModelsError::Unauthorized);
        require!(policy.status == AGENT_STATUS_ACTIVE, ModelsError::AgentNotActive);

        let spent = policy
            .spent_micros
            .checked_add(args.cost_micros)
            .ok_or(ModelsError::Overflow)?;
        require!(spent <= policy.budget_micros, ModelsError::BudgetExceeded);

        let now = Clock::get()?.unix_timestamp;
        policy.spent_micros = spent;
        if args.success {
            policy.tasks_completed = policy.tasks_completed.checked_add(1).ok_or(ModelsError::Overflow)?;
        } else {
            policy.tasks_failed = policy.tasks_failed.checked_add(1).ok_or(ModelsError::Overflow)?;
        }
        policy.updated_at = now;

        let receipt = &mut ctx.accounts.task;
        receipt.layout_version = LAYOUT_VERSION;
        receipt.bump = ctx.bumps.task;
        receipt.agent = policy.key();
        receipt.task_id_hash = args.task_id_hash;
        receipt.cost_micros = args.cost_micros;
        receipt.success = args.success;
        receipt.completed_at = now;
        receipt.reserved = [0u8; 32];

        emit!(AgentTaskRecorded {
            policy: policy.key(),
            task: receipt.key(),
            task_id_hash: receipt.task_id_hash,
            cost_micros: receipt.cost_micros,
            success: receipt.success,
            spent_micros: policy.spent_micros,
            budget_micros: policy.budget_micros,
        });
        Ok(())
    }

    /// owner-only: put an agent policy to sleep or wake it up.
    pub fn set_agent_status(ctx: Context<SetAgentStatus>, status: u8) -> Result<()> {
        require!(
            status == AGENT_STATUS_ACTIVE || status == AGENT_STATUS_DORMANT,
            ModelsError::InvalidAgentStatus
        );
        let policy = &mut ctx.accounts.policy;
        require_keys_eq!(policy.authority, ctx.accounts.authority.key(), ModelsError::Unauthorized);
        policy.status = status;
        policy.updated_at = Clock::get()?.unix_timestamp;

        emit!(AgentStatusChanged { policy: policy.key(), status });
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

#[derive(Accounts)]
pub struct InitializeSettlement<'info> {
    #[account(init, payer = authority, space = 8 + SettlementHead::SIZE, seeds = [b"settlement_head"], bump)]
    pub head: Account<'info, SettlementHead>,
    #[account(mut)]
    pub authority: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(args: SettleBatchArgs)]
pub struct SettleBatch<'info> {
    #[account(mut, seeds = [b"settlement_head"], bump = head.bump)]
    pub head: Account<'info, SettlementHead>,
    #[account(
        init,
        payer = authority,
        space = 8 + SettlementBatch::SIZE,
        seeds = [b"batch", args.batch_id_hash.as_ref()],
        bump
    )]
    pub batch: Account<'info, SettlementBatch>,
    #[account(mut)]
    pub authority: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(args: AttestContributionArgs)]
pub struct AttestContribution<'info> {
    #[account(
        init,
        payer = attester,
        space = 8 + ContributionAttestation::SIZE,
        seeds = [b"attestation", args.contribution_id_hash.as_ref(), attester.key().as_ref()],
        bump
    )]
    pub attestation: Account<'info, ContributionAttestation>,
    #[account(mut)]
    pub attester: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(args: RegisterAgentArgs)]
pub struct RegisterAgent<'info> {
    #[account(init, payer = authority, space = 8 + AgentPolicy::SIZE, seeds = [b"agent", args.agent_id_hash.as_ref()], bump)]
    pub policy: Account<'info, AgentPolicy>,
    #[account(mut)]
    pub authority: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(args: RecordAgentTaskArgs)]
pub struct RecordAgentTask<'info> {
    #[account(mut, seeds = [b"agent", policy.agent_id_hash.as_ref()], bump = policy.bump)]
    pub policy: Account<'info, AgentPolicy>,
    #[account(
        init,
        payer = authority,
        space = 8 + AgentTaskReceipt::SIZE,
        seeds = [b"agent_task", policy.key().as_ref(), &args.task_id_hash],
        bump
    )]
    pub task: Account<'info, AgentTaskReceipt>,
    #[account(mut)]
    pub authority: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SetAgentStatus<'info> {
    #[account(mut, seeds = [b"agent", policy.agent_id_hash.as_ref()], bump = policy.bump)]
    pub policy: Account<'info, AgentPolicy>,
    pub authority: Signer<'info>,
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
    #[msg("receipt count must be between 1 and 100000")]
    BadReceiptCount,
    #[msg("creator + treasury split cannot exceed usage")]
    InvalidSplit,
    #[msg("period end must not be before period start")]
    InvalidPeriod,
    #[msg("unknown agent status")]
    InvalidAgentStatus,
    #[msg("amount must be greater than zero")]
    ZeroAmount,
    #[msg("agent task cost exceeds the per-task cap")]
    TaskExceedsMax,
    #[msg("agent task would exceed the on-chain budget")]
    BudgetExceeded,
    #[msg("agent policy is not active")]
    AgentNotActive,
}

/// Singleton head of the settlement chain. `last_batch` points at the most
/// recent SettlementBatch; each batch stores its own `prev_batch`, forming an
/// append-only linked list of settlement commitments.
#[account]
pub struct SettlementHead {
    pub layout_version: u8,
    pub bump: u8,
    pub authority: Pubkey,
    pub batch_count: u64,
    pub last_batch: Pubkey,
    pub total_usage_micros: u64,
    pub total_creator_micros: u64,
    pub total_treasury_micros: u64,
    pub reserved: [u8; 32],
}

impl SettlementHead {
    pub const SIZE: usize = 1 + 1 + 32 + 8 + 32 + 8 + 8 + 8 + 32; // 130
}

/// One settled batch. `merkle_root` is the root over receipt leaves (see
/// packages/network/src/receipts.ts); `batch_hash` matches the off-chain ledger
/// batch hash. Amounts are integer micro-USD.
#[account]
pub struct SettlementBatch {
    pub layout_version: u8,
    pub bump: u8,
    pub authority: Pubkey,
    pub batch_id_hash: [u8; 32],
    pub batch_hash: [u8; 32],
    pub merkle_root: [u8; 32],
    pub receipt_count: u32,
    pub usage_micros: u64,
    pub creator_micros: u64,
    pub treasury_micros: u64,
    pub prev_batch: Pubkey,
    pub sequence: u64,
    pub period_start: i64,
    pub period_end: i64,
    pub settled_at: i64,
    pub reserved: [u8; 32],
}

impl SettlementBatch {
    pub const SIZE: usize = 2 + 32 + 32 * 3 + 4 + 8 * 3 + 32 + 8 + 8 * 3 + 32; // 254
}

/// Signed claim that a contribution was accepted into a dataset version and
/// earned a (simulated) reward. `attester` is part of the PDA seeds so several
/// validators can attest the same contribution independently.
#[account]
pub struct ContributionAttestation {
    pub layout_version: u8,
    pub bump: u8,
    pub attester: Pubkey,
    pub contribution_id_hash: [u8; 32],
    pub author_hash: [u8; 32],
    pub content_hash: [u8; 32],
    pub normalized_hash: [u8; 32],
    pub dataset_hash: [u8; 32],
    pub reward_micros: u64,
    pub kind: u8,
    pub attested_at: i64,
    pub reserved: [u8; 32],
}

impl ContributionAttestation {
    pub const SIZE: usize = 2 + 32 + 32 * 5 + 8 + 1 + 8 + 32; // 243
}

/// On-chain budget policy for an agent. The program enforces
/// `spent_micros + cost <= budget_micros` and `cost <= max_task_micros` when
/// tasks are recorded, so a compromised coordinator cannot overspend the cap.
#[account]
pub struct AgentPolicy {
    pub layout_version: u8,
    pub bump: u8,
    pub authority: Pubkey,
    pub agent_id_hash: [u8; 32],
    pub model_key_hash: Option<[u8; 32]>,
    pub budget_micros: u64,
    pub spent_micros: u64,
    pub max_task_micros: u64,
    pub tasks_completed: u32,
    pub tasks_failed: u32,
    pub status: u8,
    pub created_at: i64,
    pub updated_at: i64,
    pub reserved: [u8; 32],
}

impl AgentPolicy {
    pub const SIZE: usize = 2 + 32 + 32 + 33 + 8 * 3 + 4 * 2 + 1 + 8 * 2 + 32; // 180
}

/// Per-task receipt. Unique per (agent policy, task id hash), so replaying a
/// task can never be counted twice.
#[account]
pub struct AgentTaskReceipt {
    pub layout_version: u8,
    pub bump: u8,
    pub agent: Pubkey,
    pub task_id_hash: [u8; 32],
    pub cost_micros: u64,
    pub success: bool,
    pub completed_at: i64,
    pub reserved: [u8; 32],
}

impl AgentTaskReceipt {
    pub const SIZE: usize = 2 + 32 + 32 + 8 + 1 + 8 + 32; // 115
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct SettleBatchArgs {
    pub batch_id_hash: [u8; 32],
    pub batch_hash: [u8; 32],
    pub merkle_root: [u8; 32],
    pub receipt_count: u32,
    pub usage_micros: u64,
    pub creator_micros: u64,
    pub treasury_micros: u64,
    pub period_start: i64,
    pub period_end: i64,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct AttestContributionArgs {
    pub contribution_id_hash: [u8; 32],
    pub author_hash: [u8; 32],
    pub content_hash: [u8; 32],
    pub normalized_hash: [u8; 32],
    pub dataset_hash: [u8; 32],
    pub reward_micros: u64,
    pub kind: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct RegisterAgentArgs {
    pub agent_id_hash: [u8; 32],
    pub model_key_hash: Option<[u8; 32]>,
    pub budget_micros: u64,
    pub max_task_micros: u64,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct RecordAgentTaskArgs {
    pub task_id_hash: [u8; 32],
    pub cost_micros: u64,
    pub success: bool,
}

#[event]
pub struct BatchSettled {
    pub batch: Pubkey,
    pub authority: Pubkey,
    pub merkle_root: [u8; 32],
    pub receipt_count: u32,
    pub usage_micros: u64,
    pub creator_micros: u64,
    pub treasury_micros: u64,
    pub sequence: u64,
}

#[event]
pub struct ContributionAttested {
    pub attestation: Pubkey,
    pub attester: Pubkey,
    pub contribution_id_hash: [u8; 32],
    pub content_hash: [u8; 32],
    pub reward_micros: u64,
}

#[event]
pub struct AgentRegistered {
    pub policy: Pubkey,
    pub authority: Pubkey,
    pub agent_id_hash: [u8; 32],
    pub budget_micros: u64,
    pub max_task_micros: u64,
}

#[event]
pub struct AgentTaskRecorded {
    pub policy: Pubkey,
    pub task: Pubkey,
    pub task_id_hash: [u8; 32],
    pub cost_micros: u64,
    pub success: bool,
    pub spent_micros: u64,
    pub budget_micros: u64,
}

#[event]
pub struct AgentStatusChanged {
    pub policy: Pubkey,
    pub status: u8,
}
