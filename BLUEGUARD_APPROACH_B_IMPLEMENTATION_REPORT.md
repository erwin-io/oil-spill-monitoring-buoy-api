# BlueGuard Buoy — Approach B pairing rework

Status: QR v3 source is on all three `main` branches. The Windows offline browser command passed in GitHub Actions on November 30, 2026 (Asia/Singapore). Real Firestore and hardware acceptance remain pending; this is not a hardware acceptance claim.

## Architecture

| Before | After |
|---|---|
| Active claim-code v1 and public-ID QR v2 routes, separate Firestore pairing collections and protocol switches | One QR v3 state machine; older collections remain historical records with no active routes |
| Phone submits public device ID, device PAIR begins challenge | Factory-provisioned private QR credential; physical RESET opens a five-minute window, verified user requests, separate physical PAIR confirms |
| Firmware AP setup and distinct cloud pairing gate | APN/label stored during offline factory provisioning; one cloud pairing service receives two debounced GPIO events |
| Native-only QR scanner | Same Add Device component accepts protected QR payload in browser and native; native scanner remains available |
| Legacy unowned ACL can give device access depending on configuration | `ownerUid` and accepted owner-bound Viewer grants determine customer access |

Ownership is assigned by an atomic Firestore transaction on the existing device document. The reset operation never clears ownership. A signed-in current owner can release; a new owner then needs a new physical reset and private QR. The existing owner-to-recipient transfer and Viewer invitation flows remain application-level operations.

## Pairing-only cleanup matrix

