# Rotating headline sentinel — ML-DSA-87 (Dilithium-5)

The public "Crea con..." rotating headline remains visually unchanged on desktop and mobile. The browser issues a same-origin, fire-and-forget POST to `/api/rotating-sentinel/pulse` **after** each complete word transition; payload contains **only** a phrase index.

## Backend

- `rotating-sentinel-api.php` checks POST, origin, Fetch Metadata, XHR header, bounded JSON, index allowlist, security bootstrap and an additional 36/minute/IP rate limit.
- `rotating-sentinel-lib.php` uses the already installed `scripts/mldsa87_access.py` via the existing HIN Python invocation helper; ML-DSA-87 signatures have **4,627 binary bytes**. Keys are purpose-specific, kept server-side by `secrets.php`, and generated on demand. Single-instance/local installs use a dedicated AES-256-GCM encrypted .keypair.enc protected by the ledger lock; shared installs use atomic shared encrypted KV. The `L8_ROTATING_SENTINEL_MLDSA87_KEYPAIR_JSON` secret is eligible for encrypted shared storage when shared-KV is configured.
- Every **accepted, distinct server 2-second slot** signs one canonical observation, never more than one per slot **per instance** (a locked file). This protects against many visitors creating an expensive signature for every client animation. Legitimate transitions may therefore be coalesced or skipped under load. It is not a guarantee of one signature per browser transition.
- Signed records are stored with permissions 0600 under `data_storage/security/rotating_sentinel/events.json` (last 128 entries). Writes replace the ledger atomically so failed writes do not truncate prior history. Previous record hashes form a rolling chain. Signatures, public/private key material, hashes and filenames are **never returned** by this API. No raw IP is added to this ledger.
- On a restart/redeploy, local files may be lost unless the service uses a persistent volume. For full forensic retention across replicas, forward these signed records into an access-controlled external append-only/WORM store. The bounded local ring is not a tamper-proof or cross-instance audit ledger.
- The signal comes from an **untrusted browser**. These signatures attest the integrity of a server-observed *claim*, **not** proof of what a visitor actually saw and not detection of a compromise by themselves.

## Decoy / honeypot

The rotating element includes an inert data attribute naming the **nonexistent** `/api/internal/rotating-ledger.json` URL. Browser code does not request it. The route is handled by the existing `threat-intel.php` honeypot logic via `securityBootstrap('api')`: it carries no real ledger or key and records probes. The existing threat-intelligence subsystem can ban probing IPs; avoid visiting the decoy URL with a legitimate session.

## Operations

- Disable pulses without changing the headline: `HASHCOD_ROTATING_SENTINEL_ENABLED=0`.
- **Hosted-only cryptographic telemetry:** the PHP entry explicitly disables pulse requests in desktop builds (no bundled Python/pqcrypto). The headline still rotates normally in desktop and on mobile. The backend also replies 204 outside Railway. This is an intentional cloud-only exception until the local runtime bundles ML-DSA-87.
- Full rotation runs client-side; failures are intentionally invisible and non-blocking for layout and accessibility.
- Regression tests: `php tests/security/test-rotating-sentinel.php` and `php tests/security/test-rotating-sentinel-keypair.php` with `python3`, `pqcrypto==1.0.0` (or the container's `/opt/l8-py/bin/python`), and PHP available.
- The baseline installation uses a purpose-separated signing key generated in the encrypted secrets vault. Never add it to a JS bundle, public response, or source control. For multi-replica reliability, configure shared encrypted secrets and persistent audit storage.
