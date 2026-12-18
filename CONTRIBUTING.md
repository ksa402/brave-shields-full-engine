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
```

Load `extension/` unpacked in an MV2-capable Chromium browser (e.g. Helium) and turn off other content blockers.

## Updating the engine

1. Change `rev` in `engine/Cargo.toml` to the revision Brave ships. It's listed in brave-core's `DEPS` and `Cargo.lock`.
2. `npm run build && npm test`
3. Note the change in `CHANGELOG.md`.

## Reporting a broken site

Open a "Site breakage" issue with the URL, the Shields settings for that site, and whether the site also breaks in Brave itself.
If it does, the fix belongs upstream in [brave/adblock-lists](https://github.com/brave/adblock-lists) or the relevant filter list.
