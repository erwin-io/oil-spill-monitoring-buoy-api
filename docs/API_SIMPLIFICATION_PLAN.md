# BlueGuard API simplification — proposed next release
Status: first additive V2 consumer implementation added; V1 API, device upload and Firestore remain compatible. See CONSUMER_API_V2.md for implemented scope and release gates. Baseline: dd1165ca1eaab26b86c01db813355bf0f10f5e8d.

## Goal
Beginner-friendly, resource-oriented REST API for public monitoring. Keep scientific source records internally; return concise consumer summaries. One documented route per operation, consistent field names and examples, no parallel implementations of the same business rule. Keep Express, Firebase, Pusher, verified device authentication and transaction/idempotency guarantees. No rewrite to another framework.

## Current audit and proposed disposition
- KEEP: /api/v1/device/optical-measurements (authenticated existing V7 ingestion; 201 new, 200 identical duplicate, 409 conflict), health readiness, auth/bootstrap, auth/me/profile/avatar/email actions, subscription PUT/DELETE, admin registration and key rotation, notification receipts, push sessions, Pusher auth/config, protected job dispatch/offline sweep.
- SIMPLIFY: devices list/detail, measurements/latest/history, alerts, health; separate consumer response from technical diagnostics. Consolidate middleware/validation/error handling; use named router modules instead of a long app.js registry. Preserve ownership checks on every read, including cache hits.
- ADD: an authenticated dashboard endpoint returning authorized buoy summaries, open alert count and latest five actual readings across authorized buoys; filtered reading-log endpoint with one stable cursor, optional buoy, date range and result; technical detail endpoint only under authorized scope. A single aggregate endpoint replaces client-side request fan-out. Return acquisition time and receipt time separately, sort by receipt by default with explicit ordering. Date filters must specify time basis and UTC boundaries; null acquisition time never masquerades as measurement time.
- RETIRE after dependency audit: legacy private QR rotation, pair intents, pairing reset/challenge/confirm, ownership release, invitations/viewers, transfers and legacy /device/measurements; public mode already blocks these or returns empty legacy lists. Retire obsolete remote config mutations and cleaning/valve models only after confirming no supported hardware/client uses them. Do not delete historical data or user access automatically. Keep compatibility adapters until old supported clients are migrated.
- REVIEW: legacy health/config endpoints, alert acknowledge (public mode read-only), swagger/postman, old scripts/tests, migration flags. Retain real features and security; remove dead implementation only after tests prove no consumers.

## Proposed API v2 consumer surface (names for review)
| Method | Route | Meaning |
|---|---|---|
| GET | /api/v2/dashboard | My buoys, open alerts, five recent readings |
| GET | /api/v2/buoys | Paginated subscribed buoys |
| GET | /api/v2/buoys/:id | Consumer buoy detail |
| PUT / DELETE | /api/v2/buoys/:id/subscription | Add/remove my subscription |
| GET | /api/v2/readings?buoyId=&from=&to=&result=&cursor=&limit= | Reading logs, all or selected buoy |
| GET | /api/v2/buoys/:id/readings/:readingId | Reading detail |
| GET | /api/v2/buoys/:id/readings/:readingId/technical | Raw reading, same access policy |
| GET | /api/v2/alerts | Alerts and unread count |
| GET | /api/v2/alerts/:id | Alert details |
| POST | /api/v2/alerts/:id/read | Personal read receipt |
| POST | /api/v2/alerts/read-all | Personal read receipts |
Existing auth, internal jobs, push and device V1 routes remain compatible. Do not duplicate their business logic. Admin and device routes separated from consumer docs.

Example reading DTO (illustrative):
```json
{"id":"reading-123","buoyId":"123456","buoyName":"BlueGuard Buoy 001","result":"OIL_CHECK_RETEST","measuredAt":null,"receivedAt":"2026-12-12T12:18:20Z"}
```
Proposed result enum NO_OIL_DETECTED, POSSIBLE_OIL, OIL_CHECK_RETEST, OIL_CHECK_UNVERIFIED; V7 current V1 contract uses the two OIL_CHECK codes. No reading is a separate buoy-summary state AWAITING_READING, not a fabricated measurement. V7 remains non-confirmatory; a validated future model requires explicit validation policy before changing official results or alerts. Connectivity ONLINE/OFFLINE/NEVER_SEEN/DISABLED independent of reading result. Maintenance state only if actually reported. No ppm or model confidence invented. Use UTC ISO dates, nullable fields, consistent {items,nextCursor} for lists, documented stable error codes with human-readable messages and requestId (preserve old errors for V1). Do not return device keys or owner data.

## Proposed code layout
src/app.js (composition), routes/{auth,buoys,readings,alerts,device,admin,internal}.js, services/{monitoring,readings,subscriptions,alerts}.js, repositories/ (Firestore queries), middleware/ (auth/access/rate limits/error/cache), validation/ and presenters/ (consumer DTOs). Start with extracting existing code, not new duplicated handlers. Existing src/optical.js ingestion remains authoritative until safe migration.

## Delivery sequence and gates
1. Inventory all three repos, actual API usage/production mode, tests, docs, Firestore indexes, old clients; characterize current behavior with contract tests and read-only baseline. No destructive operations.
2. Add read-only v2 presenter and routes behind tests. Auth and subscription membership checked per request; deterministic cursor scoped to filters and user/membership; bounds on page size and query costs. Design indexed per-buoy merge or authorized materialized feed; do not use unrestricted collection-group data or unbounded reads. Explicitly benchmark Firestore reads for 1/10/100 subscriptions and 960 readings/day per buoy. Keep current device ingestion/outbox exactly once per new ID, preserve retry/idempotency.
3. Document Swagger/OpenAPI with examples, quick start, auth scopes, status/error codes, date filtering, Postman collection and local emulator fixtures. Tests include null time, late upload, revoked access, multi-buoy ordering, cursor ties/duplicates, invalid filters, empty data, no false oil alerts, legacy compatibility, rate limits and cache invalidation.
4. Switch app to v2 in preview, verify with actual device ingestion to V1 and authenticated user reads, web and Android. Verify Pusher event reconciliation, stale/offline states and personal notification receipts.
5. Deploy backwards-compatible API, test real read-only behavior and device acceptance. Only after usage evidence and owner-approved cutoff remove retired routes/modules/flags and docs. Preserve raw records, device credentials, old measurements and rollback capability; no silent migration or database deletion.

## Current acceptance and remaining work
The additive consumer V2 routes, bounded combined feed, date and result filters, scoped technical details, readable presenters, Swagger route descriptions and read-only Postman collection are implemented. No V1 route or data was removed. The obsolete cross-repository QR pairing runner remains available for historical reference, but active cross-repository CI now tests the current V7 public-monitoring contract. Existing API legacy pairing unit and emulator tests remain active. Remaining: benchmark Firestore query costs, normalize legacy timestamps only if approved, migrate mobile to V2, verify live and physical acceptance, then retire obsolete routes and fully modularize legacy handlers. Do not claim field detection validation from software tests.
