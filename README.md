<div align="center">

<img src="extension/icons/on-128.png" width="96" alt="Shields icon">

# Brave Shields: Full Engine

**Brave Shields as a browser extension, running Brave's real ad-block engine.**

Chrome · Edge · Opera · Vivaldi · other Chromium browsers · Firefox

[![CI](https://github.com/ksa402/brave-shields-full-engine/actions/workflows/ci.yml/badge.svg)](https://github.com/ksa402/brave-shields-full-engine/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/ksa402/brave-shields-full-engine)](https://github.com/ksa402/brave-shields-full-engine/releases/latest)
[![License: MPL 2.0](https://img.shields.io/badge/License-MPL_2.0-brightgreen.svg)](LICENSE)

<br>

<img src="docs/images/overview.png" alt="The Shields panel in the Brave and Plus editions, on a news site">

</div>

> [!IMPORTANT]
> This is an independent community project. It is **not affiliated with, endorsed by, or supported by Brave Software, Inc.**
> "Brave" and "Brave Shields" are trademarks of Brave Software, used here only to say where the engine and logic come from.

Brave Shields is built into the Brave browser, so you can't install it anywhere else. This project rebuilds it as an extension, with Brave's own [`adblock-rust`](https://github.com/brave/adblock-rust) engine (compiled to WebAssembly), Brave's filter lists, and ports of the Shields code in [`brave-core`](https://github.com/brave/brave-core).

## Pick your download

There are two editions. Install one, not both.

| Edition | What it is |
|---|---|
| **`brave`** | Brave Shields, with nothing added. Only features Shields itself has. |
| **`plus`** | The same, plus popunder blocking, Twitch ad blocking, and optional tools from other blockers. |

Each edition comes in three packages, split by what the browser supports:

| Package | For | Network blocking |
|---|---|---|
| **`chromium-mv3`** | Chrome, Edge, Opera, Vivaldi and any other Chromium browser (128+) | Brave's lists converted to Chrome's built-in rules |
| **`chromium-mv2`** | Chromium browsers that still run Manifest V2 extensions: [Helium](https://helium.computer/), [ungoogled-chromium](https://github.com/ungoogled-software/ungoogled-chromium), [Supermium](https://github.com/win32ss/supermium), [Thorium](https://github.com/Alex313031/thorium) | Brave's engine checks every request live |
| **`firefox`** | Firefox 128+ and browsers based on it | Brave's engine checks every request live |

If your browser can run `chromium-mv2`, prefer it: it's the most precise. Otherwise use `chromium-mv3`.

## Install

Download the zip you picked from the [latest release](https://github.com/ksa402/brave-shields-full-engine/releases/latest) and turn off any other content blocker first.

**Chromium browsers**

1. Unzip it to a folder you'll keep.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and select the folder that contains `manifest.json`.

**Firefox**

The package isn't signed by Mozilla yet, so regular Firefox only loads it temporarily, until you restart the browser:

1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on** and select the zip.

Firefox Developer Edition, Nightly and ESR can install it permanently after you set `xpinstall.signatures.required` to `false` in `about:config`.

## Features

### Both editions

- **Trackers & ads blocking** with Brave's Aggressive, Standard and Allow all modes, globally and per site
- **Cosmetic filtering** with Brave's own `content_cosmetic.ts`, including procedural filters and first-party detection
- **Scriptlets** from Brave's `resources.json`, also on pages with a strict Content-Security-Policy
- **Fingerprinting protection (farbling)**: canvas, WebGL, audio, CPU count, language, media devices, screen. Stable within a site, different across sites, new every session
- **HTTPS upgrades** (Strict / Standard), with Brave's exception list. Local addresses like `192.168.1.1` are left alone
- **Cookie blocking** (All / Cross-site / Disabled), **script blocking**, **Forget me when I close this site**
- **Debouncing** (skips tracking redirects) and **query filtering** (strips `fbclid`, `gclid`, …)
- **Global Privacy Control**, referrer capping, no link-click pings, no Chrome ad APIs
- **Block element** picker and **Copy clean link** in the right-click menu
- Brave's full **list catalog**, custom filters, and filter lists by URL
- Interface in English and Arabic

### Plus only

On by default:

- **Popup, popunder and tab-under blocking.** Many sites hook every click and open an ad tab from a throwaway domain that no list knows. Plus compares where you meant to go with what opened, and closes the tab. It also applies the 4,000+ `$popup` rules in Brave's lists, which `adblock-rust` ignores.
- **Twitch ads**, with the [TwitchAdSolutions](https://github.com/ryanbr/TwitchAdSolutions) script

Off until you turn them on:

- Extra lists: AdGuard (Base, Tracking, URL Tracking, Social, Annoyances, DNS), uBlock Origin (Annoyances, Badware), URLhaus, Phishing, Peter Lowe
- Block third-party scripts, third-party frames or remote fonts, per site or everywhere
- Prevent WebRTC from leaking your local IP address
- Block link preloading, notification prompts (Chromium) and CSP reports
- Ask sites for their English version
- **Remove once**: delete an element until the next reload

Plus can also back up, restore and reset its settings.

<details>
<summary><b>See the settings page (Plus edition)</b></summary>
<br>
<img src="docs/images/settings-plus.png" width="640" alt="Settings page of the Plus edition">
</details>

## How it compares

### Packages

| | `chromium-mv2`, `firefox` | `chromium-mv3` |
|---|---|---|
| Who decides on a request | `adblock-rust`, live | Chrome, from converted rules |
| Rules applied | All | Those Chrome's rule format can express. `redirect-rule` without a specific address and some rare options are skipped |
| New list rules between releases | All | Additions are applied. A rule **removed** upstream stays until the next release |
| Very large extra lists | Full | Cut at Chrome's limit of 30,000 added rules. The settings page tells you when that happens |
| Cosmetic filtering, scriptlets, farbling | Same | Same |

### With [gasanache/brave-shields-extension](https://github.com/gasanache/brave-shields-extension)

A different take on the same idea, compared at v1.0.10 ([`f2bbe74`](https://github.com/gasanache/brave-shields-extension/commit/f2bbe74622bcf898531187a4de8ff01c2467ba47)):

| | This project (Plus) | gasanache/brave-shields-extension |
|---|---|---|
| Packages | Chromium MV3, Chromium MV2, Firefox | Chromium MV3 |
| Engine checks requests live | ✅ MV2 and Firefox | ❌ |
| `adblock-rust` | 0.13.7, the revision current Brave uses | 0.12 |
| Lists | Brave's catalog, plus optional AdGuard and uBO lists | EasyList, EasyPrivacy, uBO, Peter Lowe |
| List updates | Every 24 hours | With each build |
| Farbling, debouncing, query filtering, HTTPS upgrades, GPC | ✅ | ❌ |
| Popunder blocking | ✅ | ❌ |
| YouTube | Brave's and uBO's scriptlets | Its own dedicated scripts |
| Twitch | TwitchAdSolutions | TwitchAdSolutions-based |

## What happens when Brave ships an update

| What | Examples | Here |
|---|---|---|
| **Filter lists** | New ad and tracker rules | ✅ Automatic, every 24 hours, from the sources in Brave's catalog |
| **Rule files** | Debounce, query filter, clean URLs, webcompat and HTTPS exceptions, list catalog | ✅ Automatic, every 24 hours, from Brave's GitHub repositories |
| **Scriptlets** | `resources.json` | ✅ Brave's own ones automatic in MV2 and Firefox. In MV3 they ship with each release, because Chrome doesn't allow downloading code |
| **Engine and Shields logic** | A new `adblock-rust`, a new Shields feature | 🔧 Needs a new release of this project |

## Limitations

- **The `brave` edition is as close as an extension can get, not identical.** Not ported: CNAME uncloaking, font and Web Worker farbling, the localhost-access permission, Shred. Farbled numbers come from a different random generator than Brave's, so they behave the same but aren't the same values.
- **Timing.** Brave injects its protections from inside the browser. An extension sends them when a page starts loading, so a very early page script can occasionally run first. In MV3 that's more likely right after the browser wakes the extension.
- **Firefox** has no per-site cookie exceptions for extensions. Cross-site cookies are kept in a separate jar per site instead of being blocked, and "Disabled" for one site has no effect.
- **Popups are closed, not prevented**, so an ad tab can flash briefly.
- **Twitch ad breaks aren't seamless.** The script switches to another stream for the break, so playback can freeze for some seconds and drop in quality. Twitch also changes its ads often, so expect it to fail at times.
- Not on the Chrome Web Store or Firefox Add-ons, so the extension itself doesn't update automatically.

## Building

You need [Rust](https://rustup.rs/) with the `wasm32-unknown-unknown` target, `wasm-bindgen-cli` 0.2.130 and Node.js 22+.

```sh
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.130 --locked
npm ci
npm run build     # all six packages, in dist/
npm test
```

End-to-end tests run the packages in a real browser against a local server, with a throwaway profile:

```sh
node tools/test/e2e.mjs chromium-mv3 "<path to Chrome>" plus
node tools/test/e2e.mjs firefox "<path to Firefox>" brave
```

`npm run import-brave-data` refreshes the bundled lists and data from a local Brave install, and `npm run update-twitch` refreshes the Twitch script.

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) maps every part to the `brave-core` file it comes from.

## Credits

- **[Brave Software](https://brave.com/)**: the engine, the design and logic of Shields, the list catalog and the data files. [adblock-rust](https://github.com/brave/adblock-rust), [brave-core](https://github.com/brave/brave-core), [adblock-lists](https://github.com/brave/adblock-lists), [adblock-resources](https://github.com/brave/adblock-resources).
- **[uBlock Origin](https://github.com/gorhill/uBlock)** and **[uAssets](https://github.com/uBlockOrigin/uAssets)**: most scriptlets and stand-in resources, many filters, and the ideas behind `$popup` handling and the third-party switches.
- **[EasyList](https://easylist.to/)**, **Fanboy**, **[AdGuard](https://github.com/AdguardTeam/AdguardFilters)**, **[malware-filter](https://gitlab.com/malware-filter)**, **[Peter Lowe](https://pgl.yoyo.org/adservers/)** and every regional list maintainer.
- **[TwitchAdSolutions](https://github.com/ryanbr/TwitchAdSolutions)**, originally by [pixeltris](https://github.com/pixeltris/TwitchAdSolutions): the Twitch script.
- **[gasanache/brave-shields-extension](https://github.com/gasanache/brave-shields-extension)**: an earlier MV3 take on the idea.

Licenses for everything included are in [NOTICE.md](NOTICE.md).

## License

[MPL-2.0](LICENSE), like `brave-core` and `adblock-rust`. Bundled lists and resources keep their own licenses.
