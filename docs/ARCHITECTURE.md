# Architecture

How each part of Brave Shields maps to this extension. Paths on the left are in
[brave/brave-core](https://github.com/brave/brave-core) unless noted otherwise.

## Brave → extension map

| Brave | What it does | Here |
|---|---|---|
| [brave/adblock-rust](https://github.com/brave/adblock-rust) `@9e7edab` | The engine: list parsing, network matching, cosmetic resources | Same crate, same revision, compiled to WASM (`engine/`) |
| `components/brave_shields/core/browser/ad_block_engine.cc` | Calls the engine per request, decides third-party | `check()` in `engine/src/lib.rs` |
| `components/brave_shields/core/browser/ad_block_engine_wrapper.cc` | Default + additional engines, 1p exemption, result merging, `StripProceduralFilters`, `MergeResourcesInto` | `Shields` in `engine/src/lib.rs` |
| `components/brave_shields/core/browser/ad_block_component_*`, `filter_list_catalog_entry.cc` | List catalog, which engine a list goes to, permission masks | `extension/background/engine.js` |
| `browser/net/brave_ad_block_tp_network_delegate_helper.cc` | Blocks / redirects subresource requests | `onBeforeRequest` in `background/main.js` |
| `browser/net/brave_ad_block_csp_network_delegate_helper.cc` | Adds `$csp` policies to documents | `onHeadersReceived` in `background/main.js` |
| `components/debounce/core/browser/debounce_rule.cc`, `debounce_service.cc` | Skips bounce-tracking URLs | `background/debounce.js` |
| `components/query_filter/browser/utils.cc`, `common/internal/schema_utils.cc` | Strips tracking parameters | `background/queryfilter.js` |
| `browser/net/global_privacy_control_network_delegate_helper.cc` | `Sec-GPC: 1` | `onBeforeSendHeaders` in `background/main.js` |
| `browser/net/brave_site_hacks_network_delegate_helper.cc` | Referrer capping | `onBeforeSendHeaders` in `background/main.js` |
| HTTPS upgrade navigation throttle | Upgrade + fallback / interstitial | `onMainFrame` + `onErrorOccurred` in `background/main.js`, `pages/https.html` |
| Domain block navigation throttle | "This site is blocked" | `onMainFrame` in `background/main.js`, `pages/blocked.html` |
| `components/cosmetic_filters/renderer/cosmetic_filters_js_handler.cc` | Drives cosmetic filtering in each frame: pre-init flags, hide-selector injection, `cf_worker` API, user stylesheets | `setupCosmeticFiltering()` in `content/content.js` |
| `components/cosmetic_filters/browser/cosmetic_filters_resources.cc` | Procedural-actions script | `content/content.js` |
| `components/cosmetic_filters/resources/data/content_cosmetic.ts`, `procedural_filters.ts` | Page-side observing script | **Vendored unchanged** in `vendor/brave-core/`, bundled into `content/cosmetic_bundle.js` |
| `components/cosmetic_filters/common/scriptlet_constants.cc` | Scriptlet globals | `scriptletGlobals()` in `content/content.js` |
| `third_party/blink/renderer/core/farbling/brave_session_cache.cc` | Canvas pixel perturbation, random strings, farbled integers | `pageProtections()` in `content/content.js` |
| `third_party/blink/renderer/platform/brave_audio_farbling_helper.cc` | Audio farbling | `pageProtections()` in `content/content.js` |
| Brave farbling service | Per-session, per-site token | `farblingToken()` in `background/main.js` |
| Shields panel, brave://settings/shields | UI | `popup/`, `options/` |

## Popup blocking (not in Brave)

`background/popups.js`. `content.js` reports each trusted `pointerdown`/`mousedown`/Enter with the link under it and whether the target is interactive. When `webNavigation.onCreatedNavigationTarget` reports a new tab, the blocker compares where the user meant to go with where the tab went, and keeps checking the tab's redirects for 10 seconds.

## Request flow

1. **Top-level navigation** (`main_frame`), in Brave's order:
   debounce → query filter → HTTPS upgrade → domain blocking.
2. **Subresource**: `Shields.should_start_request(url, type, initiator, method, aggressive)`
   - default engine first; its `$removeparam` results are ignored, like Brave
   - in Standard mode, first-party matches from the default engine are dropped (exceptions are kept)
   - the additional engine always runs, seeded with the default engine's results
   - blocked requests with a `$redirect` resource are served that neutered resource (Brave's `mock_data_url`); others are cancelled
3. **Headers**: GPC, cookie stripping (cross-site or all), referrer capping, reduced `Accept-Language`, `$csp`.

## Frame flow

For every frame the background builds a *frame config*: Shields state, farbling token and webcompat exceptions, and cosmetic resources from both engines merged as in `MergeResourcesInto`.

It reaches the frame two ways, and whichever arrives first wins:

- pushed at `webNavigation.onCommitted` with `tabs.executeScript(runAt: document_start)`
- pulled by `content.js` with `runtime.sendMessage`

`content.js` then:

1. injects farbling + GPC + scriptlets into the main world, in one inline script
2. sets `window.content_cosmetic` flags (`hide1pContent`, `generichide`, polling and throttling values from Brave's feature defaults)
3. runs the procedural-actions script, then Brave's `content_cosmetic.ts`
4. applies `hide_selectors` through Brave's first-party-aware queue (Standard) or directly (Aggressive)
5. applies `force_hide_selectors` (additional engine) as a **user-origin stylesheet** via `tabs.insertCSS({cssOrigin: 'user'})`, the extension equivalent of Brave's `InsertStyleSheet(kUser)`

## Farbling details

- **Token:** 128 bits = first 16 bytes of `HMAC-SHA256(session key, eTLD+1)`. A new session key is made on every browser start.
- **Canvas:** `HMAC-SHA256(token, pixels)` seeds an LFSR that flips 512 low bits. Same algorithm as `PerturbPixelsInternal`, with a synchronous SHA-256 checked against Node's `crypto` in the tests.
- **Audio:** `fudge = 0.999 + (token.high / 2^64) / 1000`. Applied to channel data and analyser outputs as in `BraveAudioFarblingHelper` (balanced mode).
- **WebGL:** `UNMASKED_VENDOR/RENDERER_WEBGL` → `GenerateRandomString`; `readPixels` → pixel perturbation.
- **Other:** `hardwareConcurrency` farbled into `[2, real]`, `navigator.languages` reduced, `enumerateDevices` shuffled, screen and window metrics clamped to the viewport.
- **Frames:** script-created same-origin iframes are farbled when first accessed through `contentWindow` / `contentDocument`.

## Data

`extension/data/` is a snapshot of Brave's component data, made with `tools/import-brave-data.mjs`:

| File | Brave component |
|---|---|
| `list_catalog.json` | Regional catalog (`gkboaolpopklhgplhaaiboijnklogmbc`) |
| `lists/<uuid>.txt`, `lists/index.json` | Ad-block list components (one per catalog entry) |
| `resources.json` | Ad-block resources (`mfddibmblmbccpadfndgakiopmmhebop`) |
| `debounce.json`, `clean-urls.json`, `https-upgrade-exceptions-list.txt`, `webcompat-exceptions.json`, … | Local data files (`afalakplffnnnlkncjhbmahjfjhmlkal`) |
| `query-filter.json` | Query filter (`cemdlagocoimleflkfkjoihojfainiho`) |

Compiled engines are cached in IndexedDB, keyed by the enabled lists and their versions. Startup restores them in about 25 ms instead of re-parsing every list.
