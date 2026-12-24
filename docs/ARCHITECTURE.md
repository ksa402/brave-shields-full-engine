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
| The same file: CNAME uncloaking | Checks a request again under the name DNS gives | `background/cname.js`, in Firefox and Helium. Firefox waits a second at most, and is never asked when a proxy is used. Helium itself refuses to ask then (`ERR_DNS_DIRECT_ONLY`). Helium only lets its built-in uBlock Origin wait, so a name counts there once it's known |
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
| `third_party/blink/renderer/core/farbling/brave_session_cache.cc` | Canvas pixel perturbation, random strings, farbled integers | `pageProtections()` in `shared/farbling.js` |
| `third_party/blink/renderer/platform/brave_audio_farbling_helper.cc` | Audio farbling | `pageProtections()` in `shared/farbling.js` |
| Brave farbling service | Per-session, per-site token | `background/tokens.js` |
| Cookie and JavaScript content settings | Cookie and script blocking | `background/controls.js` |
| URL sanitizer ("Copy clean link") | Drops the parameters in `clean-urls.json` | `cleanUrl()` in `background/menus.js` |
| `components/cosmetic_filters/resources/data/element_picker.ts` | "Block element" | `content/picker.js` (written from scratch) |
| Shields panel, brave://settings/shields | UI | `popup/`, `options/` |

## Editions and packages

`npm run build` writes six folders to `dist/`, named `<edition>-<package>`.

**Editions.** The source is the `plus` edition. `brave` is the same code with `shared/edition.js` set to `PLUS = false`, which:

- removes the keys of Plus features from the settings, so nothing can switch them on
- leaves out the extra lists and the Twitch script
- removes the controls marked `data-plus` from the interface

**Packages.**

| Package | Background | Network layer | Page scripts |
|---|---|---|---|
| `chromium-mv2` | `background/main.js` | `webRequest` + WASM engine | inline script, with a one-time nonce added to strict CSPs (`background/csp.js`) |
| `firefox` | the same, behind `firefox/compat.js` | the same | the same |
| `chromium-mv3` | `mv3/background/sw.js` | `declarativeNetRequest` (`mv3/background/dnr.js`) | `chrome.scripting` in the page's world, which page CSPs don't affect |

`firefox/compat.js` provides `chrome.*` on top of Firefox's `browser.*`, and translates `webRequest` details to Chromium's. Firefox has no `contentSettings` API, so scripts are blocked through the page's CSP and cookies through `privacy.websites.cookieConfig` plus headers.

## MV3 network rules

`background/abp-to-dnr.js` converts filter lists to DNR rules, at build time for the packaged lists and in the browser for everything else.

- Lists that Brave puts in its default engine become two rulesets: third-party (Standard) and first-party (Aggressive only). When only some sites are Aggressive, an allow rule turns the first-party one off everywhere else.
- `redirect-rule` means "if something else blocks this, serve that instead", which DNR can't express. It's only converted for a specific address. Otherwise `*$script,redirect-rule=noopjs,domain=x.com` would replace every script on x.com.
- `$badfilter` is resolved during conversion.
- A rule that removes a parameter only matches addresses that contain it. Chrome counts a redirect that changes nothing as applied, and it would hide other rules.
- When a packaged list is updated, the added lines become dynamic rules. Removed lines stay active until the next release.
- Priorities are listed at the top of `dnr.js`.

Scriptlets are packaged as functions (`background/scriptlets.js`, generated). `scriptlet-calls.js` reads which ones to run, with which arguments, from what the engine generates for the page.

## Popup blocking (Plus)

`background/popups.js`. `content.js` reports each real `pointerdown`/`mousedown`/Enter with the link under it and whether the target is interactive. When `webNavigation.onCreatedNavigationTarget` reports a new tab, the blocker compares where the user meant to go with where the tab went, and keeps checking the tab's redirects for 10 seconds.

## Twitch (Plus)

`vendor/twitch-ad-solutions/vaft-ublock-origin.js` (MIT), unchanged, only on `twitch.tv`. MV3 registers it as a page-world content script; the others inject it with the other page scripts. Display ads around the player are hidden with CSS (`shared/twitch.js`).

## Rules per domain, request log, page source (Plus)

- **Rules per domain:** `shared/hostrules.js` reads and ranks them as uBlock Origin does. In MV2 `checkRequest()` asks it before the engine. In MV3 `hostConditions()` in `mv3/background/dnr.js` turns them into rules that never overlap, because "leave to the lists" can't cancel another rule in Chrome. A unit test compares both on random rules.
- **Request log:** `background/log.js` only passes entries to an open `log/log.html`, and keeps none. That page finds the rule's text with a debug engine of its own, whose memory is free again when it closes.
- **Page source:** `background/htmlfilter.js`. The page is parsed only to find what a rule means. Then those bytes are cut out and the rest is passed on unchanged, never written anew. `findElements()` goes through the source as the browser does, so text in quotes, comments or text fields is never taken for an element. The rest is then parsed once more: if it isn't the same page without those elements, nothing is cut. A page's own `<meta>` for CSP and referrers always stays. A page with so many tags that Firefox would be slow to parse it is left as it is.

