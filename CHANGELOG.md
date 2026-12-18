# Changelog

All notable changes to this project are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/).

## [0.2.0] - 2026-12-18

### Added
- Popup, popunder and tab-under blocking on every site: `$popup` filter rules (which adblock-rust ignores), redirect-chain checks, and click-intent detection for link hijacks, dead clicks and invisible overlays. Per-site toggle in the panel.
- "Reset all settings to defaults" on the settings page. Custom filters are kept.

## [0.1.0] - 2026-12-18

First public release.

### Added
- Brave's `adblock-rust` engine (0.13.7, rev `9e7edab`) compiled to WebAssembly, with Brave's default/additional two-engine logic.
- Network blocking with `$redirect` resources, `$important`, `$removeparam` and `$csp`; Standard / Aggressive / Allow-all modes.
- Cosmetic filtering through Brave's own `content_cosmetic.ts` (vendored unchanged), including procedural and action filters.
- Scriptlet injection from Brave's `resources.json`.
- Fingerprinting protection (farbling): canvas, WebGL, Web Audio, hardware concurrency, language, media devices and screen, with Brave's webcompat exceptions.
- Debouncing, query-parameter filtering, HTTPS upgrades (Standard / Strict), Global Privacy Control, cross-site referrer capping.
- Cookie blocking (All / Cross-site / Disabled), per-site script blocking, "Forget me when I close this site".
- Domain-blocking and HTTPS-failure interstitials.
- Brave's full list catalog with automatic daily updates, regional list auto-enable and custom filters.
- Shields panel and settings page in English and Arabic.
- Import tool that copies data and the enabled-list set from a local Brave install.

[0.2.0]: https://github.com/ksa402/brave-shields-full-engine/releases/tag/v0.2.0
[0.1.0]: https://github.com/ksa402/brave-shields-full-engine/releases/tag/v0.1.0
