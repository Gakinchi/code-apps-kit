#!/usr/bin/env node
'use strict';

// Installs and updates the files the Code Apps kit keeps in a code app project,
// and records them in kit.manifest.json with a hash per file.
//
//   node <plugin>/scripts/kit-files.js plan  [--owner @team] [--marketplace owner/repo] [--force] [--json]
//   node <plugin>/scripts/kit-files.js apply [--owner @team] [--marketplace owner/repo] [--force] [--json]
//
// Run from the app folder (the folder with power.config.json). `plan` only
// reads. `apply` writes, and the kit's hook asks before it runs.
// --marketplace says where the repository's .claude/settings.json tells the
// agents to fetch the kit from: a GitHub `owner/repo` (default
// Gakinchi/code-apps-kit), a git URL, or a folder. Both options are remembered
// in kit.manifest.json.
//
// Per file, the manifest's hash says whether the copy in the app is still the
// one the kit wrote:
// - missing                       -> add
// - same as the kit's version     -> current
// - unchanged since the kit wrote it, kit has a newer version -> update
// - changed in the app            -> kept (replaced only with --force)
// - not recorded and different    -> kept (replaced only with --force)
// - recorded, no longer in the kit -> removed if unchanged, else kept
//
// AGENTS.md and CODEOWNERS belong to the project. The kit owns only a block
// between start and end markers in them; the rest of the file is never touched.
// In .claude/settings.json the kit owns only the keys that declare its
// marketplace and plugins.
// The workflow is written once per app with its folder filled in.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const PLUGIN_ROOT = path.resolve(__dirname, '..');
const { findProjectRoot, findProjectsBelow } = require(path.join(PLUGIN_ROOT, 'hooks', 'lib', 'project.js'));
const TEMPLATES = path.join(PLUGIN_ROOT, 'templates');
const MANIFEST = 'kit.manifest.json';

function kitVersion() {
  try {
    return JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, 'plugin.json'), 'utf8')).version || 'unknown';
  } catch {
    return 'unknown';
  }
}

// Line endings follow the checkout (core.autocrlf), so they are not a change.
const normalize = (text) => text.replace(/\r\n/g, '\n');
const hash = (text) => crypto.createHash('sha256').update(normalize(text)).digest('hex');
const readTemplate = (name) => normalize(fs.readFileSync(path.join(TEMPLATES, name), 'utf8'));
const toPosix = (value) => value.split(path.sep).join('/');

// The real path, with Windows short names (RUNNER~1) and links resolved, so a
// path from git and a path from the shell compare as the same folder.
function realPath(dir) {
  try {
    return fs.realpathSync.native(dir);
  } catch {
    return path.resolve(dir);
  }
}

function repoRoot(appRoot) {
  try {
    return realPath(execFileSync('git', ['-C', appRoot, 'rev-parse', '--show-toplevel'], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, timeout: 5000,
    }).trim());
  } catch {
    return appRoot;
  }
}

// Where the agents fetch the kit from. `owner/repo` is a GitHub repository, a
// URL is any git host, anything else is a folder on disk.
const DEFAULT_MARKETPLACE = 'Gakinchi/code-apps-kit';

function marketplaceSource(value) {
  if (/^[\w.-]+\/[\w.-]+$/.test(value)) return { source: 'github', repo: value };
  if (/^(?:https?:\/\/|git@)/.test(value)) return { source: 'git', url: value };
  return { source: 'directory', path: path.resolve(value) };
}

// The keys the kit owns in the repository's .claude/settings.json. Claude Code
// reads that file from the folder a session starts in, and GitHub Copilot CLI
// reads the same two keys from it, so one file declares the plugins for both.
function agentSettings(params) {
  return [
    [['extraKnownMarketplaces', 'code-apps-kit'], { source: marketplaceSource(params.marketplace) }],
    [['extraKnownMarketplaces', 'power-platform-skills'], { source: { source: 'github', repo: 'microsoft/power-platform-skills' } }],
    [['enabledPlugins', 'code-apps-kit@code-apps-kit'], true],
    [['enabledPlugins', 'code-apps-preview@power-platform-skills'], true],
  ];
}

