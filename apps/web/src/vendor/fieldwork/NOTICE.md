# Fieldwork vendored modules

Extracted from Fieldwork (https://github.com/lewodro/fieldwork) at commit `42a467f` (MIT, see LICENSE).

- `grove/world.js` — GroveWorld chunked heightfield, procedural island heights, noise helpers
- `grove/ecosystem.js` — deterministic vegetation placement
- `grove/meshes.js` — low-poly vegetation geometries (Three.js)
- `grove/people.js` — islanders (kept for completeness, not yet used by Rookery settlements)
- `world/vendor/three.module.min.js` — vendored Three.js r170 (MIT)

These files are unmodified copies. Rookery's own renderer lives in
`apps/web/src/components/world/` and only *consumes* these modules through the
small integration layer there; Fieldwork has no knowledge of Mindit.
