// Builds the file to upload to the Chrome Web Store. Run with: npm run package
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { ext } = require('./sync.js');
const { version } = require('../extension/manifest.json');
const out = path.join(ext, '..', 'dist', `popnope-${version}.zip`);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.rmSync(out, { force: true });
execFileSync('zip', ['-rqX', out, '.', '-x', '_metadata/*', '*.DS_Store'], { cwd: ext });
console.log(out);
