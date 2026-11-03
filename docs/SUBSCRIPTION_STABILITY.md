# Stable subscription initialization and refresh

The workspace previously initialized its own Pro flag to `false` even when the signed server-rendered page already contained an active `data-hashcod-pro-expires-at`. `PlatformPeriod` separately initialized without a subscription. This displayed a free layout until the first status response. Intermediate technical-session renewal responses could also publish a free tier before renewal completed, unmounting Files and closing editors. Repeated visibility events queued redundant checks.

The account grant helper also returned the same `null` for a confirmed absent grant and a failed admin-service lookup. The status endpoint could therefore overwrite an active signed entitlement cookie with a free snapshot after a temporary verification failure. An instance's cached negative grant could predate an activation confirmed by another instance.

## Behavior

- `subscription-state.js` provides one shared `useSyncExternalStore` snapshot for the workspace and subscription panel. It initializes from server-rendered Pro expiry/server time, and from a server-rendered trial boolean when available. An unknown initial state is neutral/loading, never presented as a confirmed free subscription. No browser storage is used as proof of payment.
- Stable verified refreshes preserve the same snapshot and mounted editor nodes. A background GET requiring technical renewal is intermediate: only the completed renewal result is applied. Concurrent startup/visibility refreshes coalesce into one in-flight operation.
- Missing or malformed subscription data does not become `tier: free`. The last verified view is retained during a failed background refresh; first entry still reports errors. Confirmed free/trial/pro responses still apply normally. A known Pro expiry uses the server clock plus monotonic browser elapsed time and removes paid tools even if verification is unavailable.
- The PHP page adds only a trial-active boolean; its private trial end/token remain hidden. Existing signed-cookie and server authorization functions are unchanged.
- `accountProLookup` distinguishes verified absence from unavailable verification, preserves the existing short cache, checks the returned user identity and uses only admin `app_metadata`. The existing `accountProEnds` wrapper still returns null on unavailable verification. A potential downgrade of a still-active signed Pro cookie bypasses a stale negative cache for confirmation.
- `platform-period-api.php` returns 503 before cookie writes for unknown/malformed entitlement verification unless an independently confirmed Edge Pro grant remains active. Confirmed revocation/expiry still clears access. No role is granted, extended or fabricated by a network failure.

The optional account-admin grant source remains disabled when no admin credential is configured, preserving the pre-existing deployment option. Browser visibility is not authorization; paid endpoint guards, origin checks, subscription expiry and server-side credentials remain authoritative.

## Verification

- `test_subscription_stability_browser.cjs`: compiled whole frontend with explicit HTTP fixtures; immediate SSR Pro, neutral unknown startup, four-event coalescing, outages/malformed responses, intermediate renewal, preserved actual editor DOM and draft, confirmed revocation and real expiry.
- `test_subscription_clock_browser.cjs`: existing ahead/behind-device-clock, revocation and trial boundaries.
- `test_platform_period.js`: existing hosted/loopback checkout, failure/retry, offline resume and renewal; fixtures now include the actual tier contract and current browser TextEncoder/TextDecoder globals.
- `test-account-pro-lookup.php` and `test-period-subscription-failure.php`: exact production helpers/API executed with isolated provider/cache transport fixtures, including stale negative cache, outage, missing/malformed responses, independent paid grants, explicit free state and absence of cookie writes on unknown verification.
- Existing full NabyScape browser regression, PHP syntax checks and bundle syntax check.

No live account grant, production database row, billing setting or credential was changed to test this fix. Production provider outages and a native Windows installer were not exercised; canonical PHP/frontend sources also serve the loopback desktop edition. No new dependency, table, migration or environment variable is required.
