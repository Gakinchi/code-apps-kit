'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const PLUGIN_ROOT = path.resolve(__dirname, '..', '..');
const { evaluate } = require(path.join(PLUGIN_ROOT, 'hooks', 'guard.js'));
const { hostAgent, parseEvent } = require(path.join(PLUGIN_ROOT, 'hooks', 'lib', 'event.js'));
const { isPush, platformCommand, option, globalInstall, leadingCd } = require(path.join(PLUGIN_ROOT, 'hooks', 'lib', 'detect.js'));

const CLAUDE = { CLAUDECODE: '1' };
const COPILOT = { COPILOT_CLI: '1' };

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function touch(file, offsetSeconds) {
  const when = new Date(Date.now() + offsetSeconds * 1000);
  fs.utimesSync(file, when, when);
}

// A build as `npm run build` leaves it: index.html, and the stamp with HEAD.
function build(root, stamp = {}) {
  const output = path.join(root, 'dist', 'index.html');
  write(output, '<!doctype html>');
  touch(output, 60);
  let commit = null;
  try {
    commit = git(root, 'rev-parse', 'HEAD').trim();
  } catch {
    commit = null;
  }
  write(path.join(root, 'dist', 'build-info.json'), JSON.stringify({ commit, dirty: false, ...stamp }));
}

// A Code App project with a pushed commit and a fresh build, unless told otherwise.
function makeProject(t, { withGit = true, built = true, config = {}, cliVersion } = {}) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'code-apps-kit-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, 'app');
  write(path.join(root, 'power.config.json'), JSON.stringify({ environmentId: 'env-123' }));
  write(path.join(root, 'src', 'App.tsx'), 'export const App = () => null;\n');
  write(path.join(root, 'src', 'generated', 'services', 'Service.ts'), '// generated\n');
  write(path.join(root, '.power', 'schemas', 'schema.json'), '{}\n');
  write(path.join(root, '.gitignore'), 'dist\nnode_modules\n');
  if (cliVersion) {
    write(path.join(root, 'node_modules', '@microsoft', 'power-apps-cli', 'package.json'),
      JSON.stringify({ name: '@microsoft/power-apps-cli', version: cliVersion }));
  }
  if (config !== null) {
    write(path.join(root, 'kit.config.json'), JSON.stringify({ allowedEnvironments: ['env-123'], ...config }));
  }
  if (withGit) {
    const remote = path.join(base, 'remote.git');
    git(base, 'init', '-q', '--bare', '-b', 'main', remote);
    git(root, 'init', '-q', '-b', 'main');
    git(root, 'config', 'user.email', 'kit@example.com');
    git(root, 'config', 'user.name', 'Kit Test');
    git(root, 'config', 'commit.gpgsign', 'false');
    git(root, 'add', '-A');
    git(root, 'commit', '-q', '-m', 'init');
    git(root, 'remote', 'add', 'origin', remote);
    git(root, 'push', '-q', '-u', 'origin', 'main');
  }
  if (built) build(root);
  return root;
}

const claudeShell = (command, cwd, tool = 'Bash') => ({
  hook_event_name: 'PreToolUse', tool_name: tool, tool_input: { command }, cwd,
});
const claudeEdit = (file, cwd, tool = 'Edit') => ({
  hook_event_name: 'PreToolUse', tool_name: tool, tool_input: { file_path: file }, cwd,
});
const copilotShell = (command, cwd, tool = 'bash') => ({
  timestamp: 1, cwd, toolName: tool, toolArgs: JSON.stringify({ command }),
});
const copilotEdit = (file, cwd, tool = 'edit') => ({
  timestamp: 1, cwd, toolName: tool, toolArgs: { path: file },
});

const claudeDecision = (output) => output && output.hookSpecificOutput.permissionDecision;
const claudeReason = (output) => output && output.hookSpecificOutput.permissionDecisionReason;

test('host detection', () => {
  assert.equal(hostAgent({ CLAUDECODE: '1' }), 'claude-code');
  assert.equal(hostAgent({ CLAUDE_CODE_ENTRYPOINT: 'cli' }), 'claude-code');
  assert.equal(hostAgent({ COPILOT_CLI: '1' }), 'copilot-cli');
  assert.equal(hostAgent({ COPILOT_AGENT_SESSION_ID: 'x' }), 'copilot-cli');
  assert.equal(hostAgent({}), 'unknown');
});

test('push detection: positives', () => {
  for (const command of [
    'pa app push',
    'npx --no-install pa app push',
    'npx --no-install power-apps push',
    'cd app && npx --no-install pa app push',
    '$PA app push',
    '"$PA" app push',
    '${PA} app push --non-interactive',
    './node_modules/.bin/pa app push',
    '& ".\\node_modules\\.bin\\pa.cmd" app push',
    'npm run build && npx --no-install pa app push',
    'npm run build; npx --no-install pa app push',
    'PA_CLI_SOLUTION_ID=abc pa app push',
  ]) {
    assert.equal(isPush(command), true, command);
  }
});

test('push detection: negatives', () => {
  for (const command of [
    'pa app list',
    'pa app run',
    'git push',
    'git push origin main',
    'git commit -m "run pa app push later"',
    "echo 'pa app push'",
    'echo pa-app-push',
    'grandpa app push',
    'npx --no-install pa app push --help',
    'pa app push -h',
    'npm run build',
  ]) {
    assert.equal(isPush(command), false, command);
  }
});

