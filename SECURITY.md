# Security

This extension can see every page you visit, so reports are taken seriously.

## Reporting a vulnerability

Please don't describe an unfixed vulnerability in a public issue.

1. If the repository's [Security tab](https://github.com/ksa402/brave-shields-full-engine/security) shows **Report a vulnerability**, use that. Only the maintainer can read it.
2. Otherwise open an issue that says only that you found a security problem, without any details, and you'll get a private way to send them.

Helpful to include: the package and version, the browser, what an attacker needs, and steps or a small example.

There's one maintainer and no bug bounty. Confirmed problems are fixed as soon as possible and listed under **Security** in the [changelog](CHANGELOG.md).

## Supported versions

Only the [latest release](https://github.com/ksa402/brave-shields-full-engine/releases/latest) gets fixes.

## What counts

- A website that can change the extension's settings, run code with its permissions, read data from other sites through it, or recognize one particular installation
- A filter list that can do more than hide, block or use the scriptlets open to it
- Anything that could replace an update

Already known:

- A website can work out that some extension like this one is active, because its effects are visible.
- The lists in Brave's catalog are trusted, like in Brave. Lists and filters you add yourself aren't.
- The Chromium MV2 package updates Brave's scriptlets from Brave's GitHub repository between releases. The others only run code that's in the package.

## How it's checked

Automated tests run in Chrome and Firefox for every change. They include the attacks fixed so far. The project hasn't had a professional security audit.
