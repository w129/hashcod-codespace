# Magpie

- Source: https://github.com/yetone/magpie
- Integration reference: `822f2b30427a4fac55d265335e3be326b486e279`
- Copyright (c) 2026 yetone; MIT, see `LICENSE`.
- The first toolbar button uses the original vector from `internal/gui/assets/icons/magpie.svg`, represented in `center-empty-state-build/MagpieIcon.jsx`.
- The integration loads the actual UI from each user's connected Magpie web server. Hashcod does not provide an imitation of its pages or a replacement backend.
- `magpie-build/runtime/` builds the pinned original Go source as an independent personal server. Its source archive SHA-256 is verified before building. No Magpie plugins execute inside the shared Hashcod runtime.

See `MAGPIE.md` for setup, isolation, browser limitations and validation.
