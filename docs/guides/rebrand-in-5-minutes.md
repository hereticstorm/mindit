# rebrand in 5 minutes

mindit is meant to be forked. here's the full checklist, in order.

## 1. the name and voice

- `MINDIT_APP_NAME` in `.env` - shown in metadata and UI.
- `apps/web/src/app/layout.tsx` - title, description, open graph.
- `apps/web/src/app/page.tsx` - hero copy, feature blurbs, footer.
- `apps/web/src/components/chat/chat-app.tsx` - small in-product strings.
- keep the voice lowercase, playful, minimal. or don't. it's your product.

## 2. the look

- `apps/web/tailwind.config.ts` - `brand` and `mint` colors, fonts.
- `apps/web/src/app/globals.css` - the CSS variables (`--background`, `--primary`, ...).
- `apps/web/src/components/ui/*` - shadcn primitives, safe to restyle.
- replace `docs/assets/demo.svg` with your own demo.

three colors are enough: background, one accent, one "money" color.

## 3. the plumbing

- `package.json` names (`mindit`, `@mindit/web`, `@mindit/llm-providers`) - optional, but do it before you publish packages.
- anchor program name `mindit_credits` and `MINDIT_CREDITS_PROGRAM_ID` - phase 3.
- `MINDIT_*` env prefix - keep it or rename it globally with `grep -r MINDIT_`.
- `MINDIT_APP_URL` - your domain.

## 4. the legal-ish bits

- update `LICENSE` copyright line (MIT keeps the original notice too).
- update `SECURITY.md` and `CODE_OF_CONDUCT.md` contact emails.
- pick your own domain and point `metadataBase` at it.

## 5. ship it

```bash
pnpm typecheck && pnpm test && pnpm build
docker compose up --build
```

deploy, set env in your host, and you're a different product.
