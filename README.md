# PopNope

Say nope to pop-ups.

A Chrome extension that stops clicks from opening unwanted pop-ups, ads and redirects, and blocks many video ads. You choose the level for each website, and it lists page errors and security concerns in plain language.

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

The number on the toolbar icon shows how many things were blocked on the page. Click it to see them, open one anyway or change the settings. PopNope adds nothing to the page itself.

A level covers a whole website, including its subdomains.

**Block video ads** is a separate switch for each website, on by default. Turn it off if a video will not play. It takes effect when the page is reloaded.

## How it works

| File | Role |
| --- | --- |
| `core.js` | The rules. Pure functions shared by every other part. |
| `page-guard.js` | In the page: stops `window.open`, scripted link clicks and form submits before a window appears. |
| `content.js` | In Chrome's isolated world: tracks real clicks, stops deceptive links and redirects, scans for concerns. |
| `background.js` | Settings and log. Checks every tab that did open and closes unwanted ones. |
| `rules/video-ads.json` | Chrome's own request blocking: stops files from known video ad companies. |
| `ima-stub.js` | An empty stand-in for Google's video ad player. It answers "no ad", so players start the video. |
| `ui/` | The panel and the settings page. |

`core.page.js` and `rules/video-ads.json` are generated from `core.js`. The first is a copy of `core.js`, because Chrome injects a given file only once per page and both worlds need the rules. After editing `core.js`, run `npm run sync`; a test fails if they are out of date.

## Security

- Page code is not trusted. Pages could tamper with `page-guard.js`, so `content.js` and `background.js` judge new tabs again out of their reach.
- Messages from pages can only ask for settings and report what happened. They cannot open an address or change settings.
- Reports from a page are rate limited, so it cannot flood the log.
- Page text is added with `textContent` only, and extension pages have a strict content security policy.
- No network requests and no runtime dependencies. Queries and fragments are removed from saved addresses, and private windows are not logged.

## Limits

- Telling an ad from a wanted window is a judgement. Mistakes can be undone from the panel.
- Video ads on YouTube are not blocked, nor are ads stitched into the video itself, as on Twitch and some live TV.
- It does not hide banner ads.
- Ad networks, video ad companies, sign-in sites and shared domain suffixes come from short built-in lists in `core.js`.
- Security checks are hints, not a malware scan.

## Tests

```sh
npm install
npx playwright install chromium
npm test               # rules
npm run test:browser   # the real extension against hostile and normal pages
```

Set `POPNOPE_CHROME` to use a Chromium you already have.

## Publishing

`npm run package` tests the rules and builds the file to upload in `dist/`. The store text and images are in `store/`. See also the [privacy policy](PRIVACY.md).

## Trademarks

PopNope is an independent project. It is not affiliated with or endorsed by Google, YouTube, Twitch or any company named in its lists. Those names belong to their owners and are used only to say what PopNope works with or blocks.

## License

[MIT](LICENSE)