// What the kit delivers. `root` says where `path` starts: the app folder or the
// repository root. `marker` makes it a block inside a file the project owns,
// and `keys` makes it a set of keys inside a JSON file the project owns.
function items(params) {
  const appDir = params.appDir;
  const prefix = appDir === '.' ? '' : `/${appDir}`;
  const settings = agentSettings(params);
  return [
    {
      id: 'agent-settings',
      root: 'repo',
      path: '.claude/settings.json',
      keys: settings.map(([key]) => key),
      values: settings.map(([, value]) => value),
    },
    { id: 'eslint-preset', root: 'app', path: 'eslint.code-apps-kit.js', content: () => readTemplate('eslint-code-apps.js') },
    { id: 'build-stamp', root: 'app', path: 'code-apps-kit-stamp.mjs', content: () => readTemplate('code-apps-kit-stamp.mjs') },
    {
      id: 'agents-md',
      root: 'app',
      path: 'AGENTS.md',
      marker: { start: '<!-- code-apps-kit:start -->', end: '<!-- code-apps-kit:end -->' },
      content: () => readTemplate('AGENTS.md'),
    },
    {
      id: 'workflow',
      root: 'repo',
      path: '.github/workflows/code-app.yml',
      // One file for the whole repository: --force never takes over a workflow
      // this app's manifest did not record, since it may be another app's.
      shared: true,
      content: () => readTemplate(path.join('github', 'code-app.yml'))
        .replace(/^(\s*APP_DIR:\s*)\.\s*$/m, `$1${appDir}`),
    },
    {
      id: `codeowners:${appDir}`,
      root: 'repo',
      path: '.github/CODEOWNERS',
      marker: { start: `# code-apps-kit:start ${appDir}`, end: `# code-apps-kit:end ${appDir}` },
      content: () => readTemplate(path.join('github', 'CODEOWNERS'))
        .replaceAll('{{APP_DIR}}', appDir)
        .replaceAll('{{PREFIX}}', prefix)
        .replaceAll('{{OWNER}}', params.owner || '@OWNER'),
    },
  ];
}

function readManifest(appRoot) {
  const file = path.join(appRoot, MANIFEST);
  if (!fs.existsSync(file)) return null;
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`${MANIFEST} must hold a JSON object`);
  return parsed;
}

