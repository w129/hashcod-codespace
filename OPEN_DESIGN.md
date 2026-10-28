# OpenDesign in Toolbook circle 13

Circle 13 is slot `4-1`, the first circle in the fourth row. It opens the original OpenDesign application with its original icon. The normal Toolbook Pro/trial access rules apply.

## What is implemented

The connector displays the unmodified application on a separate, personal HTTPS origin inside Hashcod. Its projects, settings, plugins, uploads, generated previews, exports and agent conversations remain on that original instance. It preserves absolute Next.js routes, native streaming endpoints, original design and storage behavior. Hashcod adds only the dialog and connection controls around it.

This is an instance connector, not an automatically provisioned OpenDesign cloud service. An instance must be running before the original workspace can open. A single instance must never be shared by unrelated Hashcod users: its daemon is a privileged, single-user service with a global SQLite/configuration/agent environment, not a tenant-aware backend.

## Connect

1. Run a personal instance using the upstream [Quickstart](https://github.com/nexu-io/open-design/blob/c6bb5a8b8190e17b7e9c546c731814ffe10d4f67/QUICKSTART.md) or the helper below. Publish it on its own HTTPS origin.
2. Visit that origin in a top-level tab and authenticate with the original OpenDesign login. With upstream token authentication, the username is `open-design` and the password is the private `OD_API_TOKEN` configured on that instance. Do not enter this token into Hashcod.
3. Open Toolbook circle 13 and enter only the HTTPS origin, e.g. `https://design.your-domain.com`. Click **Conectar OpenDesign**.
4. Configure your provider/model or CLI in OpenDesign itself. A connected URL alone does not install a CLI, configure an AI key or buy model credits.

If a browser blocks cross-site storage/Basic authentication, or the instance's own proxy forbids framing, **Abrir instancia** opens the exact app in its own tab. Hashcod does not remove that server's security headers. The wrapper loading is not proof that the remote application or its agent is healthy; errors and original login pages remain the responsibility of that instance.

Camera and microphone are unavailable inside this connector's sandbox. Use the original tab for features that require those permissions.

**Desconectar** removes Hashcod's saved origin only. It neither deletes projects nor logs the browser out of the original application.

## Optional personal-server helper

`open-design-build/compose.yaml` builds immutable original source revision `c6bb5a8b8190e17b7e9c546c731814ffe10d4f67` using its own Dockerfile. It runs the privileged daemon in its own container and uses a separate Caddy container for HTTPS. No daemon port is published directly. Never place this daemon in the Hashcod platform container or forward a shared daemon to every account.

On a server you control with Docker Compose, point the personal subdomain to that server, make ports 80/443 available, copy `.env.example` to `.env`, set the subdomain and a newly generated private token, then run from `open-design-build/`:

```sh
openssl rand -hex 32
docker compose config --quiet
docker compose up --build -d
```

Store the token in `.env` locally, not in git or a URL. The helper requires sufficient disk/memory for an original Next.js/Node build. It does not provision a server, change DNS or install agents. Daemon storage must follow the original [AGENTS.md data directory contract](https://github.com/nexu-io/open-design/blob/c6bb5a8b8190e17b7e9c546c731814ffe10d4f67/AGENTS.md#daemon-data-directory-contract); the helper retains the upstream container volume mapping. Preserve volumes when restarting. Do not use `down -v` unless intentionally deleting those projects.

## Host boundaries

- `/api/open-design`: authenticated/account-bound config GET and same-origin POST (`connect`, `session`, `disconnect`), bounded JSON and rate limits. Saves only the origin in an encrypted HttpOnly, SameSite=Strict cookie bound to account and platform origin. No provider or daemon credentials are accepted.
- `/apps/open-design/`: authenticated script-free wrapper. Requires the requesting account's saved origin; copies of another user's URL do not authorize access. Its CSP allows exactly that configured remote frame origin; global platform CSP remains unchanged.
- Public HTTPS domain validation plus public DNS validation rejects private/service/local targets. No HTTP requests are made from Hashcod to the instance; no Hashcod cookies, secrets or headers are forwarded. The original app is a cross-origin sandboxed iframe with its own storage/authentication.
- A copied wrapper URL is not a credential for the original daemon. Revoking the Hashcod connection does not revoke independently established upstream credentials.
- The remote original UI and previews cannot read the Hashcod parent DOM. Popups and downloads support the original export/auth workflows; top-level navigation remains blocked.

## Web and desktop parity

The canonical React/PHP/Caddy files are packaged by the existing desktop workflow. The desktop connector uses the same public HTTPS instance; a Windows OpenDesign daemon is not silently bundled or installed. Localhost HTTP instance URLs are deliberately rejected in both distributions. Install OpenDesign separately using its own supported instructions if it is needed locally, then publish a personal HTTPS endpoint. Native Windows installer verification remains separate from browser/loopback checks.

## Verification for this change

- PHP syntax and 31 boundary checks passed. Real PHP controller tests passed for encrypted account binding, missing/expired platform session, CSRF, rate limits, exact frame CSP, reconnect and disconnect. These controller tests explicitly double platform identity/rates and DNS; they do not claim production account verification.
- Chromium passed the actual Toolbook button/UI checks: original glyph, circle 13, setup, reopening, disconnect, malformed/hostile URL handling, server-error recovery, cancellation, keyboard focus/Escape and mobile width.
- The original source daemon and web export were built locally. With the actual daemon, create project, save/edit/re-read files, ZIP archive and standalone HTML export passed. The original React UI loaded inside a separate-origin sandbox; project reload and its original **Export → HTML** browser download passed.
- Local original-source build used Node24/pnpm10.33.2, workspace dependency builds, webpack and a 6GiB build heap. This test host cannot enumerate network interfaces or create tsx CLI IPC sockets; an OS-enumeration-only preload and `node --import tsx` were used for local verification. No original application source was edited. Web build/type-validation are separate upstream commands; full upstream typecheck was not rerun.
- Hashcod main bundle rebuilt from current canonical source. Its unchanged existing font packs/native engines were not rebuilt again. No shared daemon or additional Railway service was created.
- Real provider/CLI generation, third-party browser authentication policies, the optional Docker Compose helper and native Windows installer execution remain unverified here.
