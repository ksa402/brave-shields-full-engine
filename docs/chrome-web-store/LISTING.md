# Chrome Web Store listing

What to enter in the [developer dashboard](https://chrome.google.com/webstore/devconsole), field by field. The package is `dist/plus-chromium-store`, zipped.

## Store listing

**Title** (from the package): Shields Plus

**Summary** (from the package): Blocks ads, trackers, popups and fingerprinting with Brave’s open-source ad-block engine. Unofficial, free and open source.

**Description**

```
Shields Plus blocks ads and trackers, closes popunders and makes your browser harder to fingerprint. It brings the protections of Brave Shields to Chrome, using Brave's open-source ad-block engine (adblock-rust) and filter lists.

Unofficial: this extension is not made by, affiliated with or endorsed by Brave Software.

BLOCKING
• Ads and trackers, in a Standard and an Aggressive mode
• Popunders, the ad tabs that open when you click anywhere on a page
• Cookie notices and "get our app" banners
• Sites known for malware
• The empty spaces that ads leave behind

PRIVACY
• Fingerprinting protection: canvas, WebGL, audio, screen, language, plugins and more give changed values, different for each site
• Cross-site cookies are blocked
• Connections are upgraded to HTTPS
• Tracking parameters such as fbclid and gclid are taken out of links, and tracking redirects are skipped
• Sites are told not to sell or share your data (Global Privacy Control)
• Sites you choose are forgotten when you close them

CONTROL
• Settings for each site, one click away in the panel
• Rules per domain: allow or block one on this site, or everywhere
• Hide any element by clicking it
• Your own filters, filter lists by address, and more than 60 lists to choose from
• A request log that shows what was blocked, and by which rule
• Back up and restore your settings

PRIVATE BY DESIGN
No account, no analytics, no ads, no "acceptable ads" program. The extension has no server, and what you visit stays in your browser. Only when you report a broken site yourself is that report sent.

FREE AND OPEN SOURCE
Source code, documentation and support: https://github.com/ksa402/brave-shields-full-engine

GOOD TO KNOW
• Use one content blocker at a time. Two of them get in each other's way.
• If a site doesn't work, turn Shields off for it in the panel.
• The interface is available in 30 languages.

Licensed under the GNU GPL v3. Brave and Brave Shields are trademarks of Brave Software, Inc.
```

**Category:** Privacy & Security

**Language:** English

**Graphics**

| Field | File |
|---|---|
| Store icon, 128 × 128 | `images/icon-128.png` |
| Screenshots, 1280 × 800 | `images/screenshot-1.png` to `screenshot-5.png` |
| Small promo tile, 440 × 280 | `images/promo-small.png` |
| Marquee promo tile, 1400 × 560 | `images/promo-marquee.png` |

**Homepage URL:** https://github.com/ksa402/brave-shields-full-engine

**Support URL:** https://github.com/ksa402/brave-shields-full-engine/issues

**Mature content:** No

## Privacy practices

**Single purpose**

```
Shields Plus blocks unwanted content on web pages (ads, trackers, popups and fingerprinting) to protect the user's privacy. All of its features are parts of that: blocking requests, hiding what is left of ads, and per-site controls for the blocking.
```

**Permission justifications**

| Permission | Text |
|---|---|
| `declarativeNetRequest` | Blocks and redirects requests for ads and trackers, upgrades connections to HTTPS and removes tracking parameters. This is the core of the extension. |
| `webNavigation` | Tells which page a tab and its frames show, so that the settings for that site apply from the start, the counter starts again for each page, and popunder tabs are recognized. |
| `webRequest` | Only observes requests; it can't change them. Used to count blocked requests, to show the user which domains a page contacted, and for the request log. All of it stays on the device. |
| `tabs` | Reads the address of the current tab to show and apply the settings for that site, and closes popunder tabs that a page opened without being asked. |
| `scripting` | Runs the extension's own packaged scripts in pages: fingerprinting protection, the scriptlets that filter rules refer to, hiding of ad elements, and the element picker. No remote code is run. |
| `storage` | Keeps the user's settings, filters and per-site choices on the device. |
| `unlimitedStorage` | Filter lists and the engine compiled from them take more than the normal storage limit. |
| `contentSettings` | Blocks cross-site cookies, which is on by default, and scripts or notification prompts where the user chose that. Sites with settings of their own get their own exceptions. |
| `browsingData` | Deletes cookies and saved data of a site after its last tab was closed, only if the user turned on "Forget me when I close this site". |
| `alarms` | Updates the filter lists on schedule, every 24 hours by default. |
| `privacy` | Switches off cross-site cookies, link-click pings and Chrome's ad APIs (Topics, Protected Audience, ad measurement, related website sets). If the user turns it on, also WebRTC address leaks and link preloading. |
| `contextMenus` | Adds "Block element" and "Copy clean link" to the right-click menu. |
| `clipboardWrite` | Copies a link without its tracking parameters when the user picks "Copy clean link". |
| Host permission `<all_urls>` | Ads and trackers can be on any website, so blocking, hiding and fingerprinting protection have to work on all of them. Page content is processed on the device and not sent anywhere. |

**Are you using remote code?** No, I am not using remote code.

If a reason is asked for:

```
All JavaScript and WebAssembly is in the package. The extension downloads filter lists, which are data: rules that say which addresses to block and which elements to hide. Scriptlet rules in downloaded lists are dropped, and only the ones in the package are used.
```

**Data usage**

Tick only **Web history**. When the user writes a report about a site and presses Send, it holds that page's address. Nothing else is collected.

Then tick all three certifications: the data isn't sold to third parties, isn't used for anything unrelated to the single purpose, and isn't used to determine creditworthiness or for lending.

**Privacy policy URL:** https://github.com/ksa402/brave-shields-full-engine/blob/main/PRIVACY.md

## Distribution

Free, public, all regions.

## Test instructions for the reviewer

```
No account or setup is needed.

1. Open any news site. The badge on the icon shows how many requests were blocked.
2. Click the icon: the panel shows the count, the switch for this site and "Advanced controls".
3. Turn the switch off: the page reloads with nothing blocked.
4. "Advanced settings" in the panel opens the settings, with the filter lists and the user's own filters.

The source is at https://github.com/ksa402/brave-shields-full-engine. To build this package: npm ci, then npm run build (Rust stable with the wasm32-unknown-unknown target and wasm-bindgen-cli 0.2.130). The result is dist/plus-chromium-store. engine/shields_engine_bg.wasm is compiled from engine/ and Brave's adblock-rust. data/resources.json holds Brave's ad-block resources in the format that adblock-rust reads (base64); background/scriptlets.js holds the same scripts in readable form, and those are the ones that run.
```