function escape(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// The block between the markers, markers included, or null.
function findBlock(text, marker) {
  const pattern = new RegExp(`${escape(marker.start)}\\n[\\s\\S]*?${escape(marker.end)}\\n?`);
  const match = pattern.exec(text);
  return match ? { text: match[0], index: match.index } : null;
}

const blockText = (marker, body) => `${marker.start}\n${body.replace(/\n?$/, '\n')}${marker.end}\n`;

const getKey = (object, key) => key.reduce((node, part) => (node && typeof node === 'object' ? node[part] : undefined), object);

function setKey(object, key, value) {
  let node = object;
  for (const part of key.slice(0, -1)) {
    if (!node[part] || typeof node[part] !== 'object' || Array.isArray(node[part])) node[part] = {};
    node = node[part];
  }
  if (value === undefined) delete node[key[key.length - 1]];
  else node[key[key.length - 1]] = value;
}

// The text the kit compares and hashes for one item: the whole file, the
// block between the markers, or the kit's keys in a JSON file. null when the
// file, the block or every key is missing.
function readCurrent(spec, whole) {
  if (whole === null) return { text: null };
  if (spec.marker) {
    const block = findBlock(whole, spec.marker);
    return { text: block ? block.text : null, block };
  }
  if (spec.keys) {
    let parsed;
    try {
      parsed = JSON.parse(whole);
    } catch {
      return { text: whole, unreadable: true };
    }
    const values = spec.keys.map((key) => getKey(parsed, key));
    if (values.every((value) => value === undefined)) return { text: null, parsed };
    return { text: JSON.stringify(values.map((value) => (value === undefined ? null : value))), parsed };
  }
  return { text: whole };
}

function plan(appRoot, options = {}) {
  appRoot = realPath(appRoot);
  if (!fs.existsSync(path.join(appRoot, 'power.config.json'))) {
    const below = findProjectsBelow(appRoot).map((dir) => toPosix(path.relative(appRoot, dir))).sort();
    throw new Error(below.length
      ? `${appRoot} is not a code app folder. Run this from the app folder: ${below.map((dir) => `cd ${dir}`).join(', or ')}.`
      : `${appRoot} has no power.config.json. Run this from the code app folder.`);
  }
  const manifest = readManifest(appRoot);
  const repo = repoRoot(appRoot);
  const params = {
    appDir: toPosix(path.relative(repo, appRoot)) || '.',
    owner: options.owner || manifest?.params?.owner || '@OWNER',
    marketplace: options.marketplace || manifest?.params?.marketplace || DEFAULT_MARKETPLACE,
  };
  const recorded = new Map((manifest?.files || []).map((entry) => [entry.id, entry]));
  const base = (root) => (root === 'repo' ? repo : appRoot);
  const steps = [];

  for (const item of items(params)) {
    const file = path.join(base(item.root), item.path);
    let wanted;
    if (item.keys) wanted = JSON.stringify(item.values);
    else if (item.marker) wanted = blockText(item.marker, item.content());
    else wanted = item.content();
    const whole = fs.existsSync(file) ? normalize(fs.readFileSync(file, 'utf8')) : null;
    const { text: current, block, parsed, unreadable } = readCurrent(item, whole);
    const entry = recorded.get(item.id);
    const step = {
      id: item.id, root: item.root, path: item.path, file, wanted, whole, block, parsed,
      marker: item.marker, keys: item.keys, values: item.values,
    };

    if (unreadable) {
      step.action = 'keep-unmanaged';
      step.note = 'not valid JSON, so the kit cannot add its keys; fix the file and run again';
      steps.push(step);
      continue;
    }
    if (current === null) step.action = 'add';
    else if (current === wanted) step.action = entry && entry.sha256 === hash(wanted) ? 'current' : 'record';
    else if (entry && entry.sha256 === hash(current)) step.action = 'update';
    else if (options.force && (entry || !item.shared)) step.action = 'replace';
    else step.action = entry ? 'keep-changed' : 'keep-unmanaged';
    if (item.shared && step.action === 'keep-unmanaged') {
      step.note = 'the repository has another workflow at this path; with several apps, add a job per app by hand (README, "Several apps in one repository")';
    }
    steps.push(step);
  }

  // Files the kit delivered before and no longer delivers.
  const known = new Set(steps.map((step) => step.id));
  for (const entry of recorded.values()) {
    if (known.has(entry.id)) continue;
    const file = path.join(base(entry.root), entry.path);
    if (!fs.existsSync(file)) continue;
    const whole = normalize(fs.readFileSync(file, 'utf8'));
    const { text: current, block, parsed, unreadable } = readCurrent(entry, whole);
    if (current === null || unreadable) continue;
    const unchanged = hash(current) === entry.sha256;
    steps.push({
      id: entry.id, root: entry.root, path: entry.path, file, whole, block, parsed, marker: entry.marker, keys: entry.keys,
      action: unchanged || options.force ? 'remove' : 'keep-retired',
    });
  }

  return { appRoot, repo, params, version: kitVersion(), manifestVersion: manifest?.kitVersion || null, steps };
}

const LABELS = {
  add: 'add',
  current: 'current',
  record: 'already the kit\'s version, now recorded',
  update: 'update to the kit\'s new version',
  replace: 'replace local changes (--force)',
  'keep-changed': 'changed in this app, kept (use --force to replace)',
  'keep-unmanaged': 'differs from the kit\'s version and was not written by it, kept (use --force to replace)',
  remove: 'no longer in the kit, remove',
  'keep-retired': 'no longer in the kit, changed in this app, kept',
};

const WRITES = new Set(['add', 'record', 'update', 'replace', 'remove']);

function describe(result) {
  const lines = [`Code Apps kit ${result.version} in ${result.appRoot}${result.manifestVersion ? ` (manifest from ${result.manifestVersion})` : ' (no manifest yet)'}`];
  for (const step of result.steps) {
    const where = step.root === 'repo' ? `<repo>/${step.path}` : step.path;
    const part = step.marker ? ' (kit block)' : step.keys ? ' (kit keys)' : '';
    lines.push(`  ${step.action.padEnd(14)} ${where}${part}: ${step.note || LABELS[step.action]}`);
  }
  const pending = result.steps.filter((step) => WRITES.has(step.action) && step.action !== 'record').length;
  lines.push(pending ? `${pending} change(s) to write.` : 'Nothing to change.');
  return lines.join('\n');
}

function writeFile(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function apply(appRoot, options = {}) {
  const result = plan(appRoot, options);
  const files = [];

  for (const step of result.steps) {
    // A function as replacement, so `$` in the content is taken literally.
    if (step.action === 'remove') {
      if (step.keys) {
        const object = step.parsed || {};
        for (const key of step.keys) setKey(object, key, undefined);
        writeFile(step.file, `${JSON.stringify(object, null, 2)}\n`);
      } else if (step.marker) writeFile(step.file, step.whole.replace(step.block.text, () => ''));
      else fs.rmSync(step.file);
      continue;
    }
    if (['add', 'update', 'replace'].includes(step.action)) {
      if (step.keys) {
        // Only the kit's keys change; the rest of the file is the project's.
        const object = step.parsed || {};
        step.keys.forEach((key, index) => setKey(object, key, step.values[index]));
        writeFile(step.file, `${JSON.stringify(object, null, 2)}\n`);
      } else if (!step.marker) writeFile(step.file, step.wanted);
      else if (step.block) writeFile(step.file, step.whole.replace(step.block.text, () => step.wanted));
      else {
        const before = step.whole ? `${step.whole.replace(/\n*$/, '')}\n\n` : '';
        writeFile(step.file, `${before}${step.wanted}`);
      }
    }
    if (step.action.startsWith('keep')) {
      // Keep the hash the kit last wrote, so a later run still sees the change.
      const previous = readManifest(result.appRoot)?.files?.find((entry) => entry.id === step.id);
      if (previous) files.push(previous);
      continue;
    }
    files.push({
      id: step.id,
      root: step.root,
      path: step.path,
      ...(step.marker ? { marker: step.marker } : {}),
      ...(step.keys ? { keys: step.keys } : {}),
      sha256: hash(step.wanted),
    });
  }

  const manifest = {
    $comment: 'Written by the Code Apps kit (kit-init, kit-update). Records the files the kit wrote, so an update can tell them from local changes. Do not edit by hand.',
    kitVersion: result.version,
    params: result.params,
    files,
  };
  writeFile(path.join(result.appRoot, MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`);
  return result;
}

function parseArgs(argv) {
  const options = { command: argv[0] || 'plan' };
  for (let i = 1; i < argv.length; i += 1) {
    if (argv[i] === '--force') options.force = true;
    else if (argv[i] === '--json') options.json = true;
    else if (argv[i] === '--owner') options.owner = argv[(i += 1)];
    else if (argv[i] === '--marketplace') options.marketplace = argv[(i += 1)];
    else throw new Error(`Unknown option ${argv[i]}`);
  }
  return options;
}

function main(argv = process.argv.slice(2), cwd = process.cwd()) {
  try {
    const options = parseArgs(argv);
    if (!['plan', 'apply'].includes(options.command)) throw new Error('Use `plan` or `apply`.');
    // From a subfolder of the app, act on the app, as the kit's hook does.
    const appRoot = findProjectRoot(cwd) || cwd;
    const result = options.command === 'apply' ? apply(appRoot, options) : plan(appRoot, options);
    if (options.json) {
      const steps = result.steps.map(({ id, root, path: file, action }) => ({ id, root, path: file, action }));
      console.log(JSON.stringify({ version: result.version, manifestVersion: result.manifestVersion, params: result.params, steps }, null, 2));
    } else {
      console.log(describe(result));
      if (options.command === 'apply') console.log(`Wrote ${MANIFEST}.`);
    }
    return 0;
  } catch (error) {
    console.error(`[code-apps-kit] ${error.message}`);
    return 1;
  }
}

if (require.main === module) process.exitCode = main();

module.exports = { plan, apply, describe, hash, findBlock, items, main, MANIFEST, WRITES };