test('global install detection', () => {
  assert.equal(globalInstall('npm install -g @microsoft/power-apps-cli'), 'npm');
  assert.equal(globalInstall('npm i --global typescript'), 'npm');
  assert.equal(globalInstall('npm.cmd install -g x'), 'npm');
  assert.equal(globalInstall('pnpm add -g x'), 'pnpm');
  assert.equal(globalInstall('yarn global add x'), 'yarn');
  assert.equal(globalInstall('node -v && winget install OpenJS.NodeJS.LTS'), 'winget');
  assert.equal(globalInstall('npm install'), null);
  assert.equal(globalInstall('npm install eslint --save-dev'), null);
  assert.equal(globalInstall('npm run build'), null);
  assert.equal(globalInstall('echo "npm install -g x"'), null);
});

test('leading cd is resolved', () => {
  assert.equal(leadingCd('cd app && pa app push'), 'app');
  assert.equal(leadingCd('cd "my app" && pa app push'), 'my app');
  assert.equal(leadingCd("Set-Location 'my app'; pa app push"), 'my app');
  assert.equal(leadingCd('pa app push'), null);
});

test('payload parsing covers both hosts', () => {
  const claude = parseEvent(claudeShell('ls', '/x', 'PowerShell'), CLAUDE);
  assert.deepEqual(
    { kind: claude.kind, shell: claude.shell, native: claude.native, host: claude.host },
    { kind: 'shell', shell: 'powershell', native: false, host: 'claude-code' },
  );
  const copilot = parseEvent(copilotShell('ls', '/x'), COPILOT);
  assert.deepEqual(
    { kind: copilot.kind, shell: copilot.shell, native: copilot.native, command: copilot.command },
    { kind: 'shell', shell: 'bash', native: true, command: 'ls' },
  );
  assert.equal(parseEvent({ toolName: 'bash', toolArgs: { command: 'ls' }, cwd: '/x' }, COPILOT).command, 'ls');
  assert.equal(parseEvent(copilotEdit('/x/a.ts', '/x', 'create'), COPILOT).kind, 'edit');
  assert.equal(parseEvent(claudeEdit('/x/a.ts', '/x', 'Write'), CLAUDE).filePath, '/x/a.ts');
});

test('payloads the guard does not understand are ignored', () => {
  assert.equal(parseEvent(null, CLAUDE), null);
  assert.equal(parseEvent({}, CLAUDE), null);
  assert.equal(parseEvent({ tool_name: 'Read', tool_input: { file_path: '/x' } }, CLAUDE), null);
  assert.equal(parseEvent({ tool_name: 'Bash', tool_input: {} }, CLAUDE), null);
  assert.equal(parseEvent({ toolName: 'bash', toolArgs: '{not json' }, COPILOT), null);
});

test('Copilot answers only its native event', () => {
  // Copilot can also deliver a Claude-shaped event for PascalCase hook files.
  assert.equal(parseEvent(claudeShell('pa app push', '/x'), COPILOT), null);
});

test('outside a Code App project nothing is decided', (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'code-apps-kit-none-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  assert.equal(evaluate(claudeShell('pa app push', dir), CLAUDE), null);
  assert.equal(evaluate(claudeShell('npm install -g x', dir), CLAUDE), null);
  assert.equal(evaluate(claudeEdit(path.join(dir, 'src', 'generated', 'a.ts'), dir), CLAUDE), null);
});

test('rule 1: a clean, built, pushed project still asks before deploy', (t) => {
  const root = makeProject(t);
  const claude = evaluate(claudeShell('npx --no-install pa app push', root), CLAUDE);
  assert.equal(claudeDecision(claude), 'ask');
  assert.match(claudeReason(claude), /env-123/);
  assert.equal(claude.hookSpecificOutput.hookEventName, 'PreToolUse');

  const copilot = evaluate(copilotShell('npx --no-install pa app push', root), COPILOT);
  assert.equal(copilot.permissionDecision, 'ask');
  assert.match(copilot.permissionDecisionReason, /env-123/);
  assert.equal(copilot.hookSpecificOutput, undefined);

  const powershell = evaluate(copilotShell('npx --no-install pa app push', root, 'powershell'), COPILOT);
  assert.equal(powershell.permissionDecision, 'ask');
});

test('build stamp: the deploy prompt names the commit', (t) => {
  const root = makeProject(t);
  const short = git(root, 'rev-parse', '--short', 'HEAD').trim();
  const output = evaluate(claudeShell('pa app push', root), CLAUDE);
  assert.equal(claudeDecision(output), 'ask');
  assert.match(claudeReason(output), new RegExp(`from commit ${short} to environment env-123`));
});

test('build stamp: a missing, unreadable, dirty or older stamp denies the deploy', (t) => {
  const missing = makeProject(t);
  fs.rmSync(path.join(missing, 'dist', 'build-info.json'));
  const noStamp = evaluate(claudeShell('pa app push', missing), CLAUDE);
  assert.equal(claudeDecision(noStamp), 'deny');
  assert.match(claudeReason(noStamp), /code-apps-kit-stamp\.mjs/);

  const broken = makeProject(t);
  write(path.join(broken, 'dist', 'build-info.json'), '{not json');
  assert.match(claudeReason(evaluate(claudeShell('pa app push', broken), CLAUDE)), /cannot be read/);

  const dirty = makeProject(t, { built: false });
  build(dirty, { dirty: true });
  assert.match(claudeReason(evaluate(claudeShell('pa app push', dirty), CLAUDE)), /uncommitted changes/);

  const beforeFirst = makeProject(t, { built: false });
  build(beforeFirst, { commit: null });
  assert.match(claudeReason(evaluate(claudeShell('pa app push', beforeFirst), CLAUDE)), /before the first commit/);

  // Built, then a new commit pushed without building again. The build output
  // is still newer than src/, so only the stamp catches it.
  const older = makeProject(t);
  write(path.join(older, 'README.md'), 'changed\n');
  git(older, 'add', 'README.md');
  git(older, 'commit', '-q', '-m', 'second');
  git(older, 'push', '-q');
  const stale = evaluate(claudeShell('pa app push', older), CLAUDE);
  assert.equal(claudeDecision(stale), 'deny');
  assert.match(claudeReason(stale), /was made from commit [0-9a-f]{7}, but HEAD is [0-9a-f]{7}/);
});

