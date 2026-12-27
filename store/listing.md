# Chrome Web Store listing

Copy each part into the matching field of the developer dashboard.

## Store listing tab

**Title and summary** come from the manifest.

**Description**

```
Say nope to pop-ups.

You click Play and a strange tab opens. You click an empty part of the page and land on an ad. PopNope stops that, so a click does only what you meant it to do.

WHAT IT STOPS
• Pop-ups and hidden tabs that open when you click anywhere on a page
• Invisible layers that catch your click
• Fake robot checks and other ads laid over the page by pop-up networks
• Links that say one thing and open another
• Pages that send your current tab to an ad
• Many banners, sponsored boxes and video ads

YOU ARE IN CONTROL
• Turn PopNope on or off for each website with one switch
• Choose Balanced for everyday browsing, or Strict for sites full of ads
• Turn ad blocking on or off for each website
• The number on the icon shows how much was blocked. Click it to see why, or to open something anyway

SEE WHAT A PAGE IS DOING
• Plain-language warnings, such as an unencrypted page or a password form that sends to another site
• Page errors, in case something is broken
• A searchable log that you can export or clear

PRIVATE BY DESIGN
• No account, no tracking and no servers
• Your settings and log never leave your computer
• Open source under the MIT license: https://github.com/ckshitij/PopNope

GOOD TO KNOW
• Video ads on YouTube are not blocked, nor are ads that are part of the video itself, as on some live streams
• Ads from smaller companies, or served by the website itself, may still show
• If a site does not work as expected, turn PopNope off for it with one click

PopNope is an independent project and is not affiliated with Google or YouTube.
```

**Category:** Privacy & Security (or the closest one offered)
**Language:** English
**Store icon:** `extension/icons/128.png`
**Screenshots:** `store/1-panel.png`, `store/2-security.png`, `store/3-settings.png`, `store/4-activity.png`
**Small promo tile:** `store/promo-440x280.png`
**Homepage:** https://github.com/ckshitij/PopNope
**Support:** https://github.com/ckshitij/PopNope/issues

## Privacy tab

**Single purpose**

```
PopNope blocks unwanted ads that interrupt browsing: pop-ups, hijacked clicks, forced redirects, banners and video ads. It shows the user what was blocked and any related security concerns or errors on the page.
```

**Why each permission is needed**

storage
```
Saves the user's settings for each website and a log of what was blocked. Everything is stored locally.
```

webNavigation
```
Detects when a page opens a new tab or window, and which page opened it, so that unwanted pop-ups that got past the page can be closed.
```

declarativeNetRequest
```
Blocks scripts from pop-up networks and requests to known ad companies with a static rule list. Two dynamic rules exempt websites where the user turned this off. One rule replaces Google's IMA ad script with an empty stand-in included in the extension, so that video players continue without an ad.
```

Host permissions (http://*/*, https://*/*)
```
Any website can open unwanted pop-ups, and they must be stopped at the moment of the click. The content scripts therefore have to be in place before the page's first click. The user can turn PopNope off for any website, or by default for all of them. No page content is collected or sent.
```

**Remote code:** No, I am not using remote code.

**Data usage:** nothing is sent off the device. The log does keep website names and blocked addresses locally. Read the form's own definitions before you answer. If it counts data that is only stored locally, tick **Web history**. Then confirm the three statements about not selling or misusing data, which are true for PopNope.

**Privacy policy:** https://github.com/ckshitij/PopNope/blob/main/PRIVACY.md

## Notes for the reviewer (Test instructions tab)

```
No account is needed.
1. Open https://example.org and open the DevTools console.
2. Run: document.addEventListener('click', () => window.open('https://github.com/about'))
3. Click the text on the page. No tab opens and the PopNope icon shows 1.
4. Click the icon to see the reason and the "Open once" button.
5. Turn the switch off and click the text again. The tab now opens.
```
