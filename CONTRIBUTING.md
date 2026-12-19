# Contributing

Thanks for your interest! Issues and pull requests are welcome.

## Principles

1. **Stay faithful to Brave.** When porting behaviour, follow brave-core and name the source file in a comment.
2. **Don't modify vendored code.** `vendor/brave-core/` holds Brave's files unchanged. Adapt around them instead.
3. **Keep the engine unmodified.** `adblock-rust` is a dependency pinned to a revision. Changes belong in `engine/src/lib.rs`.

## Development

```sh
npm ci
npm run build      # needs Rust + wasm32 target + wasm-bindgen-cli 0.2.130
npm test
node tools/test/e2e.mjs chromium-mv3 "<path to Chrome>" plus   # or chromium-mv2 / firefox, and brave
```

Load one of the folders in `dist/` unpacked and turn off other content blockers. CI runs the end-to-end tests in Chrome and Firefox for both editions.

## Editions

The `brave` edition contains only what Brave Shields does. Anything else belongs in `plus`: add its setting to `PLUS_SITE` or `PLUS_GLOBAL` in `settings.js`, mark its controls with `data-plus`, and keep it off by default unless most people would want it.

## Updating the engine

1. Change `rev` in `engine/Cargo.toml` to the revision Brave ships. It's listed in brave-core's `DEPS` and `Cargo.lock`.
2. `npm run build && npm test`
3. Note the change in `CHANGELOG.md`.

## Translations

The texts are in `extension/ui/locales`, one file per language, with `en.json` as the reference. Most were written by Claude and not checked by native speakers, so corrections are very welcome: edit the file and open a pull request. Keep `{n}` and product names as they are. For a new language, copy `en.json`, translate it and add its name to `extension/shared/lang.js`. `npm test` tells you if something is missing.

## After new lists

`npm run import-brave-data` can bring patterns that are too long for Chrome. The end-to-end test in Chrome fails if so. Run it once with `UPDATE_REGEX=1`, which adds them to `mv3/regex-too-big.json`, and build again.

## Security problems

Please follow [SECURITY.md](SECURITY.md) instead of opening an issue with the details.

## Reporting a broken site

The quickest way is **Report site** in the extension's panel, which fills in the form for you. Otherwise:

Open a "Site breakage" issue with the URL, the Shields settings for that site, and whether the site also breaks in Brave itself.
If it does, the fix belongs upstream in [brave/adblock-lists](https://github.com/brave/adblock-lists) or the relevant filter list.