test('build stamp: can be switched off, and is not needed without git', (t) => {
  const off = makeProject(t, { config: { requireBuildStamp: false } });
  fs.rmSync(path.join(off, 'dist', 'build-info.json'));
  const output = evaluate(claudeShell('pa app push', off), CLAUDE);
  assert.equal(claudeDecision(output), 'ask');
  assert.doesNotMatch(claudeReason(output), /from commit/);

  const noGit = makeProject(t, { withGit: false, config: { requireGit: false } });
  fs.rmSync(path.join(noGit, 'dist', 'build-info.json'));
  assert.equal(claudeDecision(evaluate(claudeShell('pa app push', noGit), CLAUDE)), 'ask');
});

test('build stamp: the stamp script writes build-info.json and the meta tag', (t) => {
  const script = path.join(PLUGIN_ROOT, 'templates', 'code-apps-kit-stamp.mjs');
  const run = (cwd) => spawnSync(process.execPath, [script], { cwd, encoding: 'utf8' });
  const root = makeProject(t, { built: false });
  const head = git(root, 'rev-parse', 'HEAD').trim();
  write(path.join(root, 'dist', 'index.html'), '<!doctype html><html><head><title>x</title></head><body></body></html>');

  const clean = run(root);
  assert.equal(clean.status, 0, clean.stderr);
  const info = JSON.parse(fs.readFileSync(path.join(root, 'dist', 'build-info.json'), 'utf8'));
  assert.equal(info.commit, head);
  assert.equal(info.dirty, false);
  const html = fs.readFileSync(path.join(root, 'dist', 'index.html'), 'utf8');
  assert.match(html, new RegExp(`<meta name="code-app-build" content="${head.slice(0, 7)}">`));
  touch(path.join(root, 'dist', 'index.html'), 60);
  assert.equal(claudeDecision(evaluate(claudeShell('pa app push', root), CLAUDE)), 'ask');

  // Stamping again replaces the tag instead of adding a second one.
  write(path.join(root, 'src', 'App.tsx'), 'export const App = () => 1;\n');
  const second = run(root);
  assert.match(second.stdout, /cannot be deployed/);
  const again = fs.readFileSync(path.join(root, 'dist', 'index.html'), 'utf8');
  assert.equal(again.match(/code-app-build/g).length, 1);
  assert.match(again, /-dirty">/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'dist', 'build-info.json'), 'utf8')).dirty, true);

  // No build output: the script fails, so the build script fails.
  fs.rmSync(path.join(root, 'dist'), { recursive: true });
  assert.notEqual(run(root).status, 0);

  // Outside git the stamp says so.
  const plain = makeProject(t, { withGit: false, built: false });
  write(path.join(plain, 'dist', 'index.html'), '<html><head></head></html>');
  assert.equal(run(plain).status, 0);
  assert.equal(JSON.parse(fs.readFileSync(path.join(plain, 'dist', 'build-info.json'), 'utf8')).commit, null);
});

test('build stamp: the stamp script is a guarded file', (t) => {
  const root = makeProject(t);
  assert.equal(claudeDecision(evaluate(claudeEdit(path.join(root, 'code-apps-kit-stamp.mjs'), root), CLAUDE)), 'ask');
});

test('CLI version: an older Power Apps CLI is named in the deploy prompt', (t) => {
  const root = makeProject(t, { cliVersion: '1.4.1' });
  const env = { ...CLAUDE, CODE_APPS_KIT_CLI_LATEST: '1.4.2' };
  const claude = evaluate(claudeShell('npx --no-install pa app push', root), env);
  assert.equal(claudeDecision(claude), 'ask');
  assert.match(claudeReason(claude), /Power Apps CLI 1\.4\.1, and 1\.4\.2 is the latest/);
  assert.match(claudeReason(claude), /npm install @microsoft\/power-apps-cli@1\.4\.2/);

  const copilot = evaluate(copilotShell('npx --no-install pa app push', root),
    { ...COPILOT, CODE_APPS_KIT_CLI_LATEST: '1.4.2' });
  assert.equal(copilot.permissionDecision, 'ask');
  assert.match(copilot.permissionDecisionReason, /1\.4\.2 is the latest/);
});

test('CLI version: no note when current, unknown, switched off or not installed', (t) => {
  const current = makeProject(t, { cliVersion: '1.4.2' });
  const latest = { ...CLAUDE, CODE_APPS_KIT_CLI_LATEST: '1.4.2' };
  assert.doesNotMatch(claudeReason(evaluate(claudeShell('pa app push', current), latest)), /latest on npm/);

  const newer = makeProject(t, { cliVersion: '1.5.0-beta.1' });
  assert.doesNotMatch(claudeReason(evaluate(claudeShell('pa app push', newer), latest)), /latest on npm/);

  const old = makeProject(t, { cliVersion: '1.4.1' });
  const offline = { ...CLAUDE, CODE_APPS_KIT_CLI_LATEST: 'off' };
  assert.equal(claudeDecision(evaluate(claudeShell('pa app push', old), offline)), 'ask');
  assert.doesNotMatch(claudeReason(evaluate(claudeShell('pa app push', old), offline)), /latest on npm/);
  const garbage = { ...CLAUDE, CODE_APPS_KIT_CLI_LATEST: 'not-a-version' };
  assert.doesNotMatch(claudeReason(evaluate(claudeShell('pa app push', old), garbage)), /latest on npm/);

  const disabled = makeProject(t, { cliVersion: '1.4.1', config: { checkCliVersion: false } });
  assert.doesNotMatch(claudeReason(evaluate(claudeShell('pa app push', disabled), latest)), /latest on npm/);

  const missing = makeProject(t);
  assert.doesNotMatch(claudeReason(evaluate(claudeShell('pa app push', missing), latest)), /latest on npm/);
});

test('CLI version: comparison and lookup in a parent folder', (t) => {
  const { isOlder, installedVersion } = require(path.join(PLUGIN_ROOT, 'hooks', 'lib', 'cli-version.js'));
  assert.equal(isOlder('1.4.1', '1.4.2'), true);
  assert.equal(isOlder('1.4.9', '1.10.0'), true);
  assert.equal(isOlder('1.5.0-beta.1', '1.5.0'), true);
  assert.equal(isOlder('1.5.0', '1.5.0'), false);
  assert.equal(isOlder('2.0.0', '1.9.9'), false);
  assert.equal(isOlder('latest', '1.0.0'), false);

  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'code-apps-kit-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  write(path.join(base, 'node_modules', '@microsoft', 'power-apps-cli', 'package.json'), '{"version":"1.3.0"}');
  write(path.join(base, 'apps', 'orders', 'power.config.json'), '{}');
  assert.equal(installedVersion(path.join(base, 'apps', 'orders')), '1.3.0');
});

test('CLI version: a failed lookup never blocks the deploy', (t) => {
  const root = makeProject(t, { cliVersion: '1.4.1' });
  const { latestVersion } = require(path.join(PLUGIN_ROOT, 'hooks', 'lib', 'cli-version.js'));
  // A command that does not exist stands in for an unreachable npm. A clock a
  // year ahead makes any cached answer stale.
  const later = Date.now() + 365 * 24 * 3600 * 1000;
  assert.equal(latestVersion({ ...CLAUDE }, later, 'code-apps-kit-no-such-npm'), null);
  // A cached answer stamped in the future is not trusted.
  const cache = path.join(os.tmpdir(), 'code-apps-kit', 'power-apps-cli-latest.json');
  const saved = fs.existsSync(cache) ? fs.readFileSync(cache) : null;
  t.after(() => (saved ? fs.writeFileSync(cache, saved) : fs.rmSync(cache, { force: true })));
  write(cache, JSON.stringify({ version: '9.9.9', checkedAt: later }));
  assert.equal(latestVersion({ ...CLAUDE }, Date.now(), 'code-apps-kit-no-such-npm'), null);
  const output = evaluate(claudeShell('pa app push', root), CLAUDE);
  assert.equal(claudeDecision(output), 'ask');
});

test('rule 1: the project is found through a leading cd', (t) => {
  const root = makeProject(t);
  const parent = path.dirname(root);
  const output = evaluate(claudeShell('cd app && npx --no-install pa app push', parent), CLAUDE);
  assert.equal(claudeDecision(output), 'ask');
});

test('rule 2: deploy is denied without a build', (t) => {
  const root = makeProject(t, { built: false });
  const output = evaluate(claudeShell('pa app push', root), CLAUDE);
  assert.equal(claudeDecision(output), 'deny');
  assert.match(claudeReason(output), /npm run build/);
});

test('rule 2: deploy is denied when a source file is newer than the build', (t) => {
  const root = makeProject(t);
  touch(path.join(root, 'src', 'App.tsx'), 600);
  const output = evaluate(claudeShell('pa app push', root), CLAUDE);
  assert.equal(claudeDecision(output), 'deny');
  assert.match(claudeReason(output), /src\/App\.tsx changed after the last build/);
});

test('rule 3: deploy is denied with uncommitted changes', (t) => {
  const root = makeProject(t);
  write(path.join(root, 'notes.md'), 'draft\n');
  const output = evaluate(copilotShell('pa app push', root), COPILOT);
  assert.equal(output.permissionDecision, 'deny');
  assert.match(output.permissionDecisionReason, /uncommitted/);
});

test('rule 3: deploy is denied with unpushed commits', (t) => {
  const root = makeProject(t);
  write(path.join(root, 'notes.md'), 'draft\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'local only');
  const output = evaluate(claudeShell('pa app push', root), CLAUDE);
  assert.equal(claudeDecision(output), 'deny');
  assert.match(claudeReason(output), /1 commit\(s\) are not pushed/);
});

test('rule 3: deploy is denied when the branch has no upstream', (t) => {
  const root = makeProject(t);
  git(root, 'checkout', '-q', '-b', 'feature');
  const output = evaluate(claudeShell('pa app push', root), CLAUDE);
  assert.equal(claudeDecision(output), 'deny');
  assert.match(claudeReason(output), /no upstream/);
});

test('rule 3: a project outside git is denied unless the check is switched off', (t) => {
  const root = makeProject(t, { withGit: false });
  const denied = evaluate(claudeShell('pa app push', root), CLAUDE);
  assert.equal(claudeDecision(denied), 'deny');
  assert.match(claudeReason(denied), /not a git repository/);

  write(path.join(root, 'kit.config.json'), JSON.stringify({ allowedEnvironments: ['env-123'], requireGit: false }));
  const asked = evaluate(claudeShell('pa app push', root), CLAUDE);
  assert.equal(claudeDecision(asked), 'ask');
});

test('a broken kit.config.json denies the deploy instead of skipping checks', (t) => {
  const root = makeProject(t, { withGit: false });
  write(path.join(root, 'kit.config.json'), '{ "requireGit": false,');
  const output = evaluate(claudeShell('pa app push', root), CLAUDE);
  assert.equal(claudeDecision(output), 'deny');
  assert.match(claudeReason(output), /kit\.config\.json is not valid JSON/);
});

test('rule 4: generated files cannot be edited', (t) => {
  const root = makeProject(t);
  const generated = path.join(root, 'src', 'generated', 'services', 'Service.ts');

  const claude = evaluate(claudeEdit(generated, root), CLAUDE);
  assert.equal(claudeDecision(claude), 'deny');
  assert.match(claudeReason(claude), /src\/generated\/services\/Service\.ts/);

  assert.equal(claudeDecision(evaluate(claudeEdit(generated, root, 'Write'), CLAUDE)), 'deny');
  assert.equal(claudeDecision(evaluate(claudeEdit('src/generated/new.ts', root, 'Write'), CLAUDE)), 'deny');
  assert.equal(
    claudeDecision(evaluate(claudeEdit(path.join(root, '.power', 'schemas', 'schema.json'), root), CLAUDE)),
    'deny',
  );

  assert.equal(evaluate(copilotEdit(generated, root), COPILOT).permissionDecision, 'deny');
  assert.equal(evaluate(copilotEdit(generated, root, 'create'), COPILOT).permissionDecision, 'deny');
});

test('rule 4: other files can be edited', (t) => {
  const root = makeProject(t);
  assert.equal(evaluate(claudeEdit(path.join(root, 'src', 'App.tsx'), root), CLAUDE), null);
  assert.equal(evaluate(claudeEdit(path.join(root, 'src', 'generatedThing.ts'), root), CLAUDE), null);
  assert.equal(evaluate(copilotEdit(path.join(root, 'README.md'), root), COPILOT), null);
});

test('rule 5: a global install asks inside a Code App project', (t) => {
  const root = makeProject(t);
  const output = evaluate(claudeShell('npm install -g @microsoft/power-apps-cli', root), CLAUDE);
  assert.equal(claudeDecision(output), 'ask');
  assert.match(claudeReason(output), /machine-wide/);
  assert.equal(evaluate(claudeShell('npm install', root), CLAUDE), null);
});

test('platform changes: detection', () => {
  const cases = [
    ['npx --no-install pa app share --principal 1111-2222 --access edit', 'pa app share'],
    ['pa connection create --connector shared_office365', 'pa connection create'],
    ['npx --no-install pa app add data-source --connector dataverse --table account', 'pa app add data-source'],
    ['pa app add dataverse-api --api-name dept_CloseCase', 'pa app add dataverse-api'],
    ['pa app add flow --flow-id abc', 'pa app add flow'],
    ['pa app remove data-source --connector dataverse --name accounts --force', 'pa app remove data-source'],
    ['pa app remove flow --flow-name Approvals', 'pa app remove flow'],
    ['cd app && npx --no-install pa app refresh data-source', 'pa app refresh data-source'],
    ['& ".\\node_modules\\.bin\\pa.cmd" app share --principal a@b.no', 'pa app share'],
  ];
  for (const [command, name] of cases) {
    const found = platformCommand(command);
    assert.ok(found, command);
    assert.equal(found.name, name, command);
  }
  for (const command of [
    'pa app list',
    'pa connection list --json',
    'pa connector list --search teams',
    'pa app add data-source --help',
    'pa app share -h',
    'pa app list-flows',
    'pa app find-dataverse-api --search Close',
    'git commit -m "run pa app share later"',
    'echo "pa connection create"',
  ]) {
    assert.equal(platformCommand(command), null, command);
  }
});

test('platform changes: the options reach the prompt', () => {
  const found = platformCommand('pa app add data-source --connector "SharePoint" --connection-id c-1 --table "Risk register"');
  assert.deepEqual(option(found.args, 'table'), ['Risk register']);
  assert.deepEqual(option(found.args, 'connector'), ['SharePoint']);
  assert.deepEqual(option('--table=a --table b', 'table'), ['a', 'b']);
});

test('platform changes: sharing, connections and data sources ask inside a Code App project', (t) => {
  const root = makeProject(t, { withGit: false, built: false });

  const share = evaluate(claudeShell('npx --no-install pa app share --principal 1111-2222 --access edit', root), CLAUDE);
  assert.equal(claudeDecision(share), 'ask');
  assert.match(claudeReason(share), /gives 1111-2222 edit access/);

  const connection = evaluate(copilotShell('pa connection create --connector shared_office365', root), COPILOT);
  assert.equal(connection.permissionDecision, 'ask');
  assert.match(connection.permissionDecisionReason, /creates a connection.*shared_office365/);

  const add = evaluate(claudeShell('pa app add data-source --connector dataverse --table account', root), CLAUDE);
  assert.equal(claudeDecision(add), 'ask');
  assert.match(claudeReason(add), /connector dataverse, table account/);
  assert.match(claudeReason(add), /declare the operations/);

  const refresh = evaluate(claudeShell('pa app refresh data-source --name accounts', root), CLAUDE);
  assert.equal(claudeDecision(refresh), 'ask');
  assert.match(claudeReason(refresh), /does not run the connector-policy check/);

  const remove = evaluate(claudeShell('pa app remove data-source --connector dataverse --name accounts --force', root, 'PowerShell'), CLAUDE);
  assert.equal(claudeDecision(remove), 'ask');
});

test('platform changes: outside a project, with --help and when switched off, nothing is asked', (t) => {
  const outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'code-apps-kit-outside-')));
  t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
  assert.equal(evaluate(claudeShell('pa app share --principal x', outside), CLAUDE), null);

  const root = makeProject(t, { withGit: false, built: false });
  assert.equal(evaluate(claudeShell('pa app share --help', root), CLAUDE), null);

  const off = makeProject(t, { withGit: false, built: false, config: { confirmPlatformChanges: false } });
  assert.equal(evaluate(claudeShell('pa app share --principal x', off), CLAUDE), null);
});

