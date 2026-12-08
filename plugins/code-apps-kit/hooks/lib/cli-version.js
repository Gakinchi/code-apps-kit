'use strict';

// Is the Power Apps CLI in the project older than the latest release on npm?
// Microsoft's Copilot Managed Runtime plugin asks the same question about its
// `ms` CLI before the first command of a workflow. Here it is asked at deploy.
// The check only informs: a failed lookup never blocks anything.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const PACKAGE = '@microsoft/power-apps-cli';
const CACHE_HOURS = 12;

// The installed version, found the way Node resolves it: node_modules in the
// app folder, then in each parent (a repository with several apps may hoist it).
function installedVersion(root) {
  let dir = path.resolve(root);
  for (;;) {
    const manifest = path.join(dir, 'node_modules', ...PACKAGE.split('/'), 'package.json');
    try {
      const version = JSON.parse(fs.readFileSync(manifest, 'utf8')).version;
      if (typeof version === 'string') return version;
    } catch {
      // not here, try the parent
    }
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function cacheFile() {
  return path.join(os.tmpdir(), 'code-apps-kit', 'power-apps-cli-latest.json');
}

function readCache(now) {
  try {
    const cached = JSON.parse(fs.readFileSync(cacheFile(), 'utf8'));
    const age = now - cached.checkedAt;
    if (typeof cached.version === 'string' && age >= 0 && age < CACHE_HOURS * 3600 * 1000) {
      return cached.version;
    }
  } catch {
    // no cache yet
  }
  return null;
}

function writeCache(version, now) {
  try {
    fs.mkdirSync(path.dirname(cacheFile()), { recursive: true });
    fs.writeFileSync(cacheFile(), JSON.stringify({ version, checkedAt: now }));
  } catch {
    // a cache that cannot be written only costs another lookup
  }
}

// The latest version on npm. `npm view` is used rather than a direct request
// so the developer's registry and proxy settings apply.
// CODE_APPS_KIT_CLI_LATEST overrides the lookup: a version, or "off".
function latestVersion(env = process.env, now = Date.now(), npm = 'npm') {
  const override = env.CODE_APPS_KIT_CLI_LATEST;
  if (override) return override.trim().toLowerCase() === 'off' ? null : override.trim();

  const cached = readCache(now);
  if (cached) return cached;

  // npm is a .cmd file on Windows and needs a shell there. The command is a
  // fixed string, so it is passed whole rather than as arguments.
  const windows = process.platform === 'win32';
  const args = ['view', PACKAGE, 'version'];
  const result = spawnSync(windows ? [npm, ...args].join(' ') : npm, windows ? [] : args, {
    encoding: 'utf8',
    timeout: 8000,
    shell: windows,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const version = result.status === 0 ? String(result.stdout).trim() : '';
  if (!/^\d+\.\d+\.\d+/.test(version)) return null;
  writeCache(version, now);
  return version;
}

function parse(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)(-.+)?$/.exec(String(version).trim());
  return match ? { parts: match.slice(1, 4).map(Number), pre: Boolean(match[4]) } : null;
}

// True when `installed` is older than `latest`. Unreadable versions are never older.
function isOlder(installed, latest) {
  const a = parse(installed);
  const b = parse(latest);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i += 1) {
    if (a.parts[i] !== b.parts[i]) return a.parts[i] < b.parts[i];
  }
  return a.pre && !b.pre;
}

// A sentence for the deploy prompt, or null when the CLI is current or the
// versions cannot be read.
function cliNotice(root, env = process.env) {
  try {
    const installed = installedVersion(root);
    if (!installed) return null;
    const latest = latestVersion(env);
    if (!latest || !isOlder(installed, latest)) return null;
    return `Note: this project has Power Apps CLI ${installed}, and ${latest} is the latest on npm. `
      + `To update first, answer no and run \`npm install ${PACKAGE}@${latest}\`, then build, commit and push again.`;
  } catch {
    return null;
  }
}

module.exports = { PACKAGE, installedVersion, latestVersion, isOlder, cliNotice };
