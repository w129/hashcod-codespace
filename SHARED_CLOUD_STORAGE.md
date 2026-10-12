# Shared cloud storage

The public workspace uses the same-origin `/api/hashcod-shared-*` facade and
the `hashcod-shared-cloud` Edge Function. File metadata is shared across devices;
file contents and deletion require the exact code chosen at upload time.
The visible Files tree uses the same shared index and refreshes every 15 seconds
while visible, and when the window regains focus. Older non-shared pages retain
their existing endpoint.

Storage is private. The bucket and upload preparation share a 50 MiB limit,
matching the current project limit. Setting a bucket above the global Storage
limit prevents bucket creation, including uploads of tiny files. If that limit
changes, update both checks together; do not expose service credentials to clients.

Successful downloads pass through PHP without JSON decoding or reserialization,
so JSON documents, text and binary files retain their exact contents. Browser
POST requests use the existing same-origin/XHR boundary. Root runtime files are
also packaged by the desktop workflow; no separate desktop implementation is needed.

Verification: `node tests/e2e/test_shared_workspace_contract.js`,
`node tests/e2e/test_shared_cloud_proxy.js` (requires PHP with cURL), and the
protected File Vault browser/device tests. Production checks must use generated
fixtures and remove only those fixtures after confirming independent listing,
wrong-code rejection, exact-byte download and code-protected deletion.

## Storage quota and Biscuit unlock tokens

Cloud files are metered **per access identity** (the same UUID reference "Administrar pagos" uses). New uploads (`files.prepare`) are refused with HTTP 402 and
`code: "storage_quota"` once `used + size` exceeds *included space + space bought with unlock tokens*; downloads and deletions keep working so a user can free space.
Enforcement lives in the Edge Function (`storage-quota.ts`, called inside the `prepare` transaction under a per-owner advisory lock, so concurrent tabs cannot overrun
it); PHP (`/api/hashcod-shared-storage`, `platform-subscription-api.php`) only validates and forwards. The Files window shows a meter, blocks with an explanation when the
quota is used up, and offers to pay for more.

- **Included space:** `HASHCOD_STORAGE_INCLUDED_BYTES` (Edge secret, default 10 MiB; `0` blocks from the first file). Files uploaded before the migration have no owner and are not counted;
  uploads prepared but never completed stop counting after an hour.
- **Unlock token (Biscuit):** after confirming a payment in *Administrar pagos → Almacenamiento*, the administrator sees a Biscuit token (Biscuit 3.x, Ed25519, one authority block signed with
  `HASHCOD_BISCUIT_PRIVATE_KEY`) for the customer's reference and chosen amount (10 MiB – 1 GiB), valid 7 days. The customer pastes it in the Files block screen. Redeeming adds its bytes **once**: each account has an
  `unlock_serial`; the token carries the serial it was issued for, the redemption moves the account to the next serial (and `storage_unlocks(period_id, serial)` is unique), so that token and every older one are dead
  and the administrator's window — which polls the account — shows a different token automatically. Issuing a token grants nothing by itself. Redemption is bound to the owner, rate limited (6 attempts / 15 min per identity,
  300 per IP) and the token is never stored (only an audit row in `storage_token_issues`).
- **Token format:** `biscuit.ts` implements exactly what the unlock needs (WebCrypto Ed25519, hand-written protobuf, signature payload v1 on write, v0/v1 on read). It accepts a token only if its authority block is byte-for-byte
  the canonical one for the claims it carries (no extra facts/rules/blocks) and any official Biscuit authorizer that provides `current_owner`, `current_serial` and `time` reaches the same verdict (`tests/e2e/test_biscuit_storage.cjs` checks both directions
  against the official library via `biscuit-python`).
- **Setup before deploying:** apply `supabase/migrations/20261012120000_storage_quota_unlock.sql`, then deploy the Edge Function with two secrets:
  `HASHCOD_BISCUIT_PRIVATE_KEY` (32 random bytes in hex, e.g. `openssl rand -hex 32`; keep it secret and backed up — losing it only invalidates outstanding tokens) and, optionally, `HASHCOD_STORAGE_INCLUDED_BYTES`.
  Without the key, uploads are still metered but issuing/redeeming tokens answers 503.
- **Honest limits:** the quota covers the platform's cloud Files only. Data kept in the user's own browser (Bash terminal, drawDB, Espacio de agentes) never touches the server and is not metered. The administrator's "payment confirmed" is,
  as for Pro codes, a human decision: no gateway is connected.

Verification: `HASHCOD_TEST_POSTGRES_URL=… node tests/e2e/test_storage_quota_postgres.cjs` (real PostgreSQL), `BISCUIT_ORACLE_PYTHON=python node tests/e2e/test_biscuit_storage.cjs`, `node tests/e2e/test_storage_unlock_ui.js`, `node tests/e2e/test_shared_cloud_proxy.js`.