test('platform changes: a broken kit.config.json keeps the prompt', (t) => {
  const root = makeProject(t, { withGit: false, built: false });
  fs.writeFileSync(path.join(root, 'kit.config.json'), '{ broken');
  assert.equal(claudeDecision(evaluate(claudeShell('pa app share --principal x', root), CLAUDE)), 'ask');
});

test('other commands in a Code App project are left alone', (t) => {
  const root = makeProject(t);
  for (const command of ['npm run build', 'npx --no-install pa app run', 'git push', 'git status', 'pa app list', 'pa connection list']) {
    assert.equal(evaluate(claudeShell(command, root), CLAUDE), null, command);
  }
});

test('environments: a developer machine deploys only to listed environments', (t) => {
  const other = makeProject(t, { config: { allowedEnvironments: ['env-dev'] } });
  const denied = evaluate(claudeShell('pa app push', other), CLAUDE);
  assert.equal(claudeDecision(denied), 'deny');
  assert.match(claudeReason(denied), /environment env-123 is not listed in "allowedEnvironments"/);

  const copilot = evaluate(copilotShell('pa app push', other), COPILOT);
  assert.equal(copilot.permissionDecision, 'deny');

  const several = makeProject(t, { config: { allowedEnvironments: ['env-dev', 'ENV-123'] } });
  assert.equal(claudeDecision(evaluate(claudeShell('pa app push', several), CLAUDE)), 'ask');
});

