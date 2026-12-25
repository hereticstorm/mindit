# contributing to mindit

first: thanks. this is meant to be a friendly repo, not a gatekept one.

## setup

```bash
corepack enable
pnpm install
cp .env.example .env
pnpm --filter @mindit/web dev
```

you'll want ollama running locally (`ollama serve` + `ollama pull llama3.2:1b`) or a `DEEPSEEK_API_KEY` in `.env`.

## before you open a PR

```bash
pnpm typecheck
pnpm test
pnpm build
```

all three should be green. if you touched the anchor program (phase 3+), also run `anchor test`.

## what to work on

- browse issues labelled [`good first issue`](https://github.com/hereticstorm/mindit/issues?q=is%3Aissue+label%3A%22good+first+issue%22)
- [docs/good-first-issues.md](docs/good-first-issues.md) has a backlog of scoped ideas
- big changes: open an issue first so we can talk about the shape

## style

- typescript strict, no `any` unless it's genuinely unknown
- brand voice in UI copy is lowercase, playful, minimal
- keep providers behind `packages/llm-providers` - the web app should never import an adapter directly
- no secrets, ever. if you need a key, add it to `.env.example` as an empty value

## commits

conventional commits please (`feat:`, `fix:`, `docs:`, `chore:`). we use semantic-release, so the prefix matters.

## conduct

be decent. see [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
