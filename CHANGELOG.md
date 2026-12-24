# Changelog

All notable changes to this project are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.10.4] - 2026-12-24

### Added
- A package for the Chrome Web Store. It leaves out Twitch ad blocking, whose script runs changed code from Twitch in a way the store doesn't allow, and it takes no scriptlet rules from downloaded lists. The GitHub packages keep both.
- A [privacy policy](PRIVACY.md).
- Installed from a `.crx` file, browsers like Helium update the extension by themselves from this version on, as Firefox does ([#2](https://github.com/ksa402/brave-shields-full-engine/issues/2)). A copy of 0.10.3 needs this version's file once.

### Fixed
- Chrome (MV3), installed from a `.crx` file: the panel counts what was blocked, and lists it. It stayed at 0.
- Installed from a `.crx` file, the link to a new version leads to that file, not to the zip.

## [0.10.3] - 2026-12-24

### Security
- Firefox and Helium: the real names of trackers' servers that were learnt in a private window, or a Firefox container, are kept apart and forgotten with it. A site could have told from the time a request takes.
- The check for style sheets that load something also sees an escape that ends in a Windows line break.

### Fixed
- Firefox: about one in ten worker files over 2 MB didn't start, since 0.10.2.
- Firefox: a worker file whose tab closes while it loads no longer causes an error.

## [0.10.2] - 2026-12-23

### Security
- Shields Plus for Firefox: on a site that one of the `##^` rules is about, text from visitors that only looked like a script could be cut out of the page too. The rest could then be read differently, which could let such text run as a script. Only the element itself is cut now, and the page is left as it is unless the rest stays the same.
- Firefox: a very large worker file could fill the extension's memory.
- A list can't take a page's own security policy or referrer policy out of it, and many slow patterns together no longer hold up a page.
- The checks for style sheets that load something, and for rules from the element picker, are stricter.

### Fixed
- Firefox: some workers didn't start with fingerprint protection on, because a comment or text in their file contained the word "import".

## [0.10.1] - 2026-12-23

### Security
- Shields Plus for Firefox: a page that one of the `##^` rules is about could be written so that searching it took hours, and the extension stood still meanwhile. The search is now quick for any page, and a page that Firefox itself would be slow to read is left as it is.

## [0.10.0] - 2026-12-23

### Added
- Shields Plus: rules per domain. The panel lists the domains a page contacted, and a click blocks one, allows it, or leaves it to the lists, on this site or on all. There are also rules for kinds of requests, such as scripts from other sites. The syntax is that of uBlock Origin's "My rules", which you can paste in the settings.
- Shields Plus: a request log that shows what was blocked, replaced or allowed, and which rule of which list did it. Nothing is recorded while it's closed.
- Shields Plus for Firefox: trackers hiding behind a name of the site itself (CNAME) are found in Standard mode too. Before, that took Aggressive mode, as in Brave.
- Helium: trackers hiding behind another name are found, from the second request on. Helium doesn't let extensions hold a request until DNS has answered, so the first one gets out.
- Shields Plus for Firefox: rules that take a script out of a page before it runs (`##^`). The bundled lists have about 150 of them. `##^responseheader()` works in the MV2 package too.

## [0.9.6] - 2026-12-23

### Added
- Shields Plus: sponsored videos and links between the videos on YouTube's home page are hidden in Standard mode too. Before, that took Aggressive mode, as in Brave.

### Changed
- "Advanced controls" in the panel is closed until you open it.

### Fixed
- The panel showed a scrollbar at the side and another at the bottom, which cut off its right edge, when it was taller than the browser allows. It scrolls without them now. Most visible in Firefox.

## [0.9.5] - 2026-12-22

### Added
- Fingerprint protection in web workers, which pages could use to read the real values. A few kinds stay out of reach: see [Limitations](README.md#limitations).
- Shields Plus: YouTube's "Experiencing interruptions?" message is hidden, in English only. Videos can still start late when YouTube had an ad for you.

### Fixed
- Microsoft Defender mistook a harmless file in the Helium and Firefox packages (the stand-in for Google's ad script) for malware and removed it.

## [0.9.4] - 2026-12-22

### Fixed
- Chromium: a full-page Cloudflare check opened in a new tab sometimes wasn't recognized. It saw made-up values then, which can make it repeat.

### Removed
- The optional one-click update in Chromium browsers. Microsoft Defender removed files while the browser was writing them, which left the extension half updated. The settings page still tells you about new versions, with the download from GitHub and how to install it. Get this version by hand, not with **Update now**: unzip it over the extension's folder and reload the extension. Your settings stay.

## [0.9.3] - 2026-12-22

### Fixed
- Chromium: a one-click update that was interrupted, for example by changing the language meanwhile, left half of the old version and half of the new one. Now the new files take over together, and the old ones return if anything fails. The version you have now does the updating, so leave the settings page open until this one is installed. If an update broke your copy, unzip this version over its folder and reload the extension.
- Running the extension straight from the source folder stopped half way through its start. The downloads weren't affected.

### Removed
- The change in 0.9.2 for Chrome's `_metadata` error, because Microsoft Defender mistook it for malware. If the error appears after an update, restart Chrome. ([#1](https://github.com/ksa402/brave-shields-full-engine/issues/1))

## [0.9.2] - 2026-12-22 [YANKED]

Withdrawn: Microsoft Defender mistakes one of its files for malware and removes it, and the extension doesn't start without it.

### Fixed
- Chrome: updating from the settings page could end with "Cannot load extension with file or directory name _metadata" until Chrome was restarted. It happened when another program, such as Finder on a Mac, had left a file in the folder where Chrome keeps its compiled rules. The version you have now does the updating, so the message can appear one last time. ([#1](https://github.com/ksa402/brave-shields-full-engine/issues/1))

## [0.9.1] - 2026-12-22

A security scan of the whole code. Update recommended.

### Security
- Fingerprint protection also covers frames and windows a page reaches in unusual ways, `blob:` and `data:` frames and SVG documents, and pages can no longer get around it by replacing the browser's own functions.
- Fingerprint protection starts before a page's first script. A fast page could read the real values until the site's settings arrived.
- Only Cloudflare's servers can make the extension stand back for a check, and only while the check is on screen. A site that itself uses Cloudflare might still imitate one on its own pages.
- A tab always counts as the page it shows, never as one that was asked for and didn't arrive.
- Private windows and Firefox containers get their own made-up values, and "forget me" gives a site new ones. It also clears data on other ports and on any number of subdomains.
- An HTTP exception is for exactly one address and port. Strict mode only accepts exceptions you made yourself.
- Filter lists can't load anything through CSS comments, use template scriptlets, or slow the browser down with a costly pattern. Downloads of lists stop at 30 MB and never pass through HTTP.
- The updater keeps what it found where web pages' processes can't reach it.

### Fixed
- Chrome: exceptions that only cancel a stand-in no longer let the blocked tracker load.

## [0.9.0] - 2026-12-22

Every protection was compared again with Brave's current source (`brave-core` @ `db4bd94`). Both editions, every package unless noted.

### Added
- Fingerprint protection for what Brave also covers: device memory, plugins, speech voices, WebGPU and USB device names, keyboard layout, WebGL extensions and limits, and where the pointer is on the screen. The network type is gone and every battery is full, as in Brave.
- Firefox: trackers hiding behind another name (CNAME) are found, as in Brave. In Standard mode that's for requests to other sites, in Aggressive for all. Chromium doesn't let extensions ask DNS.
- YouTube's own ad requests are always blocked, even in Standard mode.
- Tracking parameters are also removed from what a page loads from other sites, not only from links.

### Changed
- Sites see a common screen size (such as 1920 × 1080) instead of the size of the window, the processor count starts at 4, and the graphics card is called "Brave", all as in Brave today.

### Fixed
- WebGL pixels were changed slightly when a page read them, which could break picking objects in maps and 3D sites. Brave leaves them alone.
- Three of the exceptions Brave makes for sites that would break had no effect: the processor count on web.whatsapp.com, the referrer on fedex.com, and WebGL 2 on ospfranco.com.

## [0.8.16] - 2026-12-22

### Fixed
- "Check now" failed with "GitHub: HTTP 403" once a network had asked GitHub 60 times in an hour, which is easily reached on a shared one. It now finds the new version another way.
- README: the engine is newer than the one in Brave, not the same version.

## [0.8.15] - 2026-12-22

### Changed
- Plus: "Ask sites for their English (US) version" is now "Tell every site my language is English (US)" and hides your real language in more places: date and number formats, frames a page creates, and requests made by its scripts. It's still off by default, and a page that names a language still gets it.

## [0.8.14] - 2026-12-22

### Fixed
- Sign-ins and other requests failed on sites that choose the language of their requests themselves, such as the verification code on mudad.com.sa. The extension replaced that language with the browser's. Like in Brave, it's now left alone, in every package and both editions.
- The four sites whose language header Brave never changes, such as login.live.com, are left alone here too.

## [0.8.13] - 2026-12-22

### Changed
- Chromium: a new version now leads straight to its download on GitHub. Letting the extension replace its own files is optional: choose its folder once with "Set up one-click updates".
- Twitch: no more small "Blocking ads" text in the corner of the player. The message only shows while the screen is blank.
- The Firefox buttons on a new release lead to the newest signed package instead of one Firefox refuses.

### Fixed
- Twitch: the ad message is placed correctly in the mobile player.

## [0.8.12] - 2026-12-20

### Fixed
- Twitch: the blank-screen ad message now appears on mobile (`m.twitch.tv`, which uses `[data-a-target="video-player"]` instead of `.video-player`), attaches when the player mounts after the first ad poll, fits small mobile players cleanly, and shows whenever all backups are ad-laden on a black screen.

## [0.8.11] - 2026-12-20

### Changed
- Twitch: the stream can't be paused while the ad message covers a blank screen. A pause you couldn't see would leave the screen black after the ad.

### Fixed
- Twitch: the ad message no longer covers a stream that is still playing.

## [0.8.10] - 2026-12-20

### Added
- Plus: when Twitch stitches an ad into every stream and the player goes blank, an in-player message explains why and counts down until the stream resumes (in all 30 languages).

### Security
- MV2 and Firefox warning pages can no longer be opened in a nested sandboxed iframe.

### Fixed
- Chromium: "Forget me" no longer requests clearing the removed `webSQL` data type, eliminating the error in the extensions page.
- Importing a backup refreshes the right-click menu into the imported language immediately.
- Failing to load a language file falls back to English instead of failing to open.

### Changed
- Releases run the Chrome and Firefox end-to-end tests before publishing.

## [0.8.9] - 2026-12-19

### Fixed
- Chrome: "Block element" from the right-click menu could open in the browser's language instead of the one you picked.

### Added
- A package for the Firefox add-ons store. It's updated by the store, not from GitHub.

## [0.8.8] - 2026-12-19

### Fixed
- Long words and menus no longer overflow the panel with wide fonts, such as in Norwegian.

## [0.8.7] - 2026-12-19

### Added
- The panel, settings, right-click menu and element picker in 28 more languages, 30 in all. They follow your browser, or pick one at the top of Advanced settings.

## [0.8.6] - 2026-12-19

### Fixed
- Chrome: a few filter rules with complicated options were read as one long pattern that never matched.
- Chrome: patterns over its size limit are left out, so the extensions page no longer shows a warning about skipped rules. Chrome never used them.
- MV2 and Firefox: the packages only hold the stand-in files that lists use, 70 or so instead of 255.

## [0.8.5] - 2026-12-19

### Security
- Chrome: a site could learn the extension's address on your computer from a blocked `fetch`, and use it to recognize you. Those requests now get an answer that doesn't show it.
- A site that knew the extension's address could check for its files. Chromium browsers no longer answer.
- The mark the fingerprint protection left on pages is gone.
- One more privileged scriptlet, `trusted_types`, is closed to filter lists you add yourself.
- Slow patterns with a fixed count, like `(a|a){30}`, are refused in lists and filters you add yourself.
- A filter list that redirects to an unencrypted address is refused.
- The button on the warning pages always waits its full second.

### Fixed
- MV2 and Firefox: the harmless files that lists put in place of blocked ad scripts were refused by sites with a strict policy, YouTube among them, and partly by Firefox in general. Sites should break less often and notice blocking less.

### Added
- [SECURITY.md](https://github.com/ksa402/brave-shields-full-engine/blob/main/SECURITY.md), and a section in the README on privacy and permissions.

## [0.8.4] - 2026-12-19

### Security
From a review of the whole extension. Nothing suggests any of these was ever used.
- A hostile filter list could send signals about a page's content to its own server through CSS. The engine now checks every selector and style, as it does in Brave.
- Any filter list could use uBlock Origin's privileged `trusted-*` scriptlets, which can put HTML into pages or change what they load. Only the lists Brave trusts can now. Your own custom filters can't either.
- A `$csp` rule in a filter list could make pages report their address to another server. Such parts are now dropped.
- A slow pattern in a filter list could freeze the popup blocker. Such patterns are refused in lists and filters you add yourself, and a list can include at most 50 others.
- A site could pose as a Cloudflare check to switch off fingerprint protection on its pages. The exception now needs a real error page from Cloudflare, and other sites' frames inside it stay protected.
- A site could show the "no HTTPS" or "blocked" warning inside its own page and trick you into clicking through. The button no longer works there.
- Releases are built with GitHub Actions pinned to exact versions.

### Fixed
- "Forget me" waits at most 30 minutes for a sign-in page, because any address can look like one.
- Filter rules with conditions such as `:has-text()` or `:upward()` were read as plain CSS and did nothing in many cases. They work now.

### Changed
- Firefox: the packages are signed by Mozilla from 0.8.3 on, so they stay installed, and Firefox updates them by itself. The panel only mentions versions that are signed.

## [0.8.3] - 2026-12-19

### Added
- Choose how often filter lists update: every 1, 6, 12 or 24 hours. 24 stays the default, and **Update lists now** is still there.

## [0.8.2] - 2026-12-19

### Changed
- **Forget me when I close this site** moved to the top of the panel, for the site you're on. The settings page lists the sites you chose, where you can add and remove them. The switch that forgot every site is gone; if you used it, add the sites you want.

### Fixed
- Forgetting a site could sign you out halfway through "Sign in with Google" and similar pages in the same tab. It now waits until you're done.
- MV2: 0.8.1 stopped updating Brave's own scriptlets between releases in current Chromium browsers.
- Forgetting a site now covers its subdomains, works after closing the whole browser, when the tab goes to a page that isn't a website, and in Firefox.

## [0.8.1] - 2026-12-19

### Added
- A note in the settings: turn off any other ad blocker, since two at once can break pages.

### Changed
- Firefox: scriptlets now come only with the extension, as Mozilla requires, and Firefox asks for your consent before a report is sent.

### Fixed
- After an update, tabs that were already open logged "Extension context invalidated" on the extension's error page at every click. Harmless, but gone.

## [0.7.0] - 2026-12-19

### Added
- **Reports without an account**: "Report site" now sends the report from the panel, with room for details. It goes to the developer by email through Web3Forms, only when you press Send. Reporting on GitHub is still there.
- Plus: a switch for ads on X / Twitter, on by default. Brave's lists already cut promoted posts out of the timeline. This also hides any that still get drawn, in every language, and lets you turn it off.
- The panel says on X that promoted posts aren't part of the blocked counter.

### Fixed
- Cloudflare's "verify you are human" checks could start over endlessly. They noticed that some values the extension randomizes didn't match the rest of the browser. The check's own pages and frames now see the browser unchanged, and the site behind it keeps its protections. MV3 needs the `webRequest` permission to recognise these pages (it only reads).
- **Block element** drew its outline away from the element on sites that zoom or scale their whole page. The outline now also follows the element while you scroll.
- Update messages on the settings page showed up next to the filter lists' button instead of under Updates.
- `brave` edition: the report form offered "A popup got through", although that edition doesn't block popups.

## [0.6.0] - 2026-12-19

### Added
- **Report site** in the panel: opens a GitHub issue with the address, the site's Shields settings, the package and the browser filled in. Query strings are left out, and nothing is sent until you submit it on GitHub.
- **Updates**: the extension looks for a new version once a day (can be turned off). In Chromium browsers it can install it with one click, after checking the download's SHA-256. Firefox gets a download link.

### Fixed
- Plus: "Search with Google" for selected text, and other tabs opened from the right-click menu or by dragging, could be closed as popups. Sign-in and payment windows are now allowed whatever was clicked to open them.

- Plus, MV3: the blocked counter left out third-party scripts, frames and fonts. Turning Shields off on www.twitch.tv also turned off Twitch ad blocking in embedded players.
- With "Block cookies: All" by default, setting one site to Cross-site still blocked cookies from its own subdomains.
- MV3: filters that lists mark as MV3-only or MV2-only (`!#if env_mv3`) were chosen the wrong way round.

### Changed
- Plus: removed four optional lists that Brave's own catalog already has. URLhaus and uBlock Badware are part of its default list. AdGuard URL Tracking and uBlock Annoyances are there as "Tracking URL blocker" and "Annoying distractions blocker", and stay on if you had turned them on.
- Plus: a blocked popup in the panel's list now has an **Open** link, in case it was one you wanted.
- Download files no longer have the version in their name, so links to the latest version keep working.

## [0.5.0] - 2026-12-18

### Added
- Plus: three Google Search options, all off by default: hide AI answers, hide "People also ask", and hide the AI Mode tab. They rely on page structure rather than text, so they work in every language.

### Changed
- The link to the settings page is now called "Advanced settings".

## [0.4.0] - 2026-12-18

### Added
- **Two editions**: `brave` (only what Brave Shields does) and `plus` (with the extras).
- **Firefox package.** Packages are now split by platform: `chromium-mv3`, `chromium-mv2` and `firefox`.
- "Block element" picker and "Copy clean link" in the right-click menu. Filter lists by URL.
- Plus, all off by default: AdGuard, uBlock Origin, URLhaus, Phishing and Peter Lowe lists; blocking of third-party scripts, third-party frames and remote fonts; WebRTC, link preloading, notification prompt and CSP report switches; English-version mode; "Remove once".
- Plus: backup and restore.
- Brave's rule files and scriptlets now update every 24 hours too (scriptlets not in MV3).
- End-to-end tests in real Chrome and Firefox, for both editions.

### Fixed
- MV3: router pages and other local addresses were upgraded to HTTPS and could become unreachable.
- MV3: site-wide `redirect-rule` filters replaced every script on the sites they name, breaking them.
- MV3: Aggressive or Standard for a single site had no effect on network blocking.
- MV3: "Allow all" for a site also turned off GPC, cookie blocking and HTTPS upgrades there.
- MV3: a stricter `no-referrer` policy was replaced by a weaker one.
- MV3: scriptlets didn't run on pages with a strict Content-Security-Policy. `$badfilter` was ignored, `$removeparam` didn't clean page addresses, and regex rules were skipped.
- MV3: new rules from list updates never reached network blocking, and changed settings could apply only after the page had already reloaded.
- MV2: fingerprinting protection and scriptlets were sometimes missing from a page, depending on timing.
- The Arabic list was on for everyone. Regional lists now follow the browser's languages, like Brave.
- Partitioned cookies were removed along with cross-site ones, which could break embedded content.
- Filters written for other browsers (`!#if`) were applied after a list update.
- One cookie-notice list could never update because the extension blocked its own download.

### Security
- Web pages' content scripts can no longer send messages that change settings.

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

[0.10.4]: https://github.com/ksa402/brave-shields-full-engine/releases/tag/v0.10.4
[0.10.3]: https://github.com/ksa402/brave-shields-full-engine/releases/tag/v0.10.3
[0.10.2]: https://github.com/ksa402/brave-shields-full-engine/releases/tag/v0.10.2
[0.10.1]: https://github.com/ksa402/brave-shields-full-engine/releases/tag/v0.10.1
[0.10.0]: https://github.com/ksa402/brave-shields-full-engine/releases/tag/v0.10.0
[0.9.6]: https://github.com/ksa402/brave-shields-full-engine/releases/tag/v0.9.6
[0.9.5]: https://github.com/ksa402/brave-shields-full-engine/releases/tag/v0.9.5
[0.9.4]: https://github.com/ksa402/brave-shields-full-engine/releases/tag/v0.9.4
[0.9.3]: https://github.com/ksa402/brave-shields-full-engine/releases/tag/v0.9.3
[0.9.2]: https://github.com/ksa402/brave-shields-full-engine/releases/tag/v0.9.2
[0.9.1]: https://github.com/ksa402/brave-shields-full-engine/releases/tag/v0.9.1
[0.9.0]: https://github.com/ksa402/brave-shields-full-engine/releases/tag/v0.9.0
[0.8.16]: https://github.com/ksa402/brave-shields-full-engine/releases/tag/v0.8.16
[0.8.15]: https://github.com/ksa402/brave-shields-full-engine/releases/tag/v0.8.15
[0.8.14]: https://github.com/ksa402/brave-shields-full-engine/releases/tag/v0.8.14
[0.8.13]: https://github.com/ksa402/brave-shields-full-engine/releases/tag/v0.8.13
[0.8.12]: https://github.com/ksa402/brave-shields-full-engine/releases/tag/v0.8.12
[0.8.11]: https://github.com/ksa402/brave-shields-full-engine/releases/tag/v0.8.11
[0.8.10]: https://github.com/ksa402/brave-shields-full-engine/releases/tag/v0.8.10
[0.8.9]: https://github.com/ksa402/brave-shields-full-engine/releases/tag/v0.8.9
[0.8.8]: https://github.com/ksa402/brave-shields-full-engine/releases/tag/v0.8.8
[0.8.7]: https://github.com/ksa402/brave-shields-full-engine/releases/tag/v0.8.7
[0.8.6]: https://github.com/ksa402/brave-shields-full-engine/releases/tag/v0.8.6
[0.8.5]: https://github.com/ksa402/brave-shields-full-engine/releases/tag/v0.8.5
[0.8.4]: https://github.com/ksa402/brave-shields-full-engine/releases/tag/v0.8.4
[0.8.3]: https://github.com/ksa402/brave-shields-full-engine/releases/tag/v0.8.3
[0.8.2]: https://github.com/ksa402/brave-shields-full-engine/releases/tag/v0.8.2
[0.8.1]: https://github.com/ksa402/brave-shields-full-engine/releases/tag/v0.8.1
[0.7.0]: https://github.com/ksa402/brave-shields-full-engine/releases/tag/v0.7.0
[0.6.0]: https://github.com/ksa402/brave-shields-full-engine/releases/tag/v0.6.0
[0.5.0]: https://github.com/ksa402/brave-shields-full-engine/releases/tag/v0.5.0
[0.4.0]: https://github.com/ksa402/brave-shields-full-engine/releases/tag/v0.4.0
[0.3.0]: https://github.com/ksa402/brave-shields-full-engine/releases/tag/v0.3.0
[0.2.0]: https://github.com/ksa402/brave-shields-full-engine/releases/tag/v0.2.0
[0.1.0]: https://github.com/ksa402/brave-shields-full-engine/releases/tag/v0.1.0
