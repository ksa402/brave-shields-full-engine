<div align="center">

<img src="extension/icons/on-128.png" width="96" alt="Shields icon">

# Brave Shields — Full Engine

**Brave Shields as a browser extension, running Brave's real ad-block engine.**

Brave's [`adblock-rust`](https://github.com/brave/adblock-rust) engine compiled to WebAssembly,
Brave's own filter lists and data files, and faithful ports of the Shields logic from
[`brave-core`](https://github.com/brave/brave-core), for Chromium browsers such as [Helium](https://helium.computer/).

[![CI](https://github.com/ksa402/brave-shields-full-engine/actions/workflows/ci.yml/badge.svg)](https://github.com/ksa402/brave-shields-full-engine/actions/workflows/ci.yml)
[![License: MPL 2.0](https://img.shields.io/badge/License-MPL_2.0-brightgreen.svg)](LICENSE)
![Manifest V2](https://img.shields.io/badge/manifest-v2-orange)
![Engine](https://img.shields.io/badge/adblock--rust-0.13.7-fb542b)

</div>

> [!IMPORTANT]
> This is an independent community project. It is **not affiliated with, endorsed by, or supported by Brave Software, Inc.**
> "Brave" and "Brave Shields" are trademarks of Brave Software. They are used here only to describe where the engine and logic come from.
> All credit for the engine, the filter-list curation and the Shields design goes to Brave. See [Credits](#credits).

---

## Contents

- [Why this exists](#why-this-exists)
- [Features](#features)
- [Popup and popunder blocking](#popup-and-popunder-blocking)
- [Screenshots](#screenshots)
- [Install](#install)
- [How it works](#how-it-works)
- [Comparison with brave-shields-extension](#comparison-with-gasanachebrave-shields-extension)
- [What happens when Brave ships an update](#what-happens-when-brave-ships-an-update)
- [Limitations](#limitations)
- [Building from source](#building-from-source)
- [Project layout](#project-layout)
- [Credits](#credits)
- [License](#license)

## Why this exists

Brave Shields isn't an extension. It's C++ built into the browser, sitting on top of the Rust engine. You can't copy it into another browser.

This project rebuilds it as an extension, staying as close to Brave as an extension allows:

- The **same engine**, at the same revision Brave ships (`adblock-rust` 0.13.7, `9e7edab`). It decides **every request** at runtime. Lists aren't pre-converted into a reduced static rule set.
- The **same lists**: Brave's own list catalog (63 lists, including regional ones), with the same "default engine" and "additional engine" split Brave uses.
- The **same cosmetic filtering script**: Brave's `content_cosmetic.ts`, vendored unchanged and driven through the same `cf_worker` interface Brave's C++ exposes.
- The **same algorithms** for debouncing, query filtering and fingerprint farbling, ported line by line and annotated with the `brave-core` file each piece comes from.

## Features

| Feature | Brave Shields equivalent |
|---|---|
| **Trackers & ads blocking**: Aggressive / Standard / Allow all | Same modes. Standard spares first-party requests from the default lists; Aggressive blocks them. |
| **Network filtering** with redirects to neutered resources (`$redirect`), `$important`, `$removeparam`, `$csp` | `AdBlockEngineWrapper::ShouldStartRequest`, CSP helper |
| **Cosmetic filtering**: generic, site-specific and procedural (`:has-text`, `:upward`, …), action filters | Brave's `content_cosmetic.ts` + `procedural_filters.ts`, with first-party detection in Standard mode |
| **Scriptlet injection** from Brave's `resources.json` | Same globals (`scriptletGlobals`, `deAmpEnabled`) |
| **Fingerprinting protection (farbling)**: canvas, WebGL, Web Audio, hardware concurrency, language, media devices, screen | Per-session, per-site token. Canvas uses Brave's exact HMAC-SHA256 + LFSR algorithm; audio uses Brave's fudge factor. Brave's webcompat exceptions apply. |
| **Upgrade connections to HTTPS**: Strict / Standard / Disabled | Standard falls back to HTTP; Strict shows an interstitial. Brave's exception list applies. |
| **Popup, popunder and tab-under blocking** on every site | **Goes beyond Brave**, see [below](#popup-and-popunder-blocking) |
| **Block cookies**: All / Cross-site / Disabled | |
| **Block scripts** per site | |
| **Forget me when I close this site** | |
| **Debouncing**: skips bounce-tracking redirect URLs | `debounce_rule.cc`, Brave's `debounce.json` |
| **Query filtering**: strips `fbclid`, `gclid`, … on cross-site navigations | `query_filter/browser/utils.cc`, Brave's `query-filter.json` |
| **Global Privacy Control** (`Sec-GPC` + `navigator.globalPrivacyControl`) | |
| **Cross-site referrer capping** | |
| **Domain blocking interstitial** ("This site is blocked") | |
| **Filter list manager**: the full Brave catalog, auto-enables the regional list for your browser language, custom filters | brave://settings/shields/filters |
| **Automatic list updates** every 24 hours from each list's upstream source | Brave's component updater |
| **Per-site settings** in a Shields-style panel, with a blocked-resources list | Shields panel |
| **Reset all settings to defaults** in one click (custom filters are kept) | |
| UI in **English and Arabic** (follows the browser language) | |

## Popup and popunder blocking

Many sites hook every click and open an ad tab from a throwaway domain that no filter list knows. Brave leaves this to Chromium's popup blocker, which allows any popup opened during a click, and `adblock-rust` doesn't implement the `$popup` filter option, so the thousands of `$popup` rules already in Brave's lists have no effect there.

This extension handles it in layers:

1. **`$popup` rules** from the enabled lists (4,000+) are applied, along with addresses the engine would block, at **every hop** of the new tab's redirect chain.
2. **Link hijack:** you clicked a link to X, but a different site opened in a new tab. It's closed, and you stay on your tab.
3. **Dead click:** you clicked empty space or an invisible overlay, and another site opened. It's closed.
4. **Tab-under:** the page opens your link in a new tab and turns the current tab into an ad. You're sent to the link you clicked instead.

Links you open in a new tab on purpose are never touched. Windows opened by real buttons (logins, payments, downloads) are allowed unless their address is listed; **Aggressive** mode blocks those too, except for well-known login and payment sites. You can turn popup blocking off per site in the panel.

## Screenshots

<p align="center">
  <img src="docs/images/popup.png" width="300" alt="Shields panel">
  &nbsp;&nbsp;
  <img src="docs/images/settings.png" width="480" alt="Settings page">
</p>

## Install

> [!NOTE]
> The extension is **Manifest V2**, because running a real engine per request needs blocking `webRequest`.
> It works in Chromium browsers that still run MV2 extensions, such as **Helium**. Regular Google Chrome no longer runs MV2 extensions (see [Limitations](#limitations)).

1. Download `brave-shields-full-engine-vX.Y.Z.zip` from [Releases](https://github.com/ksa402/brave-shields-full-engine/releases) and unzip it.
2. Open `chrome://extensions` (`helium://extensions` in Helium) and turn on **Developer mode**.
3. Click **Load unpacked** and select the unzipped folder (the one that contains `manifest.json`).
4. **Turn off any other content blocker.** Helium ships uBlock Origin built in; disable it so two blockers don't fight over the same requests.

## How it works

```
                    ┌───────────────────────── background page ─────────────────────────┐
  network request → │ webRequest.onBeforeRequest                                         │
                    │   ├─ main_frame: debounce → query filter → HTTPS upgrade → domain block
                    │   └─ subresources: Shields.should_start_request()  ◄── adblock-rust (WASM)
                    │ onBeforeSendHeaders: GPC, cookies, referrer, Accept-Language         │       default engine
                    │ onHeadersReceived:   Set-Cookie, $csp rules                          │     + additional engine
                    └───────────────────────────────▲───────────────────────────────────┘
                                                    │ frame config / class-id queries
                    ┌───────────────────────── content script ──────────────────────────┐
  page            → │ content.js  (port of cosmetic_filters_js_handler.cc)               │
                    │   ├─ scriptlets + farbling  → injected into the page's main world  │
                    │   └─ cosmetic filtering     → Brave's content_cosmetic.ts (vendored)│
                    └────────────────────────────────────────────────────────────────────┘
```

Each module names the `brave-core` file it ports. The full map is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Comparison with [gasanache/brave-shields-extension](https://github.com/gasanache/brave-shields-extension)

There's another good project with a similar goal. The two take **different approaches**, and each is the better pick for different people. Compared against v1.0.10 (commit [`f2bbe74`](https://github.com/gasanache/brave-shields-extension/commit/f2bbe74622bcf898531187a4de8ff01c2467ba47)):

| | **This project** | **gasanache/brave-shields-extension** |
|---|---|---|
| Manifest | V2 (blocking `webRequest`) | **V3** (declarativeNetRequest) |
| Runs in regular Google Chrome | ❌ | ✅ |
| Network blocking | adblock-rust decides **every request** at runtime | Lists converted to static DNR rules **at build time** |
| Rules used | All rules from all enabled lists | Capped at 10,000 per list (≈16k total); regex rules skipped |
| `$redirect`, `$csp`, `$removeparam`, `$important` | ✅ | ❌ (rules with these options are dropped) |
| Standard vs Aggressive | Brave's two-engine logic (first-party exemption for default lists) | Aggressive adds ≈20 common first-party trackers |
| Filter lists | **Brave's catalog** (63 lists: Brave defaults, Brave first-party, cookie notices, regional, …) | EasyList, EasyPrivacy, uBO filters/privacy, Peter Lowe |
| List updates | Automatic, every 24 h | Fixed at build time |
| adblock-rust version | 0.13.7 (same revision as current Brave) | 0.12 |
| Cosmetic filtering | Brave's own `content_cosmetic.ts`, incl. first-party detection and procedural filters | Custom observer script |
| Scriptlet injection | From a content script (inline `<script>`) | `chrome.scripting` in the MAIN world (**bypasses page CSP**) |
| Fingerprinting protection | **Farbling** (canvas, WebGL, audio, CPU count, language, screen, media devices) | Blocks known fingerprinting scripts by list; optional "Force English (US)" locale/timezone spoof |
| Debouncing / query filtering / HTTPS upgrade / GPC | ✅ | ❌ |
| Popunder / tab-under blocking | ✅ `$popup` rules + click-intent detection | ❌ |
| YouTube | Scriptlets from Brave's lists | **Dedicated handling** (ad-free player requests, SABR fix) |
| Twitch | Scriptlets from Brave's lists | **Dedicated stream-swap ad blocking** |

**Which one should you use?**

- You want **Brave Shields itself** (same engine, same lists, same behaviour) in Helium or another MV2-capable browser: **this project**.
- You use **regular Google Chrome**, or you mostly care about **Twitch** ads: **gasanache/brave-shields-extension**.

## What happens when Brave ships an update

Brave updates Shields in three layers. This is how each one reaches the extension:

| Layer | Examples | Here |
|---|---|---|
| **Filter lists** | New ad/tracker rules (changes daily) | ✅ **Automatic.** Every enabled list is re-downloaded every 24 h from the upstream sources in Brave's catalog. You can also run **Update lists now** in the settings. |
| **Brave data files** | `resources.json` (scriptlets), `debounce.json`, `query-filter.json`, webcompat exceptions, list catalog | ⚠️ **Manual for now.** Run `npm run import-brave-data` to copy them from a local Brave install, then rebuild or reload. Automatic updates are on the [roadmap](#roadmap). |
| **Engine and browser logic** | New `adblock-rust` release, new Shields features in `brave-core` | 🔧 **Needs a release of this project.** Bump the engine revision in `engine/Cargo.toml` or port the change, then rebuild. This applies to any project built on Brave's code outside the browser. |

## Limitations

These are the honest differences from Brave itself:

- **Manifest V2 only.** Google Chrome stopped running MV2 extensions. Helium and other forks that keep MV2 work. An MV3 port would mean giving up the runtime engine for static rules, which is exactly what this project avoids.
- **Injection timing and CSP.** Brave injects scriptlets and farbling from inside the renderer. Here they're injected from a content script, delivered as early as possible (pushed to each frame the moment it commits). On rare pages a page script can still run first. On pages with a strict Content-Security-Policy the inline injection can be blocked.
- **Farbling coverage.** Not covered: fonts, Web Workers, plugin lists and user-agent farbling. Integer farbling uses splitmix64 instead of Brave's randen, so the values differ from Brave's while the behaviour (stable per site and session, different across sites) is the same.
- **Popups are closed, not prevented.** A blocked ad tab can flash for a moment before it closes. Ads opened by a real button from an unlisted domain get through in Standard mode.
- **Not ported:** CNAME uncloaking (needs DNS access extensions don't have), the element picker, the localhost-access permission and Shred.

## Roadmap

- [ ] Manifest V3 build for regular Google Chrome, from the same codebase
- [ ] Dedicated Twitch ad handling
- [ ] Automatic updates for Brave data files (`resources.json`, debounce, query filter, webcompat) from Brave's GitHub repositories
- [ ] Element picker ("Block elements"), ported from Brave's `element_picker.ts`
- [ ] Font and Web Worker farbling
- [ ] Optional MAIN-world injection via `chrome.scripting` where the browser supports it in MV2

## Building from source

Requirements: [Rust](https://rustup.rs/) with the `wasm32-unknown-unknown` target, `wasm-bindgen-cli` **0.2.130**, and Node.js 20+.

```sh
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.130 --locked
npm ci
npm run build     # engine → WASM, Brave's cosmetic script → bundle
npm test          # unit tests + engine smoke test against Brave's lists
```

Then load the `extension/` folder unpacked.

To refresh the bundled Brave data (lists, catalog, scriptlets, rules) from a local Brave install:

```sh
npm run import-brave-data                    # default Brave location on Windows
npm run import-brave-data -- "<Brave User Data folder>"
```

The import also records which lists are enabled in that Brave install, so the extension starts with the same configuration.

## Project layout

```
engine/                    Rust crate: WASM bindings around adblock-rust (port of AdBlockEngineWrapper)
extension/
  manifest.json
  background/              network blocking, settings, debounce, query filter, list manager
  content/                 content.js (cosmetic handler + farbling), cosmetic_bundle.js (generated)
  data/                    Brave's catalog, lists, resources.json and rule files
  engine/                  generated WASM + JS glue
  popup/  options/  pages/ UI (Shields panel, settings, interstitials)
vendor/brave-core/         Brave's content_cosmetic.ts and procedural_filters.ts, unchanged
tools/                     build, data import, icons, tests
docs/                      architecture notes and screenshots
```

## Credits

This project is built on other people's work:

- **[Brave Software](https://brave.com/)**: the engine, the Shields design and logic, the filter-list catalog and curation, and the data files.
  - [brave/adblock-rust](https://github.com/brave/adblock-rust) (MPL-2.0): the ad-block engine, used unmodified as a dependency.
  - [brave/brave-core](https://github.com/brave/brave-core) (MPL-2.0): Shields logic that this project ports to JS/Rust, and the vendored `content_cosmetic.ts` / `procedural_filters.ts`.
  - [brave/adblock-lists](https://github.com/brave/adblock-lists) and [brave/adblock-resources](https://github.com/brave/adblock-resources): Brave's lists and resources.
- **[uBlock Origin](https://github.com/gorhill/uBlock)** and **[uAssets](https://github.com/uBlockOrigin/uAssets)** (GPLv3): most scriptlets and redirect resources in `resources.json`, and the uBO filter lists.
- **[EasyList](https://easylist.to/)**, **Fanboy** and every regional list maintainer in Brave's catalog: the filter lists themselves.
- **[gasanache/brave-shields-extension](https://github.com/gasanache/brave-shields-extension)**: the MV3 take on the same idea, and a useful point of comparison.

Third-party data keeps its own license. See [NOTICE.md](NOTICE.md).

## License

[MPL-2.0](LICENSE), the same license as `brave-core` and `adblock-rust`.
Files in `vendor/brave-core/` are © The Brave Authors and are included unchanged under MPL-2.0.
Filter lists and resources in `extension/data/` remain under their original licenses.
