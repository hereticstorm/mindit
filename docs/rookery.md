# Rookery — the living-model network as a 3D archipelago

`/world` renders the **actual Mindit network state** as an interactive archipelago, built on
Fieldwork's procedural terrain/vegetation/Three.js stack. There is no separate fictional game
state: every island, settlement, connection and inspector field maps to an entity or event from
the same snapshot as `/network`.

```
mindit network state (vault · registry · agents · activity · ledger · servers)
        │  GET /api/world/state   →  buildWorldProjection(snapshot)
        ▼
islands     = model families (models grouped by `family`) + agent communities (`community:free-agents`)
settlements = registered model versions (structures/towers)  +  registered sandbox agents (houses + beacon)
edges       = lineage (parent → child model version) · bindings (agent → bound model) · activity flows
seed        = FNV-1a hash of the island id → Fieldwork GroveWorld seed
```

| visible element | real source |
|---|---|
| island | model family, or the community island for agents without a model |
| tower + floating gem | model version (gem colour by kind: base/adapter/finetune/quantized/rag; `serving` when a LoRA server is running) |
| house + beacon | sandbox agent (mint active · amber running · grey dormant) |
| violet/purple arc | model lineage (`parentKey`) |
| teal arc | agent bound to a model (`agent.modelKey`) |
| amber/mint flow pulse | activity event (`inference.completed`, `agent.task.completed`, `training.completed`) — amber = simulated sandbox, mint = live |
| inspector | lineage parent, evaluation before/after, artifacts, HF link, anchor attestation, agent budget/tasks, activity, ledger, serving state |

## what was added for Rookery

### 1. LoRA inference serving

- `python/lora_server.py` — loads base model + PEFT adapter (PyTorch + transformers + peft, MPS or CPU) and serves an
  OpenAI-compatible subset on `127.0.0.1`: `GET /health`, `GET /v1/models`, `POST /v1/chat/completions` (SSE streaming
  or plain JSON, greedy by default). Auto-exits after 15 min idle.
- `packages/network/src/lora-serve.ts` (`LoraServeManager`) — `startInferenceServer(modelKey)` materialises
  `adapter_model.safetensors` + `adapter_config.json` from the vault into `<dataDir>/serve/<model>/adapter`, picks a free
  port, spawns the server and waits for `/health`; `stopInferenceServer`; status list in the snapshot (`servers`).
- `POST /api/network/serve` `{action:"start"|"stop", modelKey}`; UI button **serve for chat** on the lineage tab
  (adapter versions) and in the Rookery inspector.
- `GET /api/models` adds a `LoRA (local)` provider whose model ids are the registered `modelKey`s while servers run
  (and becomes the default provider so the chat picker opens on it).
- `/api/chat` and `/api/research` resolve `providerId: "lora"` through `resolveInferenceProvider`
  (`apps/web/src/lib/inference.ts`) to that local server. Local LoRA requests are priced at
  `MINDIT_LORA_REQUEST_PRICE_USD` (default `$0.001`) provider cost → user charge ×1.30 → 20% creator share to
  `creator:<modelKey>`. The workspace sends `modelKey` for `lora` selections, so **usage picked in the UI pays the
  creator** in the simulated ledger.
- Verified end-to-end with `HuggingFaceTB/SmolLM2-135M-Instruct` + its real LoRA adapter: server load 3.7 s,
  `/api/chat` streamed 160 tokens in 4.4 s, charge $0.0013, creator share $0.00026, activity event logged.
  Quality is that of a 135M model fine-tuned on 14 short sentences — real, but not an assistant.

### 2. Sandbox agents, tasks and budgets (`packages/network/src/agents.ts`)

`Agent` is a distinct entity from a model version: persistent identity, optional `modelKey` binding, `islandId`,
bounded sandbox budget ($0.01–$5), task counters, status `active | running | dormant`, `simulated: true`.

- `POST /api/network/agents` → `register`, `task`, `dormant`, `reactivate`.
- Tasks: `inference` (deterministic sandbox result, debits the agent's ledger account with an idempotent key, 20% creator
  share if the bound model is owned by someone else; exhausts → failed + dormant), `maintenance` (free), `contribution`
  (submits through the real contribution lifecycle; duplicate/privacy rejections fail the task).
- Registration grants the budget as simulated ledger credit (`agent:<id>:budget`); nothing is real money.
- `pnpm demo` now also registers two agents (`atlas` → adapted tiny model, `hermes` → base) so the world has settlements
  out of the box.

### 3. Activity log (`packages/network/src/activity.ts`)

Append-only JSONL at `<dataDir>/activity.jsonl`, each event hash-linked to the previous one (`prev`/`hash`), with
`seq`, `ts`, `type`, `origin: "live" | "simulated"`, actor, target, summary, data. Types: `model.registered`,
`model.verified`, `training.completed`, `inference.completed`, `contribution.submitted`, `contribution.accepted`,
`ledger.settlement`, `agent.registered|task.started|task.completed|task.failed|dormant|reactivated`.
Written by the network facade and by `apps/web/src/lib/accounting.ts` (`inference.completed`); integrity is verified on
every snapshot (`activityIntegrity`).

### 4. Fieldwork reuse

Unmodified Fieldwork modules are vendored under `apps/web/src/vendor/fieldwork/` (see `NOTICE.md`, MIT, upstream commit
`42a467f`): `grove/world.js` (GroveWorld chunked heightfield + procedural island heights), `grove/ecosystem.js`
(deterministic vegetation placement), `grove/meshes.js` (low-poly vegetation geometries), `grove/people.js` (not yet
used), `world/vendor/three.module.min.js` (Three r170). Fieldwork has no Mindit knowledge. Rookery's integration layer is
`apps/web/src/components/world/scene.ts` + `rookery.tsx` + `apps/web/src/lib/world.ts` / `apps/web/src/app/api/world/state`.

