# Changelog

All notable changes to this project are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/).

## [0.3.0] - 2026-12-18

### Added
- **Manifest V3 build for regular Google Chrome, Edge and other MV3 Chromium browsers** (`dist/mv3/`, built from the same codebase):
  - ABP-to-DNR compiler (`abp-to-dnr.js`) converting Brave's bundled lists into 12 static DNR rulesets with domain-merging compression (~24k rules covering 129k+ Brave Standard rules, +16.6k rules covering 115k+ Aggressive first-party rules), preserving `$redirect` (74 neutered resources from Brave's `resources.json`), `$csp`, `$removeparam`, `$important`, and Brave's Standard vs Aggressive first-party split.
  - Real `adblock-rust` WASM engine in the MV3 Service Worker (deserialized from IndexedDB in ~25 ms) powering Brave's `content_cosmetic.ts`, procedural filters, domain-block interstitials, and popup ad-domain checks.
  - Native `chrome.scripting` MAIN-world injection for fingerprinting protection (farbling) and Global Privacy Control (bypasses strict page CSP).
  - Full privacy suite via DNR + `webNavigation`: GPC, cookie blocking (All / Cross-site), cross-site referrer policy, reduced `Accept-Language`, Brave's `query-filter.json` parameter stripping, HTTPS upgrades with fallback/interstitial, debouncing, popup/popunder/tab-under blocking, script blocking, forget-on-close, and custom filters + non-bundled regional lists compiled dynamically into DNR.
- **Dedicated Twitch ad blocking** (both MV2 and MV3):
  - Stream-swap HLS video ad blocking powered by MIT-licensed [TwitchAdSolutions](https://github.com/ryanbr/TwitchAdSolutions) (`vaft`), injected at `document_start` in the MAIN world (with zero CSP issues in MV3).
  - Stream Display Ads (L-bar / lower-third / side-by-side) cosmetic hiding and player resize fix.
  - Global toggle in Settings (`twitchAdblock`), automatically respecting per-site Shields and Adblock settings.
- `npm run update-twitch` helper script to refresh vendored `vaft`.
- Nonce-aware CSP script injection fallback in `content.js` for MV2.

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

[0.3.0]: https://github.com/ksa402/brave-shields-full-engine/releases/tag/v0.3.0
[0.2.0]: https://github.com/ksa402/brave-shields-full-engine/releases/tag/v0.2.0
[0.1.0]: https://github.com/ksa402/brave-shields-full-engine/releases/tag/v0.1.0
