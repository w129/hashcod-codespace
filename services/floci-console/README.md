# Hashcod Cloud Services worker

This is the full MIT Floci UI and its API, built from the pinned upstream commit
in `upstream.json`, with Hashcod branding, a fixed dark monochrome palette, and
the `/cloud-services/` base path. It talks to actual Floci AWS, Azure and GCP
emulators. It does not manufacture resource rows or report a disconnected
runtime as operational.

Floci provides development-compatible cloud APIs. These are **not accounts or
production infrastructure on AWS, Microsoft Azure or Google Cloud**. Existing
upstream adapter/runtime limitations remain visible in the console.

## Provision one workspace

Use a dedicated worker VM per Hashcod owner. A separate Compose project and
separate volumes prevent accidental sharing, but Docker networks alone are
not a security boundary for arbitrary tenant code. The default does not mount
the host Docker socket and does not execute user compute workloads.

1. Copy this directory to the private worker.
2. Generate an independent 32-512 character secret for that workspace, for
   example with `openssl rand -hex 32`. Put it in the worker's secret manager as
   `HASHCOD_FLOCI_GATEWAY_TOKEN`. Do not place secrets in the repository or URLs.
3. Set a unique Compose project name, then build and start:

   ```sh
   docker compose --project-name hashcod-workspace-01 build console
   docker compose --project-name hashcod-workspace-01 up -d
   ```

4. Reach the worker over a private network from Hashcod's server. If the worker
   is remote, terminate verified TLS on an authenticated/private ingress that
   proxies to `127.0.0.1:4500`. Do not publish ports 4566, 4577 or 4588.
   The console requires the configured Bearer token on **every** request,
   including static assets and `/api/health`. Unauthenticated requests get 403.
5. Configure the **Hashcod server**, not browser JavaScript, with the verified
   platform account UUID and this workspace's private URL/token:

   ```json
   {
     "THE-VERIFIED-PLATFORM-ACCOUNT-UUID": {
       "url": "https://private-workspace.example.invalid",
       "token": "GENERATE-A-SEPARATE-RANDOM-SECRET-FOR-EACH-WORKSPACE"
     }
   }
   ```

   Store this JSON as `HASHCOD_FLOCI_WORKSPACES`. The example values are
   placeholders and cannot authorize a real account. The gateway resolves only
   the signed-in account's mapping; there is no default or shared workspace.
6. Open Hashcod's cloud tool. The platform checks its own session/access and
   the worker's health before loading the console. The worker starts at root
   `/`; Hashcod strips `/cloud-services` before proxying. Vite-generated assets,
   router navigation and API/download URLs retain `/cloud-services/` in the
   browser. The gateway injects an opaque workspace ID into the HTML, and the
   document binds API operations to that ID even if the account changes.

Use a separate token, private URL, Compose project and data volumes per owner.
Never point two owners at the same console or emulator set. Resource/account
namespaces in Floci are not authentication and are not substitutes for this
isolation. Never expose an unguarded console/API on a public host.

## What can run on the default worker

The three runtime API services and their embedded storage/control-plane
implementations run without a Docker socket. The console displays their real
capabilities and errors. A service whose API or data plane needs another
container, such as Lambda execution, real SQL engines, Kubernetes, or some
container services, needs a separately reviewed dedicated execution worker.
It may be unavailable or provide only an emulated control plane in this
configuration. Do not interpret a virtual-machine resource row as a running VM.

S3 **Empty bucket** is disabled in this first integration: upstream can run for
120 seconds, beyond the gateway's bounded timeout. Starting it and dropping
the connection could leave a partially emptied bucket. The gateway rejects it
before contacting the worker. Individual object deletion remains available;
bulk emptying needs an asynchronous, account-bound job before it can be enabled.

The internal network intentionally blocks general Internet egress. No host
Docker socket is mounted, and the worker has CPU, memory and process limits.
Adding compute execution requires a separate VM boundary per tenant and an
explicit network/data policy; do not add a shared `/var/run/docker.sock` mount
to make a failing compute action appear to work.

The existing Railway PHP application has no Docker daemon and cannot create
these container-backed services by itself. Deploy this worker separately.
Without a configured workspace, the Hashcod launcher remains an honest
unprovisioned state. This directory does not silently provision paid hosts.

