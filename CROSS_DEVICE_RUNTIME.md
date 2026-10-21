# Cross-device tool availability

Two reproducible browser differences were fixed:

- Workspace Pro controls compared a server expiry to `Date.now()`. An advanced device clock hid tools while the API still reported Pro active. `PlatformPeriod` now includes `serverNow` in the subscription event and the workspace compares both timestamps from that same response. A missing server timestamp does not grant Pro. PHP authorization, account sessions, policy consent and device credentials remain authoritative.
- Dynamically loaded persistence, media and file-vault modules used historical version labels outside the mutable entry-asset list. PHP could cache them as immutable; Caddy supplied no fallback cache header because `header not @versioned ...` is not a matcher. Both servers now return current bytes with `no-store` for eight child assets, ignore obsolete validators and omit validators on responses. Their loader URLs have a new deterministic release label to escape copies already cached under the old labels. Caddy's generic static fallback now uses the default-header form.

The mutable list in `entry-assets.php` and Caddy's `@entryValidators`/`@entryRuntime` must include any future dynamic entry modules. Keep content-hashed parent entry URLs. When migrating an asset previously cached as immutable, change its URL in every loader as well as its response headers; new headers cannot evict a response the browser never requests.

Verification:

```sh
PHP_BINARY=php CADDY_BINARY=caddy node tests/test_runtime_cache.cjs
CHROMIUM_PATH=/path/to/chromium node tests/e2e/test_subscription_clock_browser.cjs
```

The cache test exercises the real Caddy configuration and PHP static handler with GET/HEAD, obsolete validators, dynamic module URLs and credential-gated initialization. The browser test loads the actual workspace bundle with clocks a year ahead/behind, then checks Pro access, revocation and paid-tool restrictions during trial. Tests use fixture accounts and make no production account changes.

Both hosted and loopback distributions use these same runtime sources. Tests do not substitute for checking a user's exact browser, extensions or physical device. The Windows installer must be rebuilt by the existing desktop release workflow before it can be described as updated.
