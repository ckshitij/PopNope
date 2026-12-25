# ClickGuard

A Chrome extension that stops clicks from opening unwanted pop-ups, ads and redirects. You choose the level for each website, and it lists page errors and security concerns in plain language.

## Install

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Choose **Load unpacked** and select the `extension` folder.
3. Reload any tabs that were already open.

Needs Chrome 119 or later. There is no build step.

## Levels

| Level | What it does |
| --- | --- |
| Balanced (default) | Stops ad networks, hijacked clicks, invisible layers, extra windows and forced redirects. |
| Strict | Only links you click, and well-known sign-in windows, can open new tabs. |
| Off | Lets everything through and records nothing. |

A level covers a whole website, including its subdomains.

## How it works

| File | Role |
| --- | --- |
| `core.js` | The rules. Pure functions shared by every other part. |
| `page-guard.js` | In the page: stops `window.open`, scripted link clicks and form submits before a window appears. |
| `content.js` | In Chrome's isolated world: tracks real clicks, stops deceptive links and redirects, scans for concerns, shows the notice. |
| `background.js` | Settings and log. Checks every tab that did open and closes unwanted ones. |
| `ui/` | The panel and the settings page. |

`core.page.js` is a copy of `core.js`, because Chrome injects a given file only once per page and both worlds need the rules. After editing `core.js`, run `npm run sync`; a test fails if they differ.

## Security

- Page code is not trusted. Pages could tamper with `page-guard.js`, so `content.js` and `background.js` judge new tabs again out of their reach.
- Messages from pages can only refer to pop-ups the worker recorded itself. They cannot supply an address to open or change settings.
- The notice ignores clicks while a page is hiding, covering or moving it, so a page cannot trick you into allowing its pop-ups.
- Reports from a page are rate limited, so it cannot flood the log.
- Page text is added with `textContent` only, and extension pages have a strict content security policy.
- No network requests and no runtime dependencies. Queries and fragments are removed from saved addresses, and private windows are not logged.

## Limits

- Telling an ad from a wanted window is a judgement. Mistakes can be undone from the notice.
- It does not hide ads displayed in a page or block ad network traffic.
- Ad networks, sign-in sites and shared domain suffixes come from short built-in lists in `core.js`.
- Security checks are hints, not a malware scan.

## Tests

```sh
npm install
npx playwright install chromium
npm test               # rules
npm run test:browser   # the real extension against hostile and normal pages
```

Set `CLICKGUARD_CHROME` to use a Chromium you already have.

## License

[MIT](LICENSE)
