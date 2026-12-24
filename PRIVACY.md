# Privacy policy

This is the privacy policy of Shields Plus and Shields (Brave engine), the browser extensions made from [this repository](https://github.com/ksa402/brave-shields-full-engine). Last changed on December 24, 2026.

**In short:** there are no accounts, no analytics and no ads. The extension has no server of its own. What you do on the web stays in your browser. The one exception is a report about a site, which is sent only when you write one and press **Send**.

## What stays on your device

- **Your settings**, filters and rules, and the settings you chose for single sites.
- **Filter lists** and the engine built from them.
- **What was blocked on the pages you have open**, for the counter and the panel. It's forgotten when the tab or the browser closes.
- **The request log** (Plus). It records only while you have it open, and is kept in memory.

The extension reads the addresses and content of the pages you visit, because it can't block ads or trackers without that. It does this on your device and sends none of it to anyone.

You can remove everything by uninstalling the extension.

## What it connects to

| What | When | What the other side sees |
|---|---|---|
| The sources of your filter lists, for example EasyList, uBlock Origin and GitHub | Every 24 hours, or as you set it | Your IP address, like any download |
| Brave's rule files on GitHub | Along with the lists | Your IP address |
| This project's releases on GitHub. Not in the versions from the Chrome Web Store and Firefox Add-ons | Once a day, can be turned off | Your IP address |
| This project's list of updates on GitHub, only if you installed a `.crx` or `.xpi` file from GitHub. Your browser asks, not the extension | As often as your browser looks for updates | Your IP address, and what your browser adds, such as the version you have |
| Your own DNS server, for the real names behind hosts on a page. Only in Firefox and Helium | While pages load | The names your browser asks it for as well |
| Web3Forms, for a report about a site | Only when you press **Send** | See below, and your IP address |

None of these requests carry cookies, an identifier or the sites you visit.

## Reports about a site

If a site breaks or shows ads, you can report it from the panel. A report holds:

- the address of the page without its query string, which you can see and change before sending
- the kind of problem, and what you write about it
- the Shields settings for that site
- the version of the extension and the browser

[Web3Forms](https://web3forms.com/privacy) forwards it by email to the developer. Reports are used only to fix the problem. They aren't sold, shared or used for anything else. They hold no name or email address unless you write one into the text.

You can report on GitHub instead. That is public, under your GitHub account.

## Limited use

The use of information received from Google APIs will adhere to the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq), including the Limited Use requirements. User data is never sold, never used for advertising or to judge creditworthiness, and never given to anyone for purposes other than the ones above.

## Changes and questions

Changes to this policy are made in this file, and its [history](https://github.com/ksa402/brave-shields-full-engine/commits/main/PRIVACY.md) shows every one of them. Questions: [open an issue](https://github.com/ksa402/brave-shields-full-engine/issues).
