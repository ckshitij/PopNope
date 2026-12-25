// Writes the files that are derived from core.js. Run with: npm run sync
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const ext = path.join(__dirname, '../extension');
require('../extension/core.js');
const { VIDEO_AD_HOSTS } = globalThis.__clickGuardCore;

// YouTube serves ads itself and stops working for people who block them.
const skip = { excludedInitiatorDomains: ['youtube.com', 'youtube-nocookie.com'] };
const rules = [
  { id: 1, priority: 1, action: { type: 'block' }, condition: { requestDomains: [...VIDEO_AD_HOSTS], domainType: 'thirdParty', ...skip } },
  { id: 2, priority: 1, action: { type: 'block' }, condition: { regexFilter: '^https?://[^/]*\\.doubleclick\\.net/gampad/.*[?&]output=[^&]*(vast|vmap)', ...skip } },
  // Not ima3_dai.js: on some live streams that one delivers the video itself.
  { id: 3, priority: 1, action: { type: 'redirect', redirect: { extensionPath: '/ima-stub.js' } },
    condition: { regexFilter: '^https?://imasdk\\.googleapis\\.com/js/sdkloader/ima3(_debug)?\\.js', resourceTypes: ['script'], ...skip } },
];
const files = {
  'core.page.js': fs.readFileSync(path.join(ext, 'core.js'), 'utf8'),
  'rules/video-ads.json': `${JSON.stringify(rules, null, 2)}\n`,
};
module.exports = { files, ext };
if (require.main === module) for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(ext, name), text);
