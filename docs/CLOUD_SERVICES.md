# Hashcod Cloud Services

The supplied cloud SVG (`#d5CloudServicesTrigger`) appears after Sherlock in the main workspace toolbar (order: Manual, Formularios, Constancias, Cloudroom, Ubuntu, Mailflare, Sherlock, Cloud Services, Tortoise; on phones the nine tools wrap in two lines of five columns). The launcher is a native accessible dark dialog with the official white Hashcod screen mark. Existing Hashcod Cloud file storage, Cloudroom, Files and Command remain separate.

The worker builds the original pinned Floci UI/API, branded for Hashcod, with a `/cloud-services/` router/assets/API base. AWS, Azure and GCP backends are development emulators, not real public-cloud accounts or a production hosting guarantee. Floci CLI is operator lifecycle/diagnostic tooling; web users cannot execute shell commands.

## Account boundary

`GET /api/floci-console?action=status` checks the existing account/tool access and actual private console health. Unassigned and offline states do not contain fake resources. Every document, asset and API call under `/cloud-services/` passes through the PHP gateway. Caddy forwards the complete prefix to PHP, including JS/CSS assets.

`HASHCOD_FLOCI_WORKSPACES` is a server-only JSON registry mapping verified account UUIDs to `{url,token}`. Each owner requires a separate private Floci console/API, three emulator instances, network and data volumes. The worker's `HASHCOD_FLOCI_GATEWAY_TOKEN` must match that registry token. Do not reuse one emulator via different URLs/account namespaces. No browser-supplied URL, default shared instance, browser credential forwarding or guest cloud allocation is supported.

The gateway injects a document workspace marker; API calls and downloads bind to that marker and cannot silently operate on another account after session changes. Requests are bounded to 8 MiB and responses to 20 MiB. Health checks use 8 seconds; other operations use 25 seconds. Redirects and upstream cookies are not relayed. Ordinary stored HTML/SVG downloads remain attachments. S3 bulk Empty bucket is disabled before contacting the worker because its 120-second workflow exceeds the gateway budget; individual object deletion remains available.

## Kornia-RS previews

Kornia-RS applies to PNG/JPEG image processing, not databases or general API latency. The native CPU processor creates bounded, aspect-preserving thumbnails without changing stored originals. It has no network access, user file paths or shell commands. A private worker permits one thumbnail job at a time and uses a bounded content-hash cache; it re-reads current source bytes before cache lookup, so replacing a storage object cannot return an old preview. Large, malformed or unsupported images fail explicitly. Downloading an original uses the unchanged storage route.

Only the exact storage-object preview request with fixed `hashcod_thumbnail=768` is eligible. The PHP gateway permits inline PNG/JPEG only after the trusted worker marks a successfully validated preview; all other non-JSON downloads retain their attachment policy. Original object permissions and the Hashcod account checks still apply.

## Deployment and parity

Follow `services/floci-console/README.md`. Provision a separate private worker first, test real S3/Azure Blob/GCP Storage operations, then assign its server-side URL/token to the account. The existing Railway PHP deployment has no Docker daemon. The default worker does not mount a shared host Docker socket; Lambda execution, database engines and Kubernetes may require separately isolated execution infrastructure. No paid worker has been created by this feature branch.

The canonical launcher/gateway are shared with the desktop loopback runtime. Local operators may configure a separate local private worker; cloud-private DNS is not assumed to resolve from a user's computer. Docker/Floci are not silently installed inside Electron. Before merging to production, verify the full PHP/Caddy/private-worker path, real provider operations and the Windows installer from the same source commit under the repository's desktop parity policy.

## Verification limits

Unit/integration tests verify account isolation, markers, transport bounds, preview validation, concurrency and cache behavior. Browser tests use local session/API fixtures with the actual production platform bundle and patched original Floci frontend. The container build runs native Rust tests and a real processor smoke; no throughput improvement is claimed without a measured deployment benchmark. These checks do not prove that a hosted multicloud worker or Windows installer has been deployed. Record live worker smoke tests separately before release.

## Verified before landing on main (2026-11-10)

- Merged with `main` (Mailflare, Sherlock); platform bundle rebuilt.
- `php tests/security/test_floci_console.php` (132 checks) and the 10 Node transport/auth/cache/limit tests pass.
- `cargo test --release` in `services/floci-console/thumbnail` with the pinned Kornia-RS revision: 6/6 tests pass; `Cargo.lock` is now committed for reproducible builds.
- `node tests/e2e/test_cloud_services_tool.js` (HTTPS, Chromium, 1440/390/360 px): signed out → 401; no assigned environment → the dialog says so, no console frame, `/cloud-services/` → 503; tool row layout.
- **Not verified here:** the worker image build (patched upstream Floci UI type-check/build, compiled Bun API and its smoke tests), real S3/Azure Blob/GCP operations against a provisioned private worker, and the Windows installer. GitHub Actions jobs for this repository end in 2-3 s with no steps or logs (an account/runner condition, not a test result), so that workflow has not produced evidence either. Production has no `HASHCOD_FLOCI_WORKSPACES`: every account sees «sin entorno asignado» until an operator provisions a worker and sets it.