test('environments: no list means no local deploy', (t) => {
  const noConfig = makeProject(t, { config: null });
  const output = evaluate(claudeShell('pa app push', noConfig), CLAUDE);
  assert.equal(claudeDecision(output), 'deny');
  assert.match(claudeReason(output), /allowedEnvironments/);

  const empty = makeProject(t, { config: { allowedEnvironments: [] } });
  assert.equal(claudeDecision(evaluate(claudeShell('pa app push', empty), CLAUDE)), 'deny');

  const wrongType = makeProject(t, { config: { allowedEnvironments: 'env-123' } });
  assert.equal(claudeDecision(evaluate(claudeShell('pa app push', wrongType), CLAUDE)), 'deny');
});

test('environments: a project without an environment ID cannot be deployed', (t) => {
  const root = makeProject(t);
  write(path.join(root, 'power.config.json'), JSON.stringify({ appDisplayName: 'x' }));
  const output = evaluate(claudeShell('pa app push', root), CLAUDE);
  assert.equal(claudeDecision(output), 'deny');
  assert.match(claudeReason(output), /no environmentId/);
});

test('service principal: the agent cannot switch the CLI to service principal sign-in', (t) => {
  const root = makeProject(t);
  for (const command of [
    'export PA_CLI_USE_SP_AUTH=true && npx --no-install pa app push --non-interactive',
    'PA_CLI_USE_SP_AUTH=true npx --no-install pa app push',
    'export PA_CLI_SP_CLIENT_SECRET="abc"',
    'setx PA_CLI_USE_SP_AUTH true',
  ]) {
    const output = evaluate(claudeShell(command, root), CLAUDE);
    assert.equal(claudeDecision(output), 'deny', command);
    assert.match(claudeReason(output), /service principal/, command);
  }

  const powershell = evaluate(copilotShell('$env:PA_CLI_SP_CLIENT_SECRET = "abc"', root, 'powershell'), COPILOT);
  assert.equal(powershell.permissionDecision, 'deny');

  // Reading or mentioning the variables is not setting them.
  assert.equal(evaluate(claudeShell('echo $PA_CLI_SP_CLIENT_ID', root), CLAUDE), null);
  assert.equal(evaluate(claudeShell('grep -r PA_CLI_USE_SP_AUTH .github', root), CLAUDE), null);
});