Persistence is stored in the three named volumes. Back up these volumes with
an application-consistent procedure before maintenance. `docker compose down`
keeps the data; do not use `down --volumes` unless destruction is intended.

## Kornia-RS image previews

The worker now builds `thumbnail/` as a native Rust executable and wires it into
the authenticated Bun API. PNG/JPEG object previews request a fixed 768-pixel
thumbnail; Download still retrieves the original. The PHP gateway allows inline
PNG only for this exact request when the private worker marks a validated result.
Azure/GCP storage downloads stream into the bounded reader instead of buffering
an entire remote object before the limit can be enforced.

Limits: 8 MiB compressed input, 8192 pixels per axis, 16 million source pixels,
128 MiB decoder allocation, 2 MiB PNG output, one active request, two Rayon
threads, 5 seconds per native subprocess and 18 seconds per preview request.
The per-worker content-hash LRU cache holds up to 16 entries/16 MiB. Every preview
re-reads current object bytes before looking up the cache. Unsupported, oversized
or malformed images display a preview error; original downloads stay available.

Kornia source is pinned in `upstream.json` and the Cargo manifest. Transitive Rust
dependencies are resolved during the container build; a committed Cargo.lock
remains necessary before claiming fully reproducible native builds. The processor
receives only bytes on stdin and the fixed argument `768`, with no provider
credentials, file paths or shell. It performs no network requests. This optimization
does not accelerate databases, general cloud API calls or actual cloud hosting.

`cloud-services-worker.yml` runs PHP gateway checks, JS tests and the full Docker
build. That build runs six native Rust tests, a real subprocess/preview smoke,
the pinned upstream patch checks, frontend type-check/build and the compiled Bun
API smoke. These checks use synthetic fixtures and disconnected emulators; real
multicloud storage and Windows packaging remain separate release gates.

## CLI

`floci-cli` is an operator/local lifecycle and diagnostic tool. It starts,
stops, configures and diagnoses emulators; it does not replace the Floci UI
resource adapters or create real public-cloud infrastructure. It is never
executed with arbitrary browser-supplied commands by Hashcod.

The installer pins the published CLI 0.4.0 binary and checks its published
SHA-256 manifest before writing a new destination:

```sh
sh install-cli.sh ./floci
./floci version
./floci doctor --help
./floci gcp doctor --help
./floci az doctor --help
```

For local SDK development, the upstream lifecycle is `floci start`,
`floci az start`, and `floci gcp start`, with matching `doctor`, `env` and `stop`
commands. These commands create their own development containers and may
mount a Docker socket. Run them only on the operator's dedicated local/worker
machine. Do not run them alongside this Compose project using the same ports.
Use the supported provider SDKs/CLIs to manage resources after `floci env`.

Windows binary and the platform-specific checksums are available at the
[pinned release](https://github.com/floci-io/floci-cli/releases/tag/0.4.0).
The CLI installer is an operator tool; it is not downloaded or run by visitors.

## Verification and desktop parity

Build tests run the patch against the actual pinned source, type-check and
compile the full upstream frontend, and test the document-bound transport and
private worker authentication. Local commands:

```sh
node --experimental-strip-types --test test-workspace.mjs
python3 test-patch.py /path/to/unmodified/pinned/floci-ui
node test-api-smoke.mjs /path/to/compiled/server /path/to/frontend/dist
```

The Docker build obtains the exact source commit, keeps upstream package
locks, applies the reviewed patch, and compiles the actual Bun API. OS/toolchain
container tags are major-version channels; pin platform-specific image
digests in deployment policy when byte-identical rebuilds are required.

The Hashcod PHP gateway and launcher are canonical runtime source for both
the hosted platform and the desktop package. On desktop, the same gateway may
target an operator-configured loopback/private console for the signed-in
account. Docker/Floci are not silently installed in Electron. If no worker is
configured, the desktop launcher shows the same unprovisioned state. A Windows
installer rebuild and a real Docker multi-cloud smoke test require their
respective runtime environments; source compilation is not evidence that
those deployments have run.

## Provenance

`licenses/` preserves the MIT notices for all five requested upstream projects.
`upstream.json` records the UI commit, emulator release tags, and CLI release.
The official Hashcod screen/triangle SVG geometry is the same as the platform's
existing NabyMark/favicon, without a background tile. Floci's names remain in
required attribution and provider documentation; the visible tool is branded
Hashcod Cloud Services.

