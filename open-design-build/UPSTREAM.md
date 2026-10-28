# OpenDesign provenance

- Repository: https://github.com/nexu-io/open-design
- Reviewed source: `c6bb5a8b8190e17b7e9c546c731814ffe10d4f67` (package version 0.25.1).
- Original icon: `apps/web/public/brand-icon.svg`, copied unchanged to `components/open-design/icon.svg`; the React icon keeps the same SVG viewBox/path and inherited currentColor.
- License: Apache-2.0; full original LICENSE retained here and alongside the icon.
- No root NOTICE file exists at this revision. Bundled upstream skills retain their own notices in the original distribution.
- The original software runs on the user's isolated HTTPS origin; Hashcod does not replace its UI, database, API, agent runtime, root routes or authentication.
- The compose file and HTTPS proxy file in this directory are Hashcod installation helpers, not upstream source. The build checks out the immutable revision above and uses its unmodified `deploy/Dockerfile`.
- No OpenDesign paid/cloud credits or commercial account are bundled. BYOK and CLI runtimes are configured in the original application.