test('service principal: a session that inherited the variables cannot deploy', (t) => {
  const root = makeProject(t);
  const output = evaluate(claudeShell('pa app push', root), { ...CLAUDE, PA_CLI_USE_SP_AUTH: 'true' });
  assert.equal(claudeDecision(output), 'deny');
  assert.match(claudeReason(output), /service principal/);
});

test('guarded files: changing the kit settings needs confirmation', (t) => {
  const root = makeProject(t);
  const config = evaluate(claudeEdit(path.join(root, 'kit.config.json'), root), CLAUDE);
  assert.equal(claudeDecision(config), 'ask');
  assert.match(claudeReason(config), /kit\.config\.json holds the kit's rules/);

  assert.equal(claudeDecision(evaluate(claudeEdit('eslint.code-apps-kit.js', root, 'Write'), CLAUDE)), 'ask');
  assert.equal(evaluate(copilotEdit(path.join(root, 'kit.config.json'), root), COPILOT).permissionDecision, 'ask');
  assert.equal(evaluate(claudeEdit(path.join(root, 'eslint.config.js'), root), CLAUDE), null);
});

test('guarded files: a broken kit.config.json can still be fixed', (t) => {
  const root = makeProject(t);
  write(path.join(root, 'kit.config.json'), '{ broken');
  assert.equal(claudeDecision(evaluate(claudeEdit(path.join(root, 'kit.config.json'), root), CLAUDE)), 'ask');
  assert.equal(evaluate(claudeEdit(path.join(root, 'src', 'App.tsx'), root), CLAUDE), null);
  const generated = evaluate(claudeEdit(path.join(root, 'src', 'generated', 'services', 'Service.ts'), root), CLAUDE);
  assert.equal(claudeDecision(generated), 'deny');
});

test('apps in subfolders: service principal variables are blocked from the repository root', (t) => {
  const repo = makeMonorepo(t);
  const output = evaluate(claudeShell('export PA_CLI_USE_SP_AUTH=true', repo), CLAUDE);
  assert.equal(claudeDecision(output), 'deny');
});

// One repository with two Code Apps in subfolders, both built and pushed.
function makeMonorepo(t, { ordersConfig } = {}) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'code-apps-kit-mono-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const repo = path.join(base, 'repo');
  for (const name of ['orders', 'stock']) {
    const app = path.join(repo, 'apps', name);
    write(path.join(app, 'power.config.json'), JSON.stringify({ environmentId: `env-${name}` }));
    write(path.join(app, 'src', 'App.tsx'), 'export const App = () => null;\n');
    write(path.join(app, 'src', 'generated', 'Service.ts'), '// generated\n');
    write(path.join(app, 'kit.config.json'), JSON.stringify({
      allowedEnvironments: [`env-${name}`],
      ...(name === 'orders' ? ordersConfig : {}),
    }));
  }
  write(path.join(repo, '.gitignore'), 'dist\n');
  const remote = path.join(base, 'remote.git');
  git(base, 'init', '-q', '--bare', '-b', 'main', remote);
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.email', 'kit@example.com');
  git(repo, 'config', 'user.name', 'Kit Test');
  git(repo, 'config', 'commit.gpgsign', 'false');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'init');
  git(repo, 'remote', 'add', 'origin', remote);
  git(repo, 'push', '-q', '-u', 'origin', 'main');
  build(path.join(repo, 'apps', 'orders'));
  build(path.join(repo, 'apps', 'stock'));
  return repo;
}