## the world (`/world`)

- **islands** generated with `new GroveWorld(seed)` per family/community, rendered as vertex-coloured terrain meshes with
  skirts (one draw call per island), positioned on a golden-angle spiral (1 island centred, more spread outward).
- **vegetation** from `placeEcosystem(world)` → global `InstancedMesh` pools (pines, broadleaf, birch, bushes, rocks,
  grass, flowers) — one draw call per geometry. 518 instances for the demo island, 979 with two islands.
- **ocean**: large plane with animated wave shader (adapted from Grove's water material) + seabed plane.
- **day/night**: sun position/intensity, hemisphere light, sky + fog colour, water tint, stars and beacon emissive
  intensity interpolate across a 150 s auto cycle or scripted phase; toggle auto/day/night in the top bar.
- **settlements**: stylised low-poly structures (model = stepped tower + floating octahedron gem, agent = house + pulsing
  beacon), invisible hit spheres for picking; canvas-texture sprite labels that keep constant screen size and fade with distance.
- **overlays**: `lineage` (violet arcs with travelling pulses), `flows` (bindings + activity pulses), `labels`.
- **interaction**: drag orbit, shift/right-drag pan, wheel zoom, click a settlement or island → inspector; search box
  filters settlements/agents/models and flies the camera; `/` overview resets. Inspector actions call the real APIs
  (run sandbox task, dormant/reactivate, start/stop LoRA server) and refresh state.
- **refresh**: state polls every 20 s; the scene rebuilds only when islands/settlements change, so label/activity updates
  never reset your camera; structural changes rebuild the scene.

### quality presets

| preset | pixel ratio | shadows | grass + flowers |
|---|---|---|---|
| high | up to 1.75 (mobile 1.4) | yes (2048 shadow map) | all |
| medium | 1.25 | no | 65 % of instances |
| low | 1.0 | no | hidden |

Measured in **headless Chrome (SwiftShader, no GPU)** with 2 islands / 5 settlements: 57 draw calls, 75,364 triangles,
979 vegetation instances, 61 geometries, 9.5 MB JS heap, ~43–46 fps. With 1 island: 48–50 draw calls, ~38.7k triangles,
518 instances, ~8.7 MB heap. These are software-rendering numbers for scene complexity tracking — not device benchmarks.

### cinematic mode + recording

- deterministic 22 s timeline (`TIMELINE_SECONDS = 22` in `scene.ts`): open water → approach island → island settlement →
  rise to archipelago → network activity → zoom into the selected/active settlement → wide night view.
- camera pose, daylight phase, overlays and pulses are pure functions of the timeline seconds (independent of wall-clock
  time); the HUD shows stage name, elapsed seconds and a progress bar.
- **record 16:9** (1280×720) / **record 9:16** (720×1280): canvas capture via `canvas.captureStream(30)` + `MediaRecorder`
  (VP9/VP8 WebM), downloads `rookery-cinematic-{16x9|9x16}.webm`. Recording advances the same deterministic timeline.
  Requires a browser with MediaRecorder + WebM; no video file is committed to the repo.
- preview playback is real-time; use the buttons in the cinematic HUD.

### ambient sound

Optional procedural ocean noise (WebAudio filtered-noise buffer + 0.11 Hz LFO swell), toggled by the speaker button; no
audio asset is shipped and no audio starts without a click.

## try it

```bash
pnpm demo                                  # fills .mindit with tiny-lm + 2 sandbox agents
pnpm --filter @mindit/web dev              # open http://localhost:3000/world
```

LoRA path:

```bash
pnpm demo:lora                             # real adapter in .mindit-lora
MINDIT_DATA_DIR=.mindit-lora MINDIT_HF_HOME=.lora-cache pnpm --filter @mindit/web dev
# /network → lineage → adapter → "serve for chat"   (or Rookery inspector → serve for chat)
# /chat → model picker → "LoRA (local) · <modelKey>" → send a message
```

## debug hooks & verification

`window.__rookery` exposes `getStats()`, `getState()`, `select(id)`, `setTimeline(seconds | null)`, `getScene()` for
deterministic screenshots and measurements. Session screenshots (headless Chrome): `rookery-01-overview.png`,
`rookery-02-agent-inspector.png`, `rookery-03-agent-task.png`, `rookery-04…08-cine-*.png`.

Tests: `apps/web/tests/world.test.ts` (projection from a real demo network + unbound-agent community island),
`packages/network/tests/agents-activity.test.ts` (activity hash chain, agent budgets, creator share, dormancy,
contribution tasks, LoRA serve manager contract).

## honest limits

- the archipelago is designed for a handful of islands; hundreds of families would need terrain LOD / chunk streaming
  (GroveWorld's own chunking is used for generation, each island is then merged into one mesh).
- settlement labels can overlap when settlements sit close together; hide `labels` if it gets busy.
- GroveWeather (rain/fog/storm) is not wired; atmosphere is day/night + fog + water shader.
- wind is visible as gentle water movement and subtle vegetation pool rotation, not per-blade shader wind.
- audio is synthetic noise, not an ocean recording.
- WebM recording needs `MediaRecorder` support; no video file was produced inside the headless session (browser capture
  is the delivery mechanism) and portrait recording resizes the canvas only while recording.
- visual quality is stylised low-poly, not a AAA renderer; agent task results are clearly-labelled sandbox simulation.
