# BlueGuard QR v3 pairing contract

The private factory QR contains exactly `{"v":3,"deviceId":"BG-000124","credential":"<32 or more base64url characters>"}`. The credential is generated with cryptographically secure randomness at device registration, stored only as a SHA-256 purpose-separated hash in `deviceCredentials.qrHash`, and printed on a protected label. Never submit it to an online QR generator. The public device ID alone is never authorization.

## Customer sequence

1. Factory provisions a permanent device ID/key, private QR label, APN and HTTPS CA trust before installation.
2. A genuine debounced RESET button event sends device-authenticated `POST /api/v1/device/pairing-reset` with `{"protocol":3}`. It opens a five-minute server window only while the device is unowned; reboot never opens it or clears an owner.
3. A verified Firebase user submits `POST /api/v1/devices/{deviceId}/pair-intents` with `{"qrCredential":"<private QR credential>"}`. Exactly one waiting candidate can be selected in that window. The response gives `intentId`, `state:"WAITING_FOR_PAIR"`, and `expiresAt`.
4. A separate physical PAIR event sends device-authenticated `POST /api/v1/device/pairing-challenges` with `{"protocol":3}`. The API returns `protocol,deviceId,intentId,challengeId,nonce,expiresAt`.
5. Firmware sends device-authenticated `POST /api/v1/device/pairing-confirmations` with `{"protocol":3,"intentId":"…","challengeId":"…","nonce":"…"}`. An atomic transaction consumes the nonce and assigns `devices.ownerUid` once. Firmware reports success only after a correlated HTTP 200 confirmation.
6. The requesting user polls `GET /api/v1/devices/{deviceId}/pair-intents/{intentId}`; only that user may see its state. `DELETE` on the same path cancels an unconfirmed intent.
7. The current owner may release with `DELETE /api/v1/devices/{deviceId}/ownership`. New ownership requires a new physical reset, valid private QR and physical PAIR. Viewers gain application access, not ownership.

Device requests use `X-Device-ID` and `X-Device-Key` over certificate-verified HTTPS. User requests use a verified, non-revoked Firebase ID token and active profile. All pairing responses use `Cache-Control: no-store`. Only production Firebase authentication and Firestore persistence are mounted in `src/app.js`. The isolated test composition lives under `tests/`.

The backend trusts authenticated firmware to emit RESET and PAIR only for real inputs; HTTP alone cannot prove physical GPIO. Device-key compromise, QR-label disclosure, unencrypted flash, board pin mapping and modem TLS must be assessed on actual hardware. Old v1 claim-code and public-ID QR v2 routes are removed; historical Firestore documents are retained but inert.

## Offline command

From the API repository, with app and device sibling repositories, run `run-pairing-tests.cmd`. Install the pinned `tests/pairing-e2e` Playwright dependency and Chromium once while online. The command writes `tests/.test-output/pairing-report.md` and requires no Firebase credentials or physical hardware. See the implementation report for external acceptance gates.
