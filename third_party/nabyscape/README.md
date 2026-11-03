# NabyScape attribution and source provenance

Upstream: https://github.com/BillyNabil/nabyscape
Pinned commit: `7efdbdbe1b1672e8a2fd14366b07ce150530f418` (v2.25.3-era main).
Copyright (c) 2026 BillyNabil. MIT license: [LICENSE](LICENSE).

Hashcod's `center-empty-state-build/nabyscape/` is an adapted browser implementation, not the original WPF application embedded in a browser. The upstream Windows app targets .NET 10 and Windows desktop APIs. No native executable, update installer, credential store, microphone listener or system control is loaded by this integration.

Original source reference files retained here:

- `Models.cs`: upstream `src/NabyScape/Application/Models.cs`, particularly `Countdown` and `SessionState`.
- `StopwatchState.cs`: upstream `src/NabyScape/Features/Activities/StopwatchState.cs`.
- `LyricsService.cs`: upstream `src/NabyScape/Features/Media/LyricsService.cs`, particularly `LyricTiming.Parse`, `Index`, `VocalIndex`.
- `IslandGeometry.cs`: upstream `src/NabyScape/Motion/IslandGeometry.cs`, particularly `IslandGeometry.Create`.

These C# reference sources are not compiled into or run by Hashcod. The named algorithms were adapted into JavaScript in `nabyscape/core.js`, preserving timed blank/instrumental handling and deadline recovery, with browser bounds and local state handling. Browser stopwatch timing uses a persisted wall-clock anchor; manual device clock changes can affect elapsed time, unlike Windows' steady uptime clock.

Original logo: `website/assets/logo.png` at that commit, copied byte-for-byte into `assets/nabyscape/logo.png`. The upstream logo remains as a source asset. The visible island header is branded **Hashcod** Codespace and uses the existing official `/favicon.svg` geometry as a transparent currentColor vector, white on the dark theme; its dark-theme accents are white. Island layout follows the upstream dock with scoped React controls and an optional light theme. This is a Hashcod adaptation; upstream does not sponsor or operate the platform.

Optional external integrations, native AI/provider transports, weather/lyrics network lookup, screen capture, clipboard monitoring, system mixer, hardware metrics and local speech models were not copied into the browser. The IA button opens Hashcod's existing non-modal MCP control and retains its permissions.
