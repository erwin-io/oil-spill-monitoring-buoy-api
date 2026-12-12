# Consumer API v2 — first additive release

Use a verified Firebase ID token as `Authorization: Bearer <token>`. V1 stays supported; device uploads continue to use the existing authenticated V1 optical endpoint. No Firestore migration, new dependency or new index is required by design (emulator and production verification remain release gates).

| Method | Endpoint | Purpose |
|---|---|---|
| GET | /api/v2/dashboard | Authorized buoy summaries, open alert count, five recent readings |
| GET | /api/v2/buoys | My buoy summaries, limit and cursor |
| GET | /api/v2/buoys/:id | One buoy summary |
| PUT / DELETE | /api/v2/buoys/:id/subscription | Add/remove my subscription (public mode) |
| GET | /api/v2/readings | Readings for all my buoys or one buoy |
| GET | /api/v2/buoys/:id/readings/:readingId | Consumer reading |
| GET | /api/v2/buoys/:id/readings/:readingId/technical | Allowlisted technical fields |
| GET | /api/v2/alerts | Existing scoped inbox |
| GET | /api/v2/alerts/:id | Existing alert detail |
| POST | /api/v2/alerts/:id/read | Personal read receipt |
| POST | /api/v2/alerts/read-all | Personal read receipts |

Example: `GET /api/v2/readings?buoyId=123456&order=measuredAt&limit=20`

```json
{"items":[{"id":"reading-123","buoyId":"123456","buoyName":"BlueGuard Buoy","result":"OIL_CHECK_RETEST","resultLabel":"Oil check: retest needed","reason":"Model confidence too low","measuredAt":"2026-12-12T10:41:20Z","receivedAt":"2026-12-12T16:11:27.460Z","oilSignal":null,"experimental":true}],"nextCursor":null,"order":"measuredAt"}
```

- Reading logs default to receivedAt, as in public V1. The Home dashboard uses measuredAt, keeping known collection times ahead of unsynchronized samples. Use order=measuredAt for acquisition order (explicit nulls last). Existing Firestore timestamp strings are ordered as stored; the current firmware emits UTC whole seconds, server receipt times UTC milliseconds. Mixed legacy offsets or differing precision can affect measuredAt ordering; a normalized indexed acquisition-time migration is separate work. Missing fields are not indexed. Do not infer collection time from receipt time.
- Optional from (inclusive) and to (exclusive) are UTC whole-second timestamps (2026-12-12T00:00:00Z) on the selected order field, not local time. Unknown collection times are excluded when date bounds are used.
- Optional result: NO_OIL_DETECTED, POSSIBLE_OIL, OIL_CHECK_RETEST, OIL_CHECK_UNVERIFIED. V7 can only yield the two oil-check states; experimental signal is separate and nullable. Historical V1 classifications are mapped without changing source data.
- limit 1–50 (default 20). Server result filtering scans at most one bounded global window; a page may be empty or short with a non-null nextCursor. Continue until nextCursor is null. Reuse the same filters and user; cursor expires on subscription changes. Cursor is a position, not an authorization credential. No snapshot isolation across requests; late arrivals may require refresh.
- All-buoy dashboard/readings capped at 100 authorized buoys, with bounded groups of 10 parallel queries; select buoyId when over that cap. Worst-case history document reads are N × (limit+1), plus membership/name reads. Dashboard uses N × 6 plus summaries/membership and open alert count queries. Benchmark costs and latency before switching the app. Existing membership resolution still reads all memberships.
- Buoy connectivity is independent from oil-check results: ONLINE, OFFLINE, NEVER_SEEN, DISABLED (uses the existing OFFLINE_MINUTES setting, default 60 minutes). AWAITING_READING is not an oil classification.
- Errors retain the existing {error:{code,message,requestId}} format. All V2 reads authenticate and check current membership; a bounded per-user, per-query Node.js warm-instance cache. Current access is verified on every hit; all responses are private/no-store at HTTP level. Existing subscription and alert mutations reuse V1 implementations, rate limits and cache invalidation. V1/V2 buoy and reading TTL: 45 seconds; V2 dashboard: 30 seconds; alerts: 20 seconds. Send X-BlueGuard-Cache-Refresh: true to bypass the warm cache on manual refresh or a realtime event. Separate Vercel instances do not share memory; cold starts and current ACL checks still require Firestore.
- V7 is experimental; neither raw optical counts nor oilSignal establishes an oil spill or clean water. No new oil alert logic or writes to reading history.
- Mobile migration, real-device acceptance, latency measurement, and legacy-route retirement are separate follow-up work. Swagger includes V2. Import the separate read-only V2 Postman collection at docs/BlueGuard_Consumer_API_V2.postman_collection.json; V1 remains available. No live tokens or device keys are included.