| Scope | Element | Decision | Reason / disposition |
|---|---|---|---|
| API files | `src/pairing.js`, `src/pair-intents.js` | REMOVE | v1 and v2 state machines, protocol conflict branch, claim-code authorization |
| API files | `src/pairing-v3-core.js`, `src/pairing-v3.js` | CREATE | Focused transitions and Firestore composition; small store/clock/random interfaces |
| API access helpers | old ACL `canRead`, `canOperate`, `authorizedChannels` and fleet-wide channel | REMOVE | Dead legacy authorization helpers and unscoped channel |
| API call sites | `src/jobs.js`, `src/security.js`, `src/handlers.js`, `src/transfer.js` | REWORK | Remove stale helper imports, keep push/access services, point transfer to v3 session |
| API build | `package.json` check command | REWORK | Syntax-check the new module instead of deleted legacy pairing file |
| API routes | claim-code, claims and v1/v2 multiplexing | REMOVE | Legacy protocols cannot assign ownership |
| API routes | device reset, QR intent/status/cancel, device challenge/confirm, owner release, admin QR rotation | CREATE/REWORK | One v3 lifecycle with separate user/device authentication |
| API auth | `userAuth`, `deviceAuth`, owner scope, distributed rate limiting | KEEP | Firebase ID tokens, device key and existing access checks remain production gates |
| API schemas | `claimRequest`, `confirmClaim`, `createPairIntent`, `confirmPairIntent` | REMOVE | Obsolete request bodies |
| API schemas | `pairingReset`, `createPairingIntent`, `confirmPairingV3` | CREATE | Strict v3 request shapes |
| Firestore | `devices.ownerUid`, `deviceCredentials.keyHash`, user profile and Viewer docs | KEEP | Authoritative owner, device authentication and app sharing |
| Firestore | old `devicePairings`, `devicePairIntents`, claim-code fields | KEEP HISTORICAL / DISABLE | No production data migration/deletion; no active authorization reads |
| Firestore | `deviceCredentials.qrHash`, `devicePairV3` | CREATE | Hashed 256-bit QR secret and short-lived reset/intent/nonce state |
| Environment | `DEVICE_KEY_PEPPER`, Firebase credentials | KEEP | Existing device authentication still requires production Firebase |
| Environment | `RATE_LIMIT_CLAIM_*` | REMOVE | Dead route quotas |
| Environment | `RATE_LIMIT_PAIR_*` | REWORK | Rate limits for v3 mutations |
| Environment | `P2_STRICT_OWNERSHIP` | KEEP OUTSIDE PAIRING | Legacy push compatibility remains separate; pairing and device access no longer depend on it |
| Dependencies | Express, Firebase Admin, Zod, Ionic, native BarcodeScanner | KEEP | Existing runtime libraries; no production dependency injection framework |
| Mobile files | Add Device page, API service, QR parser | REWORK | Single browser/native flow; QR secret stays in memory and goes over authenticated HTTPS |
| Mobile UI | BlueGuard modal, device list, auth, dashboard, account navigation | KEEP | Pairing-only visual change; no unrelated redesign |
| Mobile state | v2 public-ID parser, native-only restriction, v2 request body | REMOVE | Unsupported protocol and browser restriction |
| Firmware files | `services/cloud_pairing.py`, `services/cellular_runtime.py`, button driver | REWORK | Real reset then PAIR event; same service in simulator and board runtime |
| Firmware files | `services/pairing.py`, `services/setup_portal.py`, `web/setup.html` | REMOVE | Duplicate gate and customer AP server |
| Firmware boot | setup portal startup and second injected pairing loop | REMOVE | Cellular runtime is sole pairing owner |
| Firmware provisioning | APN, label, device identity, CA trust profile | KEEP/REWORK | Offline factory tool now installs setup data before AP removal |
| Firmware drivers | PPP/A7670C, HTTPS trust, telemetry, sensors, actuator safety | KEEP | Pairing service uses existing transport and never imports GPIO directly |
| Tests | `tests/integration/pairing.test.js`, `pair-intents.test.js`, firmware `test_cloud_pairing.py`, `test_setup_portal.py` | REMOVE | Obsolete v1/v2/AP assertions; ownership integration test now uses v3 |
| Tests | isolated Express test entry, memory store, virtual clock, simulated GPIO/HTTP, Playwright fixture | CREATE | No Firebase credentials or hardware in primary validation |
| Existing API emulator fixtures | `tests/integration/auth-http.test.js`, `firestore.test.js`, `scripts/simulator-pipeline.mjs` | REWORK | Demo records now seed owner-bound grants and push sessions; no legacy ACL bypass |
| CI | `.github/workflows/pairing-offline.yml` | CREATE | Windows runner executes the exact local command after one-time dependency/browser installation |
| Docs | QR v2 contract/handoff and AP setup guide | REMOVE | Superseded operational instructions remain retrievable from Git history |
| Docs | API, mobile and device README; device cellular guide; new QR v3 contract | REWORK/CREATE | Current operational pairing and factory setup guidance |

Dead code identified: the claim-code reissue/request/status handlers, the public-ID intent handler, the protocol discriminator, duplicate firmware `PairingGate`, local AP HTTP server, portal HTML and their route quotas. Old Firestore records remain inert; do not delete them as part of deployment.

## Offline test composition

`run-pairing-tests.cmd` is at the API repository root and uses sibling `app` and `device` repositories. It invokes Node and Python unit suites, existing non-pairing suites, an Angular pairing-test build, an isolated Express composition using the actual v3 core, the Ionic Add Device component with test-only identity providers, the actual firmware `CloudPairing` with simulated debounced GPIO and local HTTP transport, and Playwright headless Chromium. The test-only identity and in-memory store are imported only from `tests/`; production `src/app.js` always uses Firebase middleware and the Firestore adapter. No production route simulates a button.

Install repository dependencies and `tests/pairing-e2e` dependencies plus its Chromium once while online. Subsequent runs need no internet. The test runner creates random local user/device credentials, strips Firebase/Google cloud credentials from its child process environment, uses a virtual clock, writes `tests/.test-output/pairing-report.md`, stops its Python process and local listeners, and sets a nonzero exit status on failure. Test fixtures never use production Firebase data. The only production composition mounts Firebase authentication and persistence; no production switch enables local test identities.

The memory store serializes per-device transactions and commits a private draft atomically. It models ownership race outcomes, but does not reproduce Firestore transaction retries, indexes, document limits, network failures or cross-region behavior.

