# Hashcod PDF Launch

## Workflow and design

The existing Stirling Core tool still saves documents to Files (including the existing validation). After a successful save, the editor wrapper keeps up to five recent PDFs in memory for the current session only. The Launch PDF button in the wrapper header opens the publication panel. Desktop: two columns, publication settings and the owner's publications. Mobile: vertically stacked, scrollable; existing black/white design, focus indication, labeled fields and status/error announcements.

The panel never publishes automatically. Select the saved PDF, a human-readable URL name, access by link or password, a 24-hour/7-day/30-day expiry, an optional download action, and explicitly confirm publication. The resulting URL and QR can be copied or opened. Revocation invalidates the publication, not the copy in Files. SHA-256 is computed by the server from the published bytes.

The UI uses the isolated Stirling wrapper rather than modifying the upstream editor build or its license boundary. This preserves the existing publishing bridge and upstream compilation. The shared account database stores independently published copies with a 25 MiB limit per PDF, an active-publication quota and expiration. There is no public bucket listing and no direct route to Files.

## Routing and operation

- `/api/pdf-launch` (platform host): authenticated owner list, create, revoke. POST multipart forms; same-origin checks, account validation, rate limits and bounded uploads. Public access is never authorized by a browser-supplied owner ID.
- `https://docs.p.hashcodcodespace.dev/d/<opaque-id>/<slug>.pdf`: Caddy forwards the exact reserved `docs` host to the early isolated PHP handler, ahead of the tokenized project handler. The existing wildcard DNS and Railway HTTPS termination are reused. No platform cookies or private platform APIs on that origin.
- Public links are unlisted (anyone possessing a link can open it), with optional password protection. This is not DRM: turning off the download action cannot stop a reader from saving bytes or taking a screenshot. Previously downloaded copies cannot be recalled on revocation.
- The online edition requires a signed account with tool access to publish. The Windows loopback edition shows the same entry point and explains that publishing requires the hosted platform; local editing and saving remain available. No new secrets or deployment service are required. The persistent database must remain configured; a failure does not silently fall back to instance-local storage.
- Existing `docs` project slug was already reserved; this avoids taking over a user-created project. Railway terminates TLS, Caddy forwards only the reserved exact host. PDFs are separate from platform sessions and publishing does not trigger a redeployment per file.

## Verification

- `php tests/test_pdf_launch.php` (local fixture validation). Against a disposable loopback PostgreSQL instance, run `PDF_LAUNCH_TEST_DB=postgres php tests/test_pdf_launch_pg.php` (optional `PDF_LAUNCH_TEST_PORT` and `PDF_LAUNCH_TEST_USER`). Covers persistent PDF byte integrity, account isolation, passwords, revocation, expiration and rate limits.
- In `center-empty-state-build`, install the existing dependencies and Playwright for Python, then run `python tests/test_pdf_launch.py` with Chromium installed (optional `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`). The browser test intercepts every request: mocked editor and API, no account data or real publication. Covers the save bridge, explicit confirmation, password configuration, QR, mobile layout and revoke.
- `caddy adapt --config Caddyfile --adapter caddyfile --validate`.
- After deployment, the owner must test a harmless document through the real signed-in Files and Launch flow. Check anonymous access, password response, revocation and digest against the original. Do not use production customer documents as test fixtures.

ECC delivery sequence: understand existing routing/account storage, plan scoped UI and backend, test, implement, review, verify and commit. No ECC runtime dependency was added.
