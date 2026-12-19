# Notices and third-party licenses

This project is licensed under the [Mozilla Public License 2.0](LICENSE).

It is an independent project and is not affiliated with or endorsed by Brave Software, Inc.
"Brave" and "Brave Shields" are trademarks of Brave Software, Inc., used only to describe the origin of the engine and logic.

**The finished packages.** They combine this project's MPL-2.0 code with GPLv3 parts (uBlock Origin's scriptlets and filters, see below). The MPL-2.0 allows that, and the packages as a whole are distributed under the terms of the [GPLv3](https://www.gnu.org/licenses/gpl-3.0.html). The complete source is this repository at the tag of each release.

## Included or ported code

| Component | Source | License | How it's used |
|---|---|---|---|
| adblock-rust | https://github.com/brave/adblock-rust (rev `9e7edab16beed5069557f75aad530205e16d0867`) | MPL-2.0 | Cargo dependency, unmodified, compiled to WASM |
| `content_cosmetic.ts`, `procedural_filters.ts` | https://github.com/brave/brave-core `components/cosmetic_filters/resources/data/` | MPL-2.0, © The Brave Authors | Copied unchanged into `vendor/brave-core/` |
| Shields logic (engine wrapper, cosmetic handler, debounce, query filter, farbling) | https://github.com/brave/brave-core | MPL-2.0, © The Brave Authors | Ported to Rust/JavaScript; each file names its source |
| `vaft-ublock-origin.js` (Twitch ad blocking) | https://github.com/ryanbr/TwitchAdSolutions (fork of https://github.com/pixeltris/TwitchAdSolutions) | MIT, © TwitchAdSolutions Contributors | Vendored unchanged in `vendor/twitch-ad-solutions/` with `LICENSE` |

## Bundled data (`extension/data/`)

| Data | Source | License |
|---|---|---|
| List catalog, debounce / query-filter / webcompat / HTTPS-exception rules | Brave component updater, https://github.com/brave/adblock-resources | MPL-2.0 |
| `resources.json` (scriptlets and redirect resources) | Brave, largely derived from uBlock Origin / uAssets | MPL-2.0 / **GPLv3** (uBlock Origin parts) |
| Brave lists (`brave-*`) | https://github.com/brave/adblock-lists | MPL-2.0 |
| uBlock filters | https://github.com/uBlockOrigin/uAssets | GPLv3 |
| EasyList, EasyPrivacy, Fanboy lists | https://easylist.to/ | GPLv3 / CC BY-SA 3.0 (dual) |
| Regional lists | see each list's header and source URL in `list_catalog.json` | as stated by each list |

## Optional lists (Plus edition)

Not bundled. They're downloaded from their authors when you turn them on.

| List | Source | License |
|---|---|---|
| AdGuard filters | https://github.com/AdguardTeam/AdguardFilters, https://github.com/AdguardTeam/AdGuardSDNSFilter | GPLv3 |
| Phishing URL Blocklist | https://gitlab.com/malware-filter | see each project |
| Peter Lowe's list | https://pgl.yoyo.org/adservers/ | see the site |

No code from uBlock Origin or AdGuard's extensions is included, apart from the uBlock Origin scriptlets in `resources.json`. The features inspired by them were written for this project.

Each list file keeps its original header, which states its license and maintainers.
