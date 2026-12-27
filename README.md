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

## Download

Click a button to download the latest version.

| Your browser | Brave edition<br>only what Brave Shields does | Plus edition<br>with extras |
|---|:---:|:---:|
| **Chrome, Edge, Opera, Vivaldi**<br>and most other Chromium browsers | [![Brave edition, ZIP file](https://img.shields.io/badge/Brave-ZIP-30343d?style=for-the-badge)](https://github.com/ksa402/brave-shields-full-engine/releases/latest/download/shields-brave-chromium-mv3.zip)<br>[![Brave edition, CRX file](https://img.shields.io/badge/Brave-CRX-30343d?style=for-the-badge)](https://github.com/ksa402/brave-shields-full-engine/releases/latest/download/shields-brave-chromium-mv3.crx) | [![Plus edition, on the Chrome Web Store](https://img.shields.io/badge/Plus-CHROME_WEB_STORE-fb542b?style=for-the-badge)](https://chromewebstore.google.com/detail/shields-plus/jojbjklliagbenlkokfjmdaodcjoocjj)<br>[![Plus edition, ZIP file](https://img.shields.io/badge/Plus-ZIP-fb542b?style=for-the-badge)](https://github.com/ksa402/brave-shields-full-engine/releases/latest/download/shields-plus-chromium-mv3.zip)<br>[![Plus edition, CRX file](https://img.shields.io/badge/Plus-CRX-fb542b?style=for-the-badge)](https://github.com/ksa402/brave-shields-full-engine/releases/latest/download/shields-plus-chromium-mv3.crx) |
| **[Helium](https://helium.computer/), [ungoogled-chromium](https://github.com/ungoogled-software/ungoogled-chromium), [Supermium](https://github.com/win32ss/supermium), [Thorium](https://github.com/Alex313031/thorium)**<br>Chromium browsers that still run Manifest V2 | [![Brave edition, ZIP file](https://img.shields.io/badge/Brave-ZIP-30343d?style=for-the-badge)](https://github.com/ksa402/brave-shields-full-engine/releases/latest/download/shields-brave-chromium-mv2.zip)<br>[![Brave edition, CRX file](https://img.shields.io/badge/Brave-CRX-30343d?style=for-the-badge)](https://github.com/ksa402/brave-shields-full-engine/releases/latest/download/shields-brave-chromium-mv2.crx) | [![Plus edition, ZIP file](https://img.shields.io/badge/Plus-ZIP-fb542b?style=for-the-badge)](https://github.com/ksa402/brave-shields-full-engine/releases/latest/download/shields-plus-chromium-mv2.zip)<br>[![Plus edition, CRX file](https://img.shields.io/badge/Plus-CRX-fb542b?style=for-the-badge)](https://github.com/ksa402/brave-shields-full-engine/releases/latest/download/shields-plus-chromium-mv2.crx) |
| **Firefox** 128 or newer<br>and browsers based on it | [![Brave edition, ZIP file](https://img.shields.io/badge/Brave-ZIP-30343d?style=for-the-badge)](https://github.com/ksa402/brave-shields-full-engine/releases/latest/download/shields-brave-firefox.zip)<br>[![Brave edition, XPI file](https://img.shields.io/badge/Brave-XPI-30343d?style=for-the-badge)](https://github.com/ksa402/brave-shields-full-engine/releases/download/v0.10.4/shields-brave-firefox.xpi) | [![Plus edition, on Firefox Add-ons](https://img.shields.io/badge/Plus-STORE-fb542b?style=for-the-badge)](https://addons.mozilla.org/firefox/addon/shields-plus/)<br>[![Plus edition, ZIP file](https://img.shields.io/badge/Plus-ZIP-fb542b?style=for-the-badge)](https://github.com/ksa402/brave-shields-full-engine/releases/latest/download/shields-plus-firefox.zip)<br>[![Plus edition, XPI file](https://img.shields.io/badge/Plus-XPI-fb542b?style=for-the-badge)](https://github.com/ksa402/brave-shields-full-engine/releases/download/v0.10.4/shields-plus-firefox.xpi) |

**Firefox:** the Plus edition is also on [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/shields-plus/), Mozilla's own store. Its version there can be older than the one behind the button: [which should I take?](#firefox-store-or-github)

Which one? In Chrome, the **Chrome Web Store** is the easiest: one click, and Chrome updates it by itself. Otherwise take the ZIP for Chrome, Edge, Opera and Vivaldi, the CRX if your Chromium browser accepts it, and the XPI for Firefox.

- **ZIP**: unzip it and load the folder. Works in every Chromium browser.
- **CRX**: for some Chromium browsers. **Don't just click it:** right-click the button, choose **Save link as**, then drag the saved file onto `chrome://extensions` with **Developer mode** on. A plain click makes the browser install it as if it came from a store, which ends in `CRX_REQUIRED_PROOF_MISSING`. Afterwards some browsers update it by themselves.
- **XPI**: installs directly in Firefox. It's signed by Mozilla. Firefox's ZIP is the same without the signature, for testing: Firefox only loads it until it's closed.

> [!NOTE]
> **The Plus edition is now on the [Chrome Web Store](https://chromewebstore.google.com/detail/shields-plus/jojbjklliagbenlkokfjmdaodcjoocjj).** Two things are left out there because of the store's rules: Twitch ad blocking, and new scriptlet rules from list updates, which come with each new version instead. New versions can arrive there later than here.
>
> For the full Plus edition or the Brave edition in Google Chrome, use the zip with **Load unpacked**. Chrome may refuse the `.crx` file, or turn the extension off after installing it.

The packages are tested automatically in Chrome, Edge, Helium and Firefox. The other browsers are built on the same Chromium but aren't tested one by one. The first package needs Chromium 128 or newer, the second 110.

Install one edition, not both. Not sure which? **Brave** stays as close to Shields in the Brave browser as an extension can ([what differs](#limitations)). **Plus** adds popunder blocking, Twitch ad blocking, rules per domain, a request log and [optional tools](#what-it-can-do).

## Install

Turn off any other content blocker first, then use the [download](#download) for your browser.

**Chrome, from the Chrome Web Store**

Open [Shields Plus](https://chromewebstore.google.com/detail/shields-plus/jojbjklliagbenlkokfjmdaodcjoocjj) and click **Add to Chrome**. To Chrome it's another extension than a copy from GitHub, so remove that one first. Its settings don't come along: you can export them and import them again.

**Chromium browsers, with the zip**

1. Unzip it to a folder you'll keep, for example in Documents.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and select the folder that contains `manifest.json`.

With a `.crx` file, in some Chromium browsers:

1. Right-click the CRX button above and choose **Save link as**. A plain click makes the browser try to install the file by itself, which fails with `CRX_REQUIRED_PROOF_MISSING`.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Drag the saved file onto the page.

The file is fine if you see that error, or `FAILED_TO_COPY_EXTENSION_FILE_TO_TEMP_DIRECTORY`: save it again this way. To the browser it's another extension than the unpacked one, so remove that one first. Its settings don't come along: in Plus you can export them and import them again.

**Firefox**

1. Open this page in Firefox and click the download button above.
2. Allow the installation when Firefox asks, and click **Add**.

The package is signed by Mozilla, so it stays installed.

#### Firefox: store or GitHub?

| | [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/shields-plus/) | Buttons above (GitHub) |
|---|---|---|
| Version | [![Version on Firefox Add-ons](https://img.shields.io/amo/v/shields-plus?label=store)](https://addons.mozilla.org/firefox/addon/shields-plus/) | [![Newest version](https://img.shields.io/github/v/release/ksa402/brave-shields-full-engine?label=newest)](https://github.com/ksa402/brave-shields-full-engine/releases/latest) once Mozilla has signed it |
| Editions | Plus | Brave and Plus |
| Updates | By Firefox, from the store | By Firefox, from this project |

New versions reach the store later. While the number there is lower, take the one from GitHub: it has the latest fixes. To Firefox both are the same add-on, so you can only have one of them.

## Updates

Copies from GitHub look for a new version there once a day and show it in the panel. Click it to go to the download. You can turn the check off in the settings. Copies from a store leave updates to the store.

- **From the Chrome Web Store:** Chrome updates it by itself, once the store has the new version. The store has [![version](https://img.shields.io/chrome-web-store/v/jojbjklliagbenlkokfjmdaodcjoocjj?label=store)](https://chromewebstore.google.com/detail/shields-plus/jojbjklliagbenlkokfjmdaodcjoocjj) now, GitHub [![version](https://img.shields.io/github/v/release/ksa402/brave-shields-full-engine?label=newest)](https://github.com/ksa402/brave-shields-full-engine/releases/latest).
- **Chromium browsers, with the zip:** download the new one, unzip it over the extension's folder, and press the reload button on the extension's card in `chrome://extensions`. Your settings are kept as long as the folder stays the same. If Chrome says it can't load a file or directory named `_metadata`, delete that folder inside the extension's folder and reload again: Chrome makes a new one.
- **Chromium browsers, with the `.crx` file:** some browsers update it by themselves from 0.10.4 on, when they next look for updates. The **Update** button on `chrome://extensions`, in developer mode, does it right away. An older version needs the new file once: save it and drag it onto that page, and your settings are kept. Others, such as ungoogled-chromium, don't look for updates, so there you do that for every version.
- **Firefox:** Firefox updates it by itself, once Mozilla has signed the new version. A copy from Firefox Add-ons gets its updates from there instead. If you loaded an older version from a zip, install the signed one once.

Filter lists don't wait for this. They update on their own every 24 hours. In the settings you can make that 1, 6 or 12 hours, or update them right away.

## What it can do

✅ on by default · ⚪ optional, off until you turn it on · — not in this edition

| | `brave` | `plus` |
|---|:---:|:---:|
| **Ads and trackers** | | |
| Block ads and trackers, with Brave's Standard and Aggressive modes | ✅ | ✅ |
| Hide the empty spaces ads leave behind, using Brave's own script | ✅ | ✅ |
| Block YouTube ads, with the rules in Brave's lists | ✅ | ✅ |
| Hide YouTube's "Experiencing interruptions?" message (English) | Aggressive mode only | ✅ |
| Hide sponsored videos on YouTube's home page | Aggressive mode only | ✅ |
| Remove ads (promoted posts) on X / Twitter, with the rules in Brave's lists | ✅ | ✅ |
| Hide cookie notices and "get our app" banners | ✅ | ✅ |
| Close popunders, the ad tabs that open when you click anywhere | — | ✅ |
| Block Twitch ads (not in the Chrome Web Store version) | — | ✅ |
| Block sites known for malware, with the URLhaus and uBlock rules in Brave's lists | ✅ | ✅ |
| AdGuard and Peter Lowe lists | — | ⚪ |
| A list of phishing sites | — | ⚪ |
| **Privacy** | | |
| Randomize or hide your fingerprint: canvas, WebGL, audio, processor, memory, screen, language, plugins, battery and more | ✅ | ✅ |
| Block cross-site cookies | ✅ | ✅ |
| Upgrade connections to HTTPS | ✅ | ✅ |
| Find trackers that hide behind another name (CNAME), in Firefox and Helium only | ✅ | ✅ |
| Strip tracking parameters from links (`fbclid`, `gclid`, …) and skip tracking redirects | ✅ | ✅ |
| Global Privacy Control, shorter referrers, no link-click pings, no Chrome ad APIs | ✅ | ✅ |
| Tell every site your language is English (US) | — | ⚪ |
| Block all scripts | ⚪ | ⚪ |
| Forget the sites you choose when you close them: cookies and saved data are deleted | ⚪ | ⚪ |
| Stop WebRTC from leaking your local IP address | — | ⚪ |
| Block third-party scripts, third-party frames or remote fonts | — | ⚪ |
| Block link preloading, notification prompts (Chromium) and CSP reports | — | ⚪ |
| **Google Search** | | |
| Hide AI answers | — | ⚪ |
| Hide "People also ask" | — | ⚪ |
| Hide the AI Mode tab | — | ⚪ |
| **Control** | | |
| Settings for each site, in a Shields-style panel | ✅ | ✅ |
| Block any element by clicking it, and copy clean links, from the right-click menu | ✅ | ✅ |
| Custom filters, filter lists by URL, and all of Brave's 60+ lists | ✅ | ✅ |
| Lists and rules updated every 24 hours, or every 1, 6 or 12 | ✅ | ✅ |
| Report a site that breaks or shows ads, right from the panel and without an account | ✅ | ✅ |
| Get told about new versions, with a link to the download | ✅ | ✅ |
| Rules per domain, for one site or for all: block, allow, or leave to the lists | — | ⚪ |
| Request log: what was blocked, by which rule of which list | — | ✅ |
| Remove an element until the next reload | — | ✅ |
| Back up, restore and reset settings | — | ✅ |

The interface speaks 30 languages and follows your browser. You can pick another one at the top of **Advanced settings**: العربية, Bahasa Indonesia, Čeština, Dansk, Deutsch, Ελληνικά, English, Español, فارسی, Français, עברית, हिन्दी, Italiano, 日本語, 한국어, Magyar, Nederlands, Norsk bokmål, Polski, Português (Brasil), Română, Русский, Suomi, Svenska, ไทย, Türkçe, Українська, Tiếng Việt, 简体中文 and 繁體中文. The names and descriptions of the filter lists stay in English. [Corrections are welcome.](CONTRIBUTING.md#translations)

**Where to find it:** click the extension's icon for the current site, and **Advanced settings** there for everything else.

### Notes on a few of these

- **Popunders.** Many sites hook every click and open an ad tab from a throwaway domain that no list knows. Plus compares where you meant to go with what opened, and closes the tab. Tabs you open from the browser's right-click menu are left alone, and so are windows it recognizes as sign-in or payment. If it closes one you wanted, open it from the blocked list in the panel. It also applies the `$popup` rules in Brave's lists (about 2,900 in the default ones), which `adblock-rust` ignores.
- **Google Search.** The options go by the page's structure, not its words, so they work in any language. They hide the AI answer on your side. Google may still generate it.
- **English for every site.** By default, sites already get only your first language. This option hides that one too: in requests, page scripts, dates and number formats. It isn't a complete disguise. Your time zone and IP address still show where you are, and some web workers still see your real language (see [Limitations](#limitations)). Sites that go by the browser's language switch to English.
- **Reports** are sent only when you press Send, by email through [Web3Forms](https://web3forms.com/). They hold the address without its query string (you can edit it), your details, the site's Shields settings, and your extension and browser versions. You can report on GitHub instead.
- **Cloudflare checks.** Pages and frames that verify you're human see your real browser, because randomized values can make them repeat forever. Cloudflare can read your fingerprint there, and the site itself still gets the changed values. In Chrome's MV3 package a full-page check can see changed values for a moment at its start: that happened in 4 of 15 simulated checks.
- **X / Twitter.** Promoted posts are taken out of the timeline itself, so they don't show up in the blocked counter.
- **Twitch** uses the [TwitchAdSolutions](https://github.com/ryanbr/TwitchAdSolutions) script.

<details>
<summary><b>See the settings page (Plus edition)</b></summary>
<br>
<img src="docs/images/settings-plus.png" width="640" alt="Settings page of the Plus edition">
</details>

## Privacy and permissions

The extension has no server, no analytics and no account. It doesn't send the sites you visit to anyone, unless you report one yourself.

**What it connects to:**

| What | When | What the other side sees |
|---|---|---|
| The sources of your filter lists, for example EasyList, uBlock Origin and GitHub | Every 24 hours, or as you set it | Your IP address, like any download |
| Brave's rule files on GitHub | Along with the lists | Your IP address |
| This project's releases on GitHub | Once a day, can be turned off | Your IP address |
| Your own DNS server, for the real names behind hosts on a page (Firefox and Helium) | While pages load | The same names your browser asks it for |
| Web3Forms, for site reports | Only when you press **Send** | [What the report holds](#notes-on-a-few-of-these) and your IP address |

**Why it asks for so much:**

| Permission | What for |
|---|---|
| Read and change data on all websites | Blocking requests, hiding ads and protecting your fingerprint have to happen on every page |
| `webRequest`, `webRequestBlocking`, `declarativeNetRequest`, `declarativeNetRequestFeedback` | Blocking and redirecting requests, and counting them |
| `webNavigation`, `tabs` | Knowing which site a tab shows, for per-site settings, the counter and popunders |
| `scripting` | Running the protections inside pages (MV3) |
| `browsingData` | Forgetting the sites you chose |
| `contentSettings` (Chromium), `privacy` | The browser's own cookie, script and privacy switches |
| `dns` (Firefox and Manifest V2 packages) | Finding trackers that hide behind another name |
| `storage`, `unlimitedStorage`, `alarms` | Keeping your settings and lists, and updating them |
| `contextMenus`, `clipboardWrite` | "Block element" and "Copy clean link" in the right-click menu |

Your settings stay on your device. Found a security problem? See [SECURITY.md](SECURITY.md).

## How it compares

### Packages

`chromium-mv3` is the download for Chrome, Edge and most Chromium browsers. `chromium-mv2` is for those that still run Manifest V2.

| | `chromium-mv2`, `firefox` | `chromium-mv3` |
|---|---|---|
| Who decides on a request | `adblock-rust`, live | Chrome, from converted rules |
| Rules applied | All that `adblock-rust` supports | Those Chrome's rule format can express. `redirect-rule` without a specific address, about 60 very long patterns and some rare options are skipped |
| New list rules between releases | All | Additions are applied. A rule **removed** upstream stays until the next release |
| Very large extra lists | Full | Cut at Chrome's limit of 30,000 added rules. The settings page tells you when that happens |
| Cosmetic filtering, scriptlets, farbling | Same | Same |

### With [gasanache/brave-shields-extension](https://github.com/gasanache/brave-shields-extension)

A different take on the same idea, compared at v1.0.10 ([`f2bbe74`](https://github.com/gasanache/brave-shields-extension/commit/f2bbe74622bcf898531187a4de8ff01c2467ba47)):

| | This project (Plus) | gasanache/brave-shields-extension |
|---|---|---|
| Packages | Chromium MV3, Chromium MV2, Firefox | Chromium MV3 |
| Engine checks requests live | ✅ MV2 and Firefox | ❌ |
| `adblock-rust` | 0.13.7 (Brave 1.101 has 0.13.3) | 0.12 |
| Lists | Brave's catalog, plus optional AdGuard, Peter Lowe and phishing lists | EasyList, EasyPrivacy, uBO, Peter Lowe |
| List updates | Every 24 hours | With each build |
| Farbling, debouncing, query filtering, HTTPS upgrades, GPC | ✅ | ❌ |
| Popunder blocking | ✅ | ❌ |
| English for every site | Optional | Optional, with a US time zone too |
| YouTube | Brave's and uBO's scriptlets | Its own dedicated scripts |
| Twitch | TwitchAdSolutions | TwitchAdSolutions-based |

### With [uBlock Origin](https://github.com/gorhill/uBlock)

uBlock Origin is the more mature blocker. Brave's lists, which this project uses, contain nearly all of its own filters, and most of the scriptlet rules here come from them. If blocking is all you want and your browser still runs uBlock Origin, use that. This project is for people who want Brave Shields' privacy features along with the blocking. Use one or the other, not both.

uBlock Origin often shows a higher number on the same page. Like Brave, this project's Standard mode mostly lets a site's requests to itself through, including its own statistics, and uBlock Origin blocks those too. Aggressive mode blocks them here as well.

| | This project (Plus) | uBlock Origin |
|---|---|---|
| Randomized fingerprint (farbling) | ✅ | ❌ Not a goal of the project |
| Cross-site cookie blocking, HTTPS upgrades, Global Privacy Control, Chrome's ad APIs off | ✅ Built in | Left to the browser |
| Forget a site when you close it: cookies and saved data | ✅ For the sites you choose | ❌ |
| Popunders | ✅ Judged by what you clicked, so sign-in and payment windows still open | By filters, or a switch that blocks every popup on a site |
| Twitch video ads | ✅ Built in | By adding the TwitchAdSolutions script yourself |
| Google Search: AI answers, "People also ask", AI Mode tab | ✅ A switch for each, in any language | An optional list for AI features |
| Regular Chrome | ✅ MV3 package, lists updated daily | ❌ Removed from the Chrome Web Store in August 2026. [uBO Lite](https://github.com/uBlockOrigin/uBOL-home) replaces it there: very light, with built-in lists that update with the extension |
| Live request log, for finding which rule did what | ✅ Requests, popups and page filtering, with the rule and its list. It doesn't list hidden elements | ✅ More complete: hidden elements and scriptlets too |
| Dynamic filtering, per site and per domain | ✅ The same rules and ranking, in Chrome too, in a simpler table. You can paste your "My rules" | ✅ Full matrix |
| Trackers hidden behind a site's own address (CNAME) | ✅ In Firefox. In Helium from the second request on: the first one gets out | ✅ In Firefox, and in the copy built into Helium |
| Filtering HTML before it loads | ✅ In Firefox, for scripts, styles and `meta`, `link` and `source` tags | ✅ In Firefox, for any element |
| Track record | New, one maintainer | Over ten years, a large community, quick filter fixes |

<details>
<summary><b>A small side-by-side test</b></summary>

Helium 159 (headless) with its built-in uBlock Origin 1.77.4, against v0.6.0 of the MV2 package. Default settings, 19 December 2026, one location. Six sites that loaded fully (CNN, The Guardian, Speedtest, weather.com, The Independent, IGN), three visits each, no cache. Each number is the sum of the sites' medians.

| | No blocker | uBlock Origin | Plus | Brave |
|---|---:|---:|---:|---:|
| Requests that got through | 1370 | 434 | 448 | 452 |
| Other domains contacted | 390 | 34 | 33 | 33 |
| Page CPU time | 21.4 s | **9.3 s** | 11.9 s | 10.7 s |
| Visible ad boxes found | 19 | 0 | 0 | 0 |

Blocking came out about the same, and uBlock Origin was lighter on the page. Six sites are a spot check, not a benchmark. Memory wasn't compared, and neither was the MV3 package.

</details>

## What happens when Brave ships an update

| What | Examples | Here |
|---|---|---|
| **Filter lists** | New ad and tracker rules | ✅ Automatic, every 24 hours unless you change it, from the sources in Brave's catalog |
| **Rule files** | Debounce, query filter, clean URLs, webcompat and HTTPS exceptions, list catalog | ✅ Automatic, along with the lists, from Brave's GitHub repositories |
| **Scriptlets** | `resources.json` | ✅ Brave's own ones automatic in the MV2 package. In MV3 and Firefox they ship with each release, because Chrome and Mozilla don't allow downloading code |
| **Engine and Shields logic** | A new `adblock-rust`, a new Shields feature | 🔧 Needs a new release of this project |

## Limitations

- **The `brave` edition is as close as an extension can get, not identical.** An extension can't reach fonts, the CSS `device-width` query or the browser's connection limits, so those keep their real values. Trackers hiding behind another name (CNAME) are found in Firefox. Helium answers the question too late for the first request, so there they're blocked from the second one on. Chrome doesn't let an extension ask at all. Also not ported: the localhost-access permission and Shred. Farbled numbers come from a different random generator than Brave's, so they behave the same but aren't the same values.
- **Some workers keep the real values.** Pages can run code in workers, which have a fingerprint of their own, and most of them are protected like the page. What's left: service workers, workers of pages whose security policy requires Trusted Types, and in Chromium also shared workers loaded from a file and workers loaded from a file on pages whose security policy doesn't allow ours.
- **Cross-site cookies are blocked.** Brave gives them a temporary jar instead, which an extension can't do in Chromium. If something embedded from another site needs them, set **Block cookies** to **Disabled** for the page in the panel.
- **Language.** Sites only get your first language, not your whole list. In MV3 that leaves out requests made by a page's scripts, because Chrome's rules can't tell whether the page chose the language itself.
- **Stand-ins.** Some lists answer a blocked request with a harmless file. For requests made by scripts (`fetch`, XHR), strict sites and Firefox can refuse it, and the page sees a failed request instead.
- **Timing.** Brave injects its protections from inside the browser. An extension sends them when a page starts loading, so a very early page script can occasionally run first. Fingerprint protection doesn't wait for that: it's there from the start. In MV3 that's more likely right after the browser wakes the extension.
- **Firefox** has no per-site cookie exceptions for extensions. Cross-site cookies are kept in a separate jar per site instead of being blocked, and "Disabled" for one site has no effect.
- **Rules per domain, in Chrome's MV3 package.** Chrome's rules go by the frame a request comes from, not by the tab: a rule for one site doesn't reach into frames of other sites on its pages. Up to 600 of Chrome's rules are used for this. Anything beyond that is left out.
- **The request log in Chrome's MV3 package** shows what was blocked, but Chrome doesn't tell which rule did it, or whether another extension did. The log finds the rule by asking the engine the same question, which can differ in rare cases.
- **Popups are closed, not prevented**, so an ad tab can flash briefly.
- **The Google Search options depend on Google's page structure.** If Google changes it, they stop working until they're updated here.
- **Twitch ad breaks aren't seamless.** The script switches to another stream for the break, so playback can freeze for some seconds and drop in quality. Twitch also changes its ads often, so expect it to fail at times.
- **Opera** keeps extensions away from search results. For the Google Search options, open the extension's details and turn on **Allow access to search page results**.
- **The Chrome Web Store version** has no Twitch ad blocking, and new scriptlet rules only come with a new version, because of the store's rules.
- **A copy from the zip**, in Chromium browsers, needs your click for a new version.

## Building

You need [Rust](https://rustup.rs/) with the `wasm32-unknown-unknown` target, `wasm-bindgen-cli` 0.2.130 and Node.js 22+.

```sh
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.130 --locked
npm ci
npm run build     # all packages, in dist/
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
- **[uBlock Origin](https://github.com/gorhill/uBlock)** and **[uAssets](https://github.com/uBlockOrigin/uAssets)**: most scriptlets and stand-in resources, many filters, and the ideas behind `$popup` handling, the third-party switches, the rules per domain, the request log and filtering a page's source. The code for those is our own.
- **[EasyList](https://easylist.to/)**, **Fanboy**, **[AdGuard](https://github.com/AdguardTeam/AdguardFilters)**, **[malware-filter](https://gitlab.com/malware-filter)**, **[Peter Lowe](https://pgl.yoyo.org/adservers/)** and every regional list maintainer.
- **[TwitchAdSolutions](https://github.com/ryanbr/TwitchAdSolutions)**, originally by [pixeltris](https://github.com/pixeltris/TwitchAdSolutions): the Twitch script.
- **[gasanache/brave-shields-extension](https://github.com/gasanache/brave-shields-extension)**: an earlier MV3 take on the idea.

Licenses for everything included are in [NOTICE.md](NOTICE.md).

## License

The source code of this project is under [MPL-2.0](LICENSE), like `brave-core` and `adblock-rust`. Bundled lists and resources keep their own licenses. Some of them, like uBlock Origin's scriptlets, are GPLv3, so the finished packages as a whole are distributed under the terms of the [GPLv3](https://www.gnu.org/licenses/gpl-3.0.html).
