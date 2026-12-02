# Magpie in Hashcod

> **2026-12-02:** at the owner's request Magpie no longer has a page in the tool pager (it keeps only PdfCraft and Hashcod Craft), so the window below has no button on the start screen. The server side (`magpie-app.php`, Open Design) and `MagpieTool.jsx` stay in the repository.

The first page of the tool pager opens **Magpie**, with its original icon. The window connects to a personal Magpie web server and displays that server's actual interface and backend. Providers, accounts, models, routing, usage, library and plugins remain Magpie features; Hashcod does not simulate them. A new connection must be configured before these pages can be used.

Reference source: https://github.com/yetone/magpie/tree/822f2b30427a4fac55d265335e3be326b486e279 (MIT). The independent runtime recipe pins that revision. A user can connect another compatible Magpie web version; future upstream compatibility must be verified when updating it.

## Personal server

Use an existing personal Magpie web server, or build one from `magpie-build/runtime/`. This is a separate container, on your own machine/server, with its own volume. Never mount Hashcod source, credentials or another user's directory into it.

```sh
cd magpie-build/runtime
# Keep this value private in your shell or a private .env file; do not commit it.
export MAGPIE_WEB_KEY="$(openssl rand -hex 32)"
docker compose up -d --build
```

Keep this environment value stable when restarting the container. The compose ports listen only on loopback. Publish its **web** port 3430 through your HTTPS reverse proxy under a dedicated root origin, for example `https://magpie.example.com`. Hashcod accepts a public DNS hostname over HTTPS on port 443; IP addresses, private networks, embedded credentials, query strings and subpath installations are rejected. The web server must be reachable from Hashcod. A local `http://127.0.0.1:3430` address on your computer cannot be reached by hosted Hashcod.

In Hashcod, select page **1**, press the Magpie icon, enter the HTTPS origin and **Magpie web key**, then choose **Conectar Magpie**. This is the key set by `MAGPIE_WEB_KEY`, not an OpenAI/provider API key. Configure providers and other accounts inside the original Magpie UI afterwards. Provider charges and sign-ins belong to that personal instance.

Magpie's gateway is a separate port (3425). Access from your agents follows upstream's named gateway-key and remote-server instructions: https://usemagpie.ai/docs/remote. The Hashcod display connection does not publish the gateway or install agents on the visitor's computer.

## Roles and skills

After connecting, **Roles** and **Skills** in the window header open the corresponding tabs of the original Magpie Library. Roles are named **Subagents** inside Magpie: create a name, description and prompt, choose supported agents, and select any installed skills in the native editor. Skills use Magpie's original discovery/import flow from a repository or a folder on the instance's machine. A server folder is not a folder on the browser visitor's computer.

The first explicit Library action enables Magpie's Library built-in if it is off and leaves gateway-only mode if necessary, using its targeted settings APIs. Simply connecting does not change those preferences. Native editors, confirmations, validation and backend writes remain Magpie's; no definitions are stored in Hashcod browser storage. The header follows the instance's theme and active Library tab. Unsupported instances show an error with a navigation retry.

Agent assignment requires the agent to be installed/detected on the instance. Magpie writes each agent's supported format; role-specific skill bindings currently apply to Claude Code, while other agents use their own supported/global skill behavior. These controls do not install a CLI on the visitor's device or add unsupported agent capabilities. Same-page navigation asks with Magpie's discard confirmation before closing an open Library editor.

## Security and persistence

- Connection setup and renewal require the existing policy, account and Pro gates. On the local desktop, the existing signed active period is the fallback identity when account login is disabled. No alternative account service or authorization path is introduced.
- The browser keeps an encrypted, HttpOnly, SameSite=Strict connection cookie bound to that account (or local signed period). A different account cannot decrypt or reuse it. A deployment uses the platform's existing stable secret. Connection data is not stored in localStorage, JavaScript source, the repository, or an application log.
- The original Magpie window has an **opaque sandbox origin**. It cannot read the Hashcod document, cookies or storage. Never add `allow-same-origin` to it. Every display request carries a short-lived encrypted capability, not the Magpie key. Capabilities last ten minutes and the authenticated parent renews them every five minutes; closing, disconnecting or signing out stops renewal. A copied capability may work until its current expiry. Treat the window's URL as private.
- The proxy pins validated public DNS addresses for each HTTPS request, verifies certificates, refuses redirects during login, applies body/response/time limits, and forwards only its own Magpie authentication cookie. Hashcod's cookies, bearer tokens and ingress headers never go to the personal server. Each upstream web login is verified against the real `/api/state` response before saving it.
- The URL adapter changes transport paths for embedding, supplies isolated in-memory browser preferences, and handles history calls that opaque frames cannot make. Backend data persists in the personal Magpie volume. Browser-only preferences such as last tab and favorites reset when the window is reopened. This is a browser-integration limit.
- Community plugin pages keep upstream's scripts-only sandbox, permissions bridge and no-network CSP. Each plugin receives a separate capability restricted to its own files; navigating it to the main window or API is refused. Custom plugin pages/panels reload on connection renewal every five minutes, so their unsaved page-only state may reset. Backend data remains in Magpie.

No shared Magpie process runs in the platform container. Magpie can install CLI binaries, execute plugins and read agent files, so a shared process with separate HOME folders would not isolate users safely. The personal-instance design also avoids placing provider credentials into the shared platform environment.

## Hosted and desktop behavior

Both editions ship the same button, window, proxy and API from the repository root. Both can connect a personal HTTPS instance. The desktop installer does not bundle or silently launch a second Go server. For local agent management, run your own Magpie on that machine and publish its authenticated web interface securely if it must be reached through this connector.

Magpie's web mode itself does not provide native menu-bar/tray integration, folder pickers or direct control of the browser visitor's files. Agents, sessions and files shown by Magpie refer to the machine running the personal server. Native parity, OS integration and every third-party provider's paid/OAuth flows have not been validated and are not claimed.

## Validation

- PHP tests exercise public-address validation, URL/path boundaries, encrypted connection/capability tampering, account separation and expiry.
- UI browser tests cover the first-button icon/action, connection form, failure/retry, opaque iframe, session renewal without reloading, disconnect, keyboard/focus and mobile widths.
- The optional original-runtime test uses a locally compiled binary from the pinned source and real original assets/backend. It verifies embedded navigation, settings, native role editing and skill import/assignment with isolated fixture files; it never calls paid models or supplies real account/provider credentials.
- Existing tool-pager, WebMCP, analysis and login tests remain regression checks.

Deployments must not report a fully configured Magpie installation until a personal server has been connected successfully. The public platform can expose the connector without any user's Magpie key.