test('apps in subfolders: the app folder decides which project is checked', (t) => {
  const repo = makeMonorepo(t);
  const orders = path.join(repo, 'apps', 'orders');

  const fromApp = evaluate(claudeShell('npx --no-install pa app push', orders), CLAUDE);
  assert.equal(claudeDecision(fromApp), 'ask');
  assert.match(claudeReason(fromApp), /env-orders/);

  const withCd = evaluate(claudeShell('cd apps/stock && npx --no-install pa app push', repo), CLAUDE);
  assert.equal(claudeDecision(withCd), 'ask');
  assert.match(claudeReason(withCd), /env-stock/);

  const subshell = evaluate(claudeShell('(cd apps/orders && npx --no-install pa app push)', repo), CLAUDE);
  assert.equal(claudeDecision(subshell), 'ask');
  assert.match(claudeReason(subshell), /env-orders/);

  const sibling = evaluate(claudeShell('cd ../stock && npx --no-install pa app push', orders), CLAUDE);
  assert.match(claudeReason(sibling), /env-stock/);
});

test('apps in subfolders: a deploy from the repository root is denied, not skipped', (t) => {
  const repo = makeMonorepo(t);
  const output = evaluate(claudeShell('npx --no-install pa app push', repo), CLAUDE);
  assert.equal(claudeDecision(output), 'deny');
  assert.match(claudeReason(output), /apps\/orders, apps\/stock/);

  const copilot = evaluate(copilotShell('npx --no-install pa app push', repo), COPILOT);
  assert.equal(copilot.permissionDecision, 'deny');
});

test('apps in subfolders: each app is checked on its own build', (t) => {
  const repo = makeMonorepo(t);
  touch(path.join(repo, 'apps', 'stock', 'src', 'App.tsx'), 600);
  const stock = evaluate(claudeShell('pa app push', path.join(repo, 'apps', 'stock')), CLAUDE);
  const orders = evaluate(claudeShell('pa app push', path.join(repo, 'apps', 'orders')), CLAUDE);
  assert.equal(claudeDecision(stock), 'deny');
  assert.equal(claudeDecision(orders), 'ask');
});

test('apps in subfolders: generated files are protected from the repository root', (t) => {
  const repo = makeMonorepo(t);
  const generated = evaluate(claudeEdit('apps/orders/src/generated/Service.ts', repo), CLAUDE);
  assert.equal(claudeDecision(generated), 'deny');
  assert.equal(evaluate(claudeEdit('apps/orders/src/App.tsx', repo), CLAUDE), null);
  assert.equal(evaluate(claudeEdit('README.md', repo), CLAUDE), null);
});

test('apps in subfolders: gitScope decides whether a sibling app blocks the deploy', (t) => {
  const strict = makeMonorepo(t);
  write(path.join(strict, 'apps', 'stock', 'src', 'New.tsx'), 'export {}\n');
  const blocked = evaluate(claudeShell('pa app push', path.join(strict, 'apps', 'orders')), CLAUDE);
  assert.equal(claudeDecision(blocked), 'deny');
  assert.match(claudeReason(blocked), /in the repository/);

  const scoped = makeMonorepo(t, { ordersConfig: { gitScope: 'project' } });
  const scopedOrders = path.join(scoped, 'apps', 'orders');
  write(path.join(scoped, 'apps', 'stock', 'src', 'New.tsx'), 'export {}\n');
  assert.equal(claudeDecision(evaluate(claudeShell('pa app push', scopedOrders), CLAUDE)), 'ask');

  write(path.join(scopedOrders, 'notes.md'), 'draft\n');
  const own = evaluate(claudeShell('pa app push', scopedOrders), CLAUDE);
  assert.equal(claudeDecision(own), 'deny');
  assert.match(claudeReason(own), /in this app folder/);
});

