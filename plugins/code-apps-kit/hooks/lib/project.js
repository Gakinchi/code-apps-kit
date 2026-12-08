'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const DEFAULTS = Object.freeze({
  requireGit: true,
  requireFreshBuild: true,
  buildOutput: 'dist/index.html',
  sources: ['src', 'index.html'],
  protectedPaths: ['src/generated', '.power'],
  confirmGlobalInstall: true,
  // Ask before `pa app share`, `pa connection create` and the commands that
  // add, remove or refresh data sources.
  confirmPlatformChanges: true,
  // "repo": the whole repository must be clean. "project": only this app's folder.
  gitScope: 'repo',
  // Environment IDs a developer machine may deploy to. Empty means none:
  // every other environment is deployed by the pipeline.
  allowedEnvironments: [],
  // Files that hold the kit's rules for the app. Editing them needs confirmation.
  guardedFiles: ['kit.config.json', 'kit.manifest.json', 'eslint.code-apps-kit.js', 'code-apps-kit-stamp.mjs'],
  // Deploy only a build stamped with the commit HEAD points at (build-info.json
  // next to buildOutput, written by code-apps-kit-stamp.mjs). Needs requireGit.
  requireBuildStamp: true,
  // Mention it in the deploy prompt when the project's Power Apps CLI is older
  // than the latest release on npm.
  checkCliVersion: true,
});

// A Code App project is a folder with power.config.json (written by `pa app init`).
// Outside such a folder the kit does nothing.
function findProjectRoot(start) {
  let dir = path.resolve(start);
  for (;;) {
    if (fs.existsSync(path.join(dir, 'power.config.json'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

// kit.config.json is optional. A file that exists but cannot be read is an
// error, so that a typo never switches a check off silently.
function loadConfig(root) {
  const file = path.join(root, 'kit.config.json');
  if (!fs.existsSync(file)) return { ...DEFAULTS };
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`kit.config.json is not valid JSON (${error.message})`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('kit.config.json must contain a JSON object');
  }
  return { ...DEFAULTS, ...parsed };
}

function environmentId(root) {
  try {
    const config = JSON.parse(fs.readFileSync(path.join(root, 'power.config.json'), 'utf8'));
    return typeof config.environmentId === 'string' && config.environmentId ? config.environmentId : null;
  } catch {
    return null;
  }
}

const SKIP = new Set(['node_modules', '.git']);
const SKIP_SCAN = new Set(['node_modules', '.git', 'dist', 'build', '.power']);

// Code App projects in subfolders, for a repository that holds several apps.
function findProjectsBelow(dir, depth = 4) {
  const found = [];
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return found;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || SKIP_SCAN.has(entry.name)) continue;
    const child = path.join(dir, entry.name);
    if (fs.existsSync(path.join(child, 'power.config.json'))) found.push(child);
    else if (depth > 1) found.push(...findProjectsBelow(child, depth - 1));
  }
  return found;
}

// Newest modification time under a file or folder, or null when it is missing.
function newestChange(target) {
  let stat;
  try {
    stat = fs.statSync(target);
  } catch {
    return null;
  }
  if (!stat.isDirectory()) return { file: target, mtimeMs: stat.mtimeMs };
  let newest = null;
  for (const entry of fs.readdirSync(target, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue;
    const found = newestChange(path.join(target, entry.name));
    if (found && (!newest || found.mtimeMs > newest.mtimeMs)) newest = found;
  }
  return newest;
}

function git(root, args) {
  return execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    timeout: 5000,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  }).trim();
}

module.exports = { DEFAULTS, findProjectRoot, findProjectsBelow, loadConfig, environmentId, newestChange, git };