## Updates

`background/updates.js` asks GitHub for the latest release once a day. If its API refuses (60 questions an hour per network), the address of the releases page gives the version instead. The panel links to the release on GitHub, and the settings page to the right file. The user installs it. Until 0.9.3 `shared/updater.js` could also do that through the File System Access API, but Microsoft Defender removed files while the browser was writing them.

The release workflow must keep the file names `shields-<edition>-<package>.zip`.

Firefox updates signed packages by itself, from `firefox/updates-<edition>.json` (`update_url` in the manifest). After Mozilla has signed a version, `tools/firefox-signed.mjs` adds the `.xpi` files to the release and updates those files and the README.

Chromium browsers that accept `.crx` files update those by themselves too. After a release, `tools/crx.mjs` makes the files from its zips, adds `update_url` to their manifest (the zips have none) and writes `chromium/updates-mv2.xml` and `chromium/updates-mv3.xml`. There are two because both packages of an edition share one key, and so one id.

`dist/plus-firefox-store` is the package for addons.mozilla.org. The store updates it, so it has no `update_url` and none of the code that looks for releases on GitHub. Its version has a fourth number (`0.8.9.1`), because Mozilla counts it as the same add-on as the signed GitHub package and takes each number once. It isn't part of GitHub releases.

## Forget me

`background/forget.js`, for both background scripts. Choices are kept per registrable domain. The hosts visited on such a site are stored until they're cleared, so it also works after the browser or the MV3 worker was closed. Closing the last tab clears at once. Moving on to another site clears after 30 seconds, and waits up to 30 minutes while the tab is on a sign-in page.

## Cloudflare checks

`shared/challenge.js`. Farbling from an extension can't reach every worker, so a check sees a browser that contradicts itself and starts over. Nothing is changed or injected in frames from `challenges.cloudflare.com`, nor in a top-level page that is a real check: status 403, 429 or 503, `server: cloudflare` and `cf-mitigated: challenge`, answered from one of Cloudflare's own addresses. A reserved address, as some VPNs and local proxies give every site, counts too. The blank frames inside a check are left alone from their first moment.

## Stand-ins (`$redirect`)

The engine returns them as `data:` addresses, which strict sites and Firefox refuse. `background/standins.js` (MV2, Firefox) swaps them for the same files in the package's `redirects/` folder, which only open with a secret that changes on every start. MV3 uses `extensionPath` with `use_dynamic_url`. `fetch` and XHR show a page where the answer came from, and an unpacked extension's address differs on every computer, so those always get `data:`.

## Filter lists aren't trusted

Except for the ones in Brave's catalog. What limits the others:

- `css-validation` in the engine and `shared/safe-css.js`: selectors and styles can't load anything or break out of their rule
- `markTrusted()` in `background/engine.js`: `trusted-*` scriptlets need the permission Brave gives its own lists
- `shared/safe-csp.js`: `$csp` can't make a page report its address
- `withoutSlowRules()` in `background/popups.js`: no regular expressions that could take forever
- `downloadList()` in `background/lists.js`: encrypted sources only, at most 50 includes, all from the list's own site

## Messages

Content scripts run inside web pages, so the background only accepts five message types from them (`FROM_PAGES` in `background/messages.js`). Everything that changes settings must come from the extension's own pages.

## Request flow (MV2, Firefox)

1. **Top-level navigation** (`main_frame`), in Brave's order:
   debounce → query filter → HTTPS upgrade → domain blocking.
