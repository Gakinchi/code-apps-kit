// Code Apps kit: stamp the build with the commit it was built from.
//
// Copied into the app folder by /kit-init and run as the last step of
// `npm run build`. It writes build-info.json next to the build output and a
// <meta name="code-app-build"> tag in index.html, so the deployed app shows
// which commit it runs. The kit's hook compares build-info.json with HEAD
// before `pa app push`.
//
// Commit first, then build: a build stamps the commit that HEAD points at.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();

function readKitConfig() {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, 'kit.config.json'), 'utf8'));
  } catch {
    return {};
  }
}

function git(args) {
  return execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    windowsHide: true,
  }).trim();
}

const config = readKitConfig();
const entry = path.join(root, typeof config.buildOutput === 'string' ? config.buildOutput : 'dist/index.html');
if (!fs.existsSync(entry)) {
  console.error(`[code-apps-kit] ${path.relative(root, entry)} does not exist. Run the stamp after the build.`);
  process.exit(1);
}

let commit = null;
let dirty = false;
try {
  commit = git(['rev-parse', 'HEAD']);
  const scope = config.gitScope === 'project' ? ['--', '.'] : [];
  dirty = git(['status', '--porcelain', ...scope]) !== '';
} catch {
  // Not a git repository, or no commit yet.
  commit = null;
}

const info = { commit, dirty, builtAt: new Date().toISOString() };
fs.writeFileSync(path.join(path.dirname(entry), 'build-info.json'), `${JSON.stringify(info, null, 2)}\n`);

const label = commit ? `${commit.slice(0, 7)}${dirty ? '-dirty' : ''}` : 'uncommitted';
const tag = `<meta name="code-app-build" content="${label}">`;
const html = fs.readFileSync(entry, 'utf8');
const existing = /<meta name="code-app-build" content="[^"]*">/;
const stamped = existing.test(html)
  ? html.replace(existing, tag)
  : html.replace(/<\/head>/i, `  ${tag}\n  </head>`);
fs.writeFileSync(entry, stamped);

console.log(`[code-apps-kit] build stamped: ${label}`);
if (!commit || dirty) {
  console.log('[code-apps-kit] This build cannot be deployed with `pa app push`. Commit, then build again.');
}
