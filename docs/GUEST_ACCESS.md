# Three-day guest entry

The login form includes a ticket button immediately to the right of WhatsApp. It uses the exact existing Icons8 `ios-filled/svg/travel/combi-ticket.svg` geometry, inlined as `GuestTicketIcon` so desktop packages do not need the excluded full icon catalogue. Keyboard focus, a Spanish accessible label, disabled/busy handling and error/retry states are included.

`POST /api/platform-auth {action:"guest",turnstileToken}` uses the same origin, consent, body limit, rate-limit and configured Cloudflare checks as account entry. It creates an independent account through the existing server-side Auth Admin transport, with a random internal address/password. Neither credential is returned. The administrator-owned `app_metadata.hashcod_guest` records `issuedAt` and `until` exactly 72 hours apart; `hashcod_pro` grants Pro until that same deadline. No browser claim or user metadata can grant access.

The signed HttpOnly auth cookie includes this guest deadline and cannot outlive it. Guest creation time does not start the normal free month. Existing Pro lookup, endpoint guards, per-user identity, storage and AI quotas remain in use. A guest cannot generate invitations for more guest windows. An unrelated browser period cookie is cleared on guest entry and guest logout, and subscription refresh caps any guest Pro expiry to the original deadline.

A separate signed HttpOnly browser pass resumes that same account after logout, without creating an account or extending the deadline. The pass is retained for one year to remember that the browser's window has already expired. Resume checks the account's current administrator metadata and ban/deletion status. New-account creation uses a base limit of three per network per 24 hours, in addition to the endpoint request limit; the existing security framework may apply its verified-clearance multiplier. This is browser-based guest access, not a guarantee of one trial per human: clearing browser data loses the pass. No automatic deletion of guests' stored work is introduced.

After entry the platform automatically opens the technical session without requiring a second checkout click. “Invitado” stays visible in the subscription panel and beside logout, including mobile. The original expiry is shown, and the page returns to entry when that server-derived deadline is reached. A confirmed unavailable/revoked Pro grant is not presented as active.

## Configuration and parity

Uses the existing `HASHCOD_AUTH_SUPABASE_URL` and server-side Auth Admin service key used for key-file account creation. No public key, secret, table, migration, dependency or anonymous-signup setting is added. If this server-side account service is unavailable/unconfigured, guest entry reports a clear error and does not fabricate a local Pro grant.

The root PHP and shared frontend are canonical for hosted and loopback editions. The desktop workflow already copies these sources and rebuilds this bundle on main pushes. The icon is inline to avoid its `icons8-library` exclusion. The login screen follows the existing `HASHCOD_REQUIRE_LOGIN` configuration; an offline desktop with login disabled keeps its current entry behavior. Guest account creation requires connectivity to the configured account service. A native Windows installer was not executed in this session.

## Verification

- `tests/security/test-guest-account.php`: actual guest/auth/Pro helpers with isolated provider and cookie transport; 72-hour deadline, identity, trusted metadata, bounded session, no free month, resume without renewal, expiry, tampering, ban, outage and creation rate limit.
- `tests/security/test-guest-entry-api.php`: actual auth/invitation endpoints with isolated dependencies; origin, POST-only action, size, consent, Cloudflare, rate limits and guest-invitation rejection before cookie writes.
- `tests/security/test-period-subscription-failure.php`: existing status cases plus guest expiry cap/no free trial.
- `tests/e2e/test_guest_entry_browser.cjs`: compiled full frontend at desktop/mobile sizes, ticket placement, error/retry, one guest request, automatic entry without checkout, identity label after reload, Cloudflare and key-file mode. HTTP responses are fixtures; no live account was created by these tests.
- Existing subscription clock and stability regressions; PHP/JS syntax checks and frontend build.