2. **Subresource**: `Shields.should_start_request(url, type, initiator, method, aggressive)`
   - default engine first; its `$removeparam` results are ignored, like Brave
   - in Standard mode, first-party matches from the default engine are dropped (exceptions are kept)
   - the additional engine always runs, seeded with the default engine's results
   - blocked requests with a `$redirect` resource are served that neutered resource (Brave's `mock_data_url`); others are cancelled
3. **Headers**: GPC, referrer capping, reduced `Accept-Language` (never one a page set itself, `shared/language.js`), `$csp`.
4. **Cookies** are left to the browser's own cookie rules (`background/controls.js`), so partitioned cookies keep working.

## Frame flow

For every frame the background builds a *frame config*: Shields state, farbling token and webcompat exceptions, and cosmetic resources from both engines merged as in `MergeResourcesInto`.

It reaches the frame two ways, and whichever arrives first wins:

- pushed at `webNavigation.onCommitted` with `tabs.executeScript(runAt: document_start)`
- pulled by `content.js` with `runtime.sendMessage`

Neither can beat a page's first script, so fingerprint protection doesn't wait for it: `shared/early.js` starts it in every document with values made up for that document. When the config arrives, `settle()` in `shared/farbling.js` switches to the site's own values, or takes everything back where protection is off.

`content.js` then:

1. passes the site's settings to the protection that is already running, and injects the scriptlets
2. sets `window.content_cosmetic` flags (`hide1pContent`, `generichide`, polling and throttling values from Brave's feature defaults)
3. runs the procedural-actions script, then Brave's `content_cosmetic.ts`
4. applies `hide_selectors` through Brave's first-party-aware queue (Standard) or directly (Aggressive)
5. applies `force_hide_selectors` (additional engine) as a **user-origin stylesheet** via `tabs.insertCSS({cssOrigin: 'user'})`, the extension equivalent of Brave's `InsertStyleSheet(kUser)`

## Farbling details

- **Token:** 128 bits = first 16 bytes of `HMAC-SHA256(session key, eTLD+1)`. A new session key is made on every browser start, and private windows and Firefox containers have their own. "Forget me" gives a site a new token.
- **Canvas:** `HMAC-SHA256(token, pixels)` seeds an LFSR that flips 512 low bits. Same algorithm as `PerturbPixelsInternal`, with a synchronous SHA-256 checked against Node's `crypto` in the tests.
- **Audio:** `fudge = 0.999 + (token.high / 2^64) / 1000`. Applied to channel data and analyser outputs as in `BraveAudioFarblingHelper` (balanced mode).
- **WebGL:** `UNMASKED_VENDOR/RENDERER_WEBGL` → "Brave", one made-up extension, WebGL 2 limits lowered by one or not. `readPixels` is left alone, as in Brave.
- **Screen:** `outerWidth/Height` near the tab's size, `screenX/Y` near 0, `screen` the smallest common size the window fits on, and pointer events to match.
- **Other:** `hardwareConcurrency` farbled into `[4, real]`, `deviceMemory` into `[4, real]`, `navigator.languages` reduced, `enumerateDevices` shuffled after the first, one plugin renamed and two added, one voice added, WebGPU names emptied, `navigator.keyboard` null, `navigator.connection` removed, battery always full.
- **Workers:** no content script runs in them, so `watchWorkers()` in `shared/farbling.js` puts the same function in front of a page's worker. Code from `blob:` and `data:` is put together with it. A worker from a file is started by a `blob:` of ours that loads the file, and `relocate()` gives it its address back. That only happens where the page's CSP lets it work (`letsBlobWorkersLoad()`). In Firefox the background adds the function to the file itself (`background/workers.js`). Workers that start before the settings are here get them later in a message under a secret name. `data:` and shared workers get a token derived from the site's, because they can show their own source or live longer.
- **Workers not covered:** service workers, pages that require Trusted Types, and in Chromium shared workers from a file and files on pages with a strict CSP.
- **Not reachable from an extension:** fonts, CSS `device-width`, the WebSocket and EventSource limits.
- **Not copied:** Brave multiplies an `AudioBuffer`'s samples again on every `getChannelData()`. Here it happens once.
- **Frames:** every frame and window of the same site is farbled before the page can read from it, however it's reached, including blank, `blob:`, `data:` and SVG documents.

## Data

`extension/data/` is a snapshot of Brave's component data, made with `tools/import-brave-data.mjs`:

| File | Brave component |
|---|---|
| `list_catalog.json` | Regional catalog (`gkboaolpopklhgplhaaiboijnklogmbc`) |
| `lists/<uuid>.txt`, `lists/index.json` | Ad-block list components (one per catalog entry) |
| `resources.json` | Ad-block resources (`mfddibmblmbccpadfndgakiopmmhebop`) |
| `debounce.json`, `clean-urls.json`, `https-upgrade-exceptions-list.txt`, `webcompat-exceptions.json`, … | Local data files (`afalakplffnnnlkncjhbmahjfjhmlkal`) |
| `query-filter.json` | Query filter (`cemdlagocoimleflkfkjoihojfainiho`) |

Every 24 hours (or 1, 6 or 12, as set) the rule files are refreshed from [adblock-lists](https://github.com/brave/adblock-lists) and [adblock-resources](https://github.com/brave/adblock-resources), and each enabled list from its sources. A download is rejected if it doesn't look like what it should be, or if a list suddenly loses most of its rules. `resources.json` there only holds Brave's own scriptlets, so it's laid over the packaged file, and only in the Chromium MV2 package. Chrome and Mozilla only allow code from inside the package.

The two compiled engines are cached separately in IndexedDB, keyed by their lists and versions. Editing a custom filter only recompiles the small one.
