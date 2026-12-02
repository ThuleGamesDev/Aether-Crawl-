# MOTM R6F6 — Repository cleanup and browser build hardening

## Scope and baseline

R6F6 is a repository and compatibility pass only. It adds no gameplay features and changes no save schema. The branch `codex/r6f6-repository-cleanup` starts from `main` at `6c088a1bbf726b0d3c577c7732241df0b3103c41` (merged PR #34, R6F5).

The audited foreign commit is `ccfbbf05ffbb376906c21ce5e94d33bdc07759c6`, compared with parent `bbe3361614024b774315c697f63da8dd1d71b1a8`. It added 13 Syndicate source files plus `bun.lock` and changed the package manifest and metadata. No active Maze module imported those source files. `lucide-react` was only used by those files and was not needed by the Maze runtime.

## Repository and asset audit

The active application starts at `index.html` → `index.tsx` → `App.tsx` and uses the solo `FPSGameRuntime`, `SceneRenderer`, `mazeSave`, asset registry, and local generated rig/VFX manifests. The older party and initiative code remains in the repository as inactive history and migration/test support; it was not broadly removed. `tsconfig.json` remains strict and still checks runtime, scripts, and tests, so this cleanup does not hide type errors by narrowing the compile scope.

`Dockerfile` and `nginx.conf` exist as empty files. They are unused placeholders; this pass did not invent container behavior. The Vite development server remains on `0.0.0.0:3000`.

The baseline Git tree contained 467 files and 30,967,246 bytes. The R6F6 tree contains 387 files and 11,242,136 bytes, excluding `.git`, `node_modules`, `dist`, browser artifacts, and scratch work. That is a net reduction of 19,725,110 bytes (about 63.7%). `public/` fell from 27,327,587 to 7,662,600 bytes, a reduction of 19,664,987 bytes.

| Asset group | Classification | Result |
| --- | --- | --- |
| `public/assets/maze/` (111 files, 200,384 bytes) | Active | Retained; registry and manifests reference this runtime art. |
| `public/assets/enemies/` (28 files, 5,565,366 bytes) | Fallback | Retained; legacy enemy sprites still render when the character atlas fails. |
| Painted environment and hand studies (5 `.webp` files) | Development reference | Retained and documented in `docs/INITIATIVE_AND_PAINTED_LOOK.md`. |
| Older `environments/`, `hands/`, `props/`, `vfx/` content | Unreferenced | Removed 73 files: 36 environment, 8 hand, 20 prop, and 9 VFX images. |

The removed unreferenced images accounted for 19,664,987 bytes. No files under the active `maze/` registry or enemy fallback directory were removed. The R6F5 hand, weapon, corpse, and Palace assets remain unchanged.

## Dependency and install strategy

Before this pass, the repository had no npm lockfile and contained the foreign Bun lockfile. `npm install` generated `package-lock.json`; `bun.lock` was removed. The runtime dependencies React, React DOM, and Three.js did not change. `lucide-react` was removed.

The old Vite 5 / Vitest 1 development toolchain had five npm audit findings, including two critical advisories. The affected build/test toolchain was moved to Vite 8.4.1, `@vitejs/plugin-react` 6.3.1, Vitest 5.1.2, and Node type definitions 24. This was a targeted security/reproducibility update; it adds no dependency. The full audit now reports zero vulnerabilities.

Supported local engines are Node.js `^22.12.0 || ^24.0.0` and npm `>=10 <12`. The clean install was performed after deleting `node_modules`. The sandbox's default npm cache path under `/home/agent/.npm` was not writable, so the successful clean install used `npm ci --cache /tmp/motm-npm-cache --prefer-online`. Registry access worked and the lockfile was unchanged by this install.

## Runtime and asset delivery changes

`services/assetUrl.ts` resolves canonical `/assets/...` paths through Vite's `BASE_URL`. The asset manager now reports requested and resolved URLs, state, decoded dimensions, and fallback use in development; production does not emit persistent asset diagnostics. A missing atlas still activates the existing legacy enemy fallback.

WebGL 2 startup failures now show the prompt's English compatibility message. Application initialization failures return to the menu with a visible error. Existing pointer-lock denial handling and drag-to-look fallback remain in place. Save warnings continue to preserve invalid or unsupported local data without deleting it.

The save key remains `maze_of_the_minotaur_fps_r2a_save_v2`; the save version remains 8. No migration or gameplay ID change was introduced. A browser save/continue check retained the stable `BARBARIAN` storage ID for the displayed Myrmidon class, and restored Floor 1 after reload.

## CI and verification

`.github/workflows/ci.yml` now has a standard Node 24 validation job and a separate Playwright browser-smoke job. Both use `npm ci`; neither requires credentials. The browser job installs Chromium and runs the current runtime smoke plus the deterministic R6F1 WebGL visibility/fallback fixture.

| Verification | Result |
| --- | --- |
| `npm ci` from removed `node_modules` | Passed with the writable `/tmp` npm cache override. |
| `npm run typecheck` | Passed. Strict scope remains unchanged. |
| `npm test` | Passed: 39 files, 354 tests. |
| `npm run build` | Passed with Vite 8.4.1. |
| `npm audit --audit-level=low` | Passed: zero vulnerabilities. |
| `CHROMIUM_PATH=/usr/bin/chromium npm run test:run` | Passed: current runtime flow and deterministic fixture; 34 browser captures (5 runtime, 29 R6F1). |
| Production preview at `/` | Passed: menu, Myrmidon WebGL 2 canvas, JS bundle, and character PNG returned successfully with no page or HTTP errors. |
| `/studio-preview/` build and preview | Passed with matching `--base=/studio-preview/`; HTML, JS, CSS, and PNG used the prefix and correct MIME types. |

The current runtime browser flow checks the Maze title/menu, Myrmidon entry, WebGL 2, loaded character atlas, visible hands, enemy visuals, inventory, version-8 save, graphics-quality persistence after reload, and Continue Run. The R6F1 fixture checks enemy pixel visibility and occlusion at two resolutions, hand/equipment visuals through attack phases, and atlas-failure fallback. It produces 29 captures under ignored `artifacts/`.

The legacy `scripts/maze-r2a-smoke.cjs` remains unchanged and is not included in the current aggregate runner: it waits for an old menu before navigating to the app and then expects the pre-R6 save/UI. Its version-2 migration tests still run in `npm test`; the new R6F6 driver covers the current version-8 UI. This avoids rewriting the historical test while keeping the current browser gate usable.

The minified build still reports its advisory for chunks larger than 500 kB: Three.js is about 552 kB and the app chunk about 709 kB. This is not a build failure; code splitting is a later optimization. Direct in-game mouse attack execution was not conclusively confirmed in the browser flow; the deterministic attack-phase fixture passed, but input-level attack acceptance remains open.

## Compatibility limits, risks, and open checks

The shared graphical Chromium environment does not provide WebGL 2. It displayed the new compatibility message on New Run, and returning to the main menu worked. Headless Playwright Chromium with SwiftShader did provide WebGL 2 and passed the runtime and production-preview checks. The user-facing cloud browser result and software-rendered test are therefore distinct.

Google AI Studio was not available for a direct import/start test. Its embedded preview permissions for WebGL 2, pointer lock, local storage, and audio remain unconfirmed; compatibility is not claimed as fully accepted until that external check passes. Target-GPU timing and R6F5 visual acceptance also remain open. No runtime AI/API service, API key, or new dependency was introduced.

The browser suite uses the existing Playwright dependency. The old `scripts/maze-r2a-smoke.cjs` and its v2 migration assertions remain preserved; its version-2 migration contract is covered by `tests/fpsR2A.test.ts`. The current aggregated browser driver follows the version-8 game UI and save flow. The manifests, assets, and fallback behavior are covered without requiring the user to run Python generators.