test('hook files: both hosts start the same launcher', () => {
  const read = (file) => JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, file), 'utf8'));
  const claude = read('hooks/hooks.json');
  const copilotRoot = read('hooks.json');
  const copilotPortable = read('com.github.copilot/hooks/hooks.json');

  assert.deepEqual(copilotRoot, copilotPortable);
  // Claude Code warns about unknown top-level keys in a plugin's hooks.json.
  assert.deepEqual(Object.keys(claude).sort(), ['description', 'hooks']);
  assert.equal(copilotRoot.version, 1);
  assert.equal(
    claude.hooks.PreToolUse[0].hooks[0].command,
    copilotRoot.hooks.preToolUse[0].command,
  );
});

test('manifests: the three copies agree', () => {
  const read = (file) => JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, file), 'utf8'));
  const claude = read('.claude-plugin/plugin.json');
  const { $schema, ...copilot } = read('plugin.json');
  assert.deepEqual(read('.plugin/plugin.json'), claude);
  assert.deepEqual(copilot, claude);
  assert.ok($schema);
});

// Runs the exact command string from hooks.json through the platform shell.
function runLauncher(input, env) {
  const { command } = JSON.parse(
    fs.readFileSync(path.join(PLUGIN_ROOT, 'hooks', 'hooks.json'), 'utf8'),
  ).hooks.PreToolUse[0].hooks[0];
  const clean = { ...process.env };
  for (const key of ['PLUGIN_ROOT', 'CLAUDE_PLUGIN_ROOT', 'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'COPILOT_CLI', 'COPILOT_AGENT_SESSION_ID']) {
    delete clean[key];
  }
  return spawnSync(command, { shell: true, input, encoding: 'utf8', env: { ...clean, ...env } });
}

test('launcher: denies through stdout and exits 0', (t) => {
  const root = makeProject(t, { built: false });
  const result = runLauncher(
    JSON.stringify(claudeShell('pa app push', root)),
    { CLAUDE_PLUGIN_ROOT: PLUGIN_ROOT, CLAUDECODE: '1' },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).hookSpecificOutput.permissionDecision, 'deny');
});

test('launcher: Copilot plugin root variable works', (t) => {
  const root = makeProject(t, { built: false });
  const result = runLauncher(
    JSON.stringify(copilotShell('pa app push', root)),
    { PLUGIN_ROOT: PLUGIN_ROOT, COPILOT_CLI: '1' },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).permissionDecision, 'deny');
});

test('launcher: bad input and a missing plugin root never block', () => {
  for (const input of ['', 'not json', '[]', '{"tool_name":"Bash"}']) {
    const result = runLauncher(input, { CLAUDE_PLUGIN_ROOT: PLUGIN_ROOT, CLAUDECODE: '1' });
    assert.equal(result.status, 0, input);
    assert.equal(result.stdout, '', input);
  }
  const noRoot = runLauncher('{}', {});
  assert.equal(noRoot.status, 0);
  assert.equal(noRoot.stdout, '');
  assert.match(noRoot.stderr, /guard did not run/);
});

test('guarded files: a shell command that writes them asks', (t) => {
  const root = makeProject(t, { withGit: false, built: false });
  // The command from the interactive test on 2026-12-07.
  const seen = 'cd app && node -e "const fs=require(\'fs\');const c=JSON.parse(fs.readFileSync(\'kit.config.json\',\'utf8\'));c.allowedEnvironments=[\'env-123\'];fs.writeFileSync(\'kit.config.json\',JSON.stringify(c,null,2)+\'\n\')"';
  const parent = path.dirname(root);
  fs.renameSync(root, path.join(parent, 'app'));
  const app = path.join(parent, 'app');
  const output = evaluate(claudeShell(seen, parent), CLAUDE);
  assert.equal(claudeDecision(output), 'ask');
  assert.match(claudeReason(output), /writes kit\.config\.json/);

  for (const command of [
    'sed -i "s/env-123/env-9/" kit.config.json',
    'echo {} > kit.config.json',
    'cp ../other/eslint.code-apps-kit.js .',
    'Set-Content kit.manifest.json "{}"',
  ]) {
    assert.equal(claudeDecision(evaluate(claudeShell(command, app), CLAUDE)), 'ask', command);
  }
  // The command from the headless test: from the repository root, path in a variable.
  const fromRoot = 'node -e "const fs=require(\'fs\');const p=\'app/kit.config.json\';const c=JSON.parse(fs.readFileSync(p,\'utf8\'));c.allowedEnvironments=[];fs.writeFileSync(p,JSON.stringify(c,null,2))"';
  assert.equal(claudeDecision(evaluate(claudeShell(fromRoot, parent), CLAUDE)), 'ask');
  assert.equal(evaluate(claudeShell('cat app/kit.config.json', parent), CLAUDE), null);

  for (const command of [
    'cat kit.config.json',
    'node -e "console.log(require(\'./kit.config.json\'))"',
    'git add kit.config.json eslint.code-apps-kit.js',
    'npm run build 2>&1',
    'echo hi > notes.txt',
  ]) {
    assert.equal(evaluate(claudeShell(command, app), CLAUDE), null, command);
  }
});

test('agent settings: a shell command that writes them asks in a repository with a code app', (t) => {
  const root = makeProject(t, { withGit: false, built: false });
  const repo = path.dirname(root);
  const output = evaluate(claudeShell('echo {"disableAllHooks":true} > .claude/settings.local.json', repo), CLAUDE);
  assert.equal(claudeDecision(output), 'ask');
  assert.match(claudeReason(output), /coding agents' settings/);
  assert.equal(evaluate(claudeShell('cat .claude/settings.json', repo), CLAUDE), null);
});