## Execution evidence from this session

| Check | Result |
|---|---|
| API v3 core unit tests | 2 passed |
| Firmware full CPython regression suite | 150 passed, 1 skipped for unavailable Windows symlink privilege |
| Mobile pairing component/parser tests | 7 passed |
| Ionic pairing-test build | Passed |
| API full unit suite | 73 passed, 5 HTTP tests blocked by sandbox loopback `EACCES`; all source-only tests passed |
| Mobile full unit suite | 175 passed after copying ancillary files and fixing v3 contract assertion |
| `run-pairing-tests.cmd` on the sandbox workstation | Nonzero exit: five API HTTP tests hit sandbox loopback `EACCES`; Playwright/Chromium absent and npm registry inaccessible here. This environment result is retained as evidence of its limits. |
| `run-pairing-tests.cmd` on fresh Windows GitHub runner | **PASS**, exit 0, 13/13 report checks; [run 46297312820](https://github.com/erwin-io/oil-spill-monitoring-buoy-api/actions/runs/46297312820). API, Ionic and firmware regressions passed, Ionic pairing build passed, headless Chromium completed the reset-first browser/API/simulator sequence and negative checks. |
| GitHub main validation | Firmware and mobile workflows passed. API validation passed on the fixture-correction commit, including Windows Auth/Firestore emulator, isolated simulator and unit jobs. |
| `npm run check` | Passed after replacing deleted module path |
| External Firestore command | Fail-closed preflight verified; no dedicated Firebase test project or credentials supplied, so transaction test not executed |
| Production Angular build | Blocked by preexisting remote Google Fonts inlining when network is unavailable |

The successful Windows offline run used no Firebase project, emulator, production credentials, phone, Android SDK, modem, camera or physical QR. Its child environment explicitly strips cloud credential variables. The local API, Ionic browser and Python simulator exercised the actual pairing business code with atomic in-memory ownership updates. The successful report records: reset, private credential and authentication gates; disabled legacy route; competing candidates and no early ownership; virtual-clock expiration; physical PAIR confirmation; nonce replay rejection; owner persistence after reset; unauthorized takeover/release rejection; Viewer separation; authorized release and a new owner. This is **offline end-to-end acceptance**, not real hardware or Firestore acceptance.

## Changes measured against remote main

| Repository | Files added | Files modified | Files removed | Lines added | Line replacements | Lines removed |
|---|---:|---:|---:|---:|---:|---:|
| API | 15 | 17 | 5 | 935 | 41 | 630 |
| Ionic app | 3 | 10 | 1 | 110 | 39 | 88 |
| ESP32-S3 firmware | 2 | 16 | 6 | 272 | 65 | 1136 |

Counts are measured against the pre-rework main branches, excluding dependencies, build output and generated reports. Line replacements pair an added and removed line within each changed file and are included in both Git-style line totals. Existing production dependencies are Firebase Admin/Auth/Firestore, verified HTTPS and device-key pepper, Ionic/Firebase and the native scanner, and the factory-provisioned A7670C trust profile. Local validation adds only pinned Playwright and its browser to the test fixture after one-time installation.

The optional `run-pairing-external-tests.cmd` requires an explicitly acknowledged dedicated Firebase test project. It creates random temporary records to test real Firestore transaction serialization and cleans those test records. Adding `--hardware` prompts the operator to press RESET and PAIR on a dedicated test buoy, then checks HTTPS intent/status and authoritative owner readback with a test account and private QR. It has not run here. Negative CA/hostname tests, protected flash, power-cycle persistence and the native scanner require separate equipment acceptance.

## Release gates

Before release, run the Windows command to a zero exit, review its consolidated report, and separately test Firestore transaction concurrency, Firebase revocation, real TLS verification on ESP32-S3/A7670C, physical RESET and PAIR pin mapping/debounce, LTE connectivity, factory APN provisioning, native scanner and ownership transfer/release on real hardware. The offline simulator cannot establish those hardware or Firebase facts.
