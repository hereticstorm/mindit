# good first issues

a backlog of scoped tickets. create them on GitHub with the `good first issue` label (and the area label). each one should be doable in an evening.

---

## 1. web: friendly error when ollama isn't running

**labels:** `good first issue`, `area:web`, `area:providers`

right now a down ollama shows a raw `fetch failed` in the chat. detect it and show: "can't reach ollama at http://localhost:11434. run `ollama serve` and try again." keep the raw error behind a details toggle.

**files:** `apps/web/src/app/api/chat/route.ts`, `apps/web/src/components/chat/chat-app.tsx`

---

## 2. web: remember the selected model

**labels:** `good first issue`, `area:web`

store the model picker value in `localStorage` and restore it on load. ignore values that no longer exist in `/api/models`.

**files:** `apps/web/src/components/chat/chat-app.tsx`

---

## 3. web: copy button on assistant messages

**labels:** `good first issue`, `area:web`

add a small copy icon that appears on hover under each assistant message. use `navigator.clipboard.writeText` and show a check for 1.5s.

**files:** `apps/web/src/components/chat/chat-app.tsx`

---

## 4. web: clear chat button

**labels:** `good first issue`, `area:web`

a ghost button in the header that clears messages and resets the session cost. disable it while streaming. no confirm dialog needed if it only clears local state.

**files:** `apps/web/src/components/chat/chat-app.tsx`

---

## 5. providers: add a Together AI preset

**labels:** `good first issue`, `area:providers`

`TogetherProvider` is just `OpenAICompatibleProvider` with a name and base URL. add the class, export it, register it behind `TOGETHER_API_KEY`, and document it in `.env.example`.

**files:** `packages/llm-providers/src/adapters/`, `apps/web/src/lib/providers.ts`

---

## 6. providers: test the ollama error payload

**labels:** `good first issue`, `area:providers`, `tests`

we test the happy path and the `error` field, but not a non-2xx response. add a test that a 500 with a body becomes a `ProviderError` with the status set.

**files:** `packages/llm-providers/tests/ollama.test.ts`

---

## 7. providers: expose model labels

**labels:** `good first issue`, `area:providers`

`ProviderModel` has an optional `label`, but no adapter sets it. let ollama's `models` option accept `{ id, label }` and show the label in the picker.

**files:** `packages/llm-providers/src/types.ts`, `apps/web/src/components/chat/chat-app.tsx`

---

## 8. web: temperature and max tokens controls

**labels:** `good first issue`, `area:web`

a small "settings" popover with a temperature slider (0-2) and a max tokens input. send them to `/api/chat` (the route already accepts them through `ChatRequest` once wired) and keep the defaults sane.

**files:** `apps/web/src/components/chat/chat-app.tsx`, `apps/web/src/app/api/chat/route.ts`

---

## 9. web: custom 404 page

**labels:** `good first issue`, `area:web`, `design`

`not-found.tsx` in the brand voice. something like "this page is off-chain." a button back to `/chat`.

**files:** `apps/web/src/app/not-found.tsx`

---

## 10. docs: run mindit on a raspberry pi

**labels:** `good first issue`, `docs`

a short guide for a pi 5: docker compose, a small ollama model, expected tokens/sec, and what to turn off. add it to `docs/guides/`.

---

## 11. docs: replace the demo placeholder with a real GIF

**labels:** `good first issue`, `docs`, `design`

record 20 seconds: send a message, watch it stream, point at the cost counter. export a GIF under 5 MB, drop it at `docs/assets/demo.gif`, and update the README image.

---

## 12. ci: add a docker compose smoke test

**labels:** `good first issue`, `ci`

in GitHub Actions, build the web image and run `docker compose config` at minimum. stretch: boot ollama with a tiny model and curl `/api/models`. keep it under 10 minutes.

**files:** `.github/workflows/ci.yml`

---

## how to claim one

comment "i'd like this one" on the issue. no assignment ceremony needed. open a draft PR early if you want feedback.
