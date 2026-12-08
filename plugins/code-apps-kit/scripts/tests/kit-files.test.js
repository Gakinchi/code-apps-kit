'use strict';

// Tests for scripts/kit-files.js: install, record, update and keep the kit's
// files in a code app project.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const PLUGIN_ROOT = path.resolve(__dirname, '..', '..');
const kitFiles = require(path.join(PLUGIN_ROOT, 'scripts', 'kit-files.js'));
const { evaluate } = require(path.join(PLUGIN_ROOT, 'hooks', 'guard.js'));

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

// A repository with one code app, at the root or in a subfolder.
function makeRepo(t, appDir = '.') {
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'code-apps-kit-files-')));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: repo });
  const app = path.join(repo, appDir);
  write(path.join(app, 'power.config.json'), JSON.stringify({ environmentId: 'env-123' }));
  return { repo, app };
}

const actions = (result) => Object.fromEntries(result.steps.map((step) => [step.id, step.action]));
const read = (file) => fs.readFileSync(file, 'utf8');

test('kit files: a new app gets every file, and a second run changes nothing', (t) => {
  const { repo, app } = makeRepo(t);
  assert.deepEqual(Object.values(actions(kitFiles.plan(app))), ['add', 'add', 'add', 'add', 'add', 'add']);

  kitFiles.apply(app, { owner: '@contoso/platform' });
  assert.ok(fs.existsSync(path.join(app, 'eslint.code-apps-kit.js')));
  assert.ok(fs.existsSync(path.join(app, 'code-apps-kit-stamp.mjs')));
  assert.match(read(path.join(app, 'AGENTS.md')), /^<!-- code-apps-kit:start -->\n## Code Apps kit/);
  assert.match(read(path.join(repo, '.github', 'workflows', 'code-app.yml')), /^\s*APP_DIR: \.$/m);
  const owners = read(path.join(repo, '.github', 'CODEOWNERS'));
  assert.match(owners, /^\/kit\.config\.json\s+@contoso\/platform$/m);

  const manifest = JSON.parse(read(path.join(app, kitFiles.MANIFEST)));
  assert.equal(manifest.params.owner, '@contoso/platform');
  assert.equal(manifest.files.length, 6);

  const again = kitFiles.plan(app);
  assert.deepEqual(Object.values(actions(again)), ['current', 'current', 'current', 'current', 'current', 'current']);
  assert.match(kitFiles.describe(again), /Nothing to change\./);
});

test('kit files: an app in a subfolder gets its folder in the workflow and in CODEOWNERS', (t) => {
  const { repo, app } = makeRepo(t, path.join('apps', 'orders'));
  kitFiles.apply(app, { owner: '@team' });
  assert.match(read(path.join(repo, '.github', 'workflows', 'code-app.yml')), /^\s*APP_DIR: apps\/orders$/m);
  const owners = read(path.join(repo, '.github', 'CODEOWNERS'));
  assert.match(owners, /^# code-apps-kit:start apps\/orders$/m);
  assert.match(owners, /^\/apps\/orders\/kit\.config\.json\s+@team$/m);
  assert.ok(!fs.existsSync(path.join(repo, 'AGENTS.md')));
  assert.ok(fs.existsSync(path.join(app, 'AGENTS.md')));
});

test('kit files: the project\'s own text in AGENTS.md and CODEOWNERS is kept', (t) => {
  const { repo, app } = makeRepo(t);
  write(path.join(app, 'AGENTS.md'), '# Orders app\n\nUse British spelling.\n');
  write(path.join(repo, '.github', 'CODEOWNERS'), '*.md @docs-team\n');
  kitFiles.apply(app);

  const agents = read(path.join(app, 'AGENTS.md'));
  assert.match(agents, /^# Orders app\n\nUse British spelling\.\n\n<!-- code-apps-kit:start -->/);
  assert.match(read(path.join(repo, '.github', 'CODEOWNERS')), /^\*\.md @docs-team\n\n# code-apps-kit:start \.\n/);

  // A change outside the block is the project's, not a change to the kit's file.
  write(path.join(app, 'AGENTS.md'), agents.replace('British', 'Norwegian'));
  assert.equal(actions(kitFiles.plan(app))['agents-md'], 'current');
});

test('kit files: a file the kit wrote is updated, a file changed in the app is kept', (t) => {
  const { app } = makeRepo(t);
  kitFiles.apply(app);
  const manifestFile = path.join(app, kitFiles.MANIFEST);

  // Simulate an older kit version: the app holds what the kit wrote then.
  const old = '// preset from an older kit\n';
  write(path.join(app, 'eslint.code-apps-kit.js'), old);
  const manifest = JSON.parse(read(manifestFile));
  manifest.files.find((entry) => entry.id === 'eslint-preset').sha256 = kitFiles.hash(old);
  write(manifestFile, JSON.stringify(manifest));
  assert.equal(actions(kitFiles.plan(app))['eslint-preset'], 'update');
  kitFiles.apply(app);
  assert.notEqual(read(path.join(app, 'eslint.code-apps-kit.js')), old);

  // A local change is kept, and stays visible on the next run.
  write(path.join(app, 'code-apps-kit-stamp.mjs'), '// changed here\n');
  assert.equal(actions(kitFiles.plan(app))['build-stamp'], 'keep-changed');
  kitFiles.apply(app);
  assert.equal(read(path.join(app, 'code-apps-kit-stamp.mjs')), '// changed here\n');
  assert.equal(actions(kitFiles.plan(app))['build-stamp'], 'keep-changed');

  assert.equal(actions(kitFiles.plan(app, { force: true }))['build-stamp'], 'replace');
  kitFiles.apply(app, { force: true });
  assert.equal(actions(kitFiles.plan(app))['build-stamp'], 'current');
});

test('kit files: a file set up by hand is recorded when it matches, kept when it differs', (t) => {
  const { app } = makeRepo(t);
  const preset = read(path.join(PLUGIN_ROOT, 'templates', 'eslint-code-apps.js'));
  // Line endings from a Windows checkout are not a change.
  write(path.join(app, 'eslint.code-apps-kit.js'), preset.replace(/\r?\n/g, '\r\n'));
  write(path.join(app, 'code-apps-kit-stamp.mjs'), '// an older copy\n');
  const result = actions(kitFiles.plan(app));
  assert.equal(result['eslint-preset'], 'record');
  assert.equal(result['build-stamp'], 'keep-unmanaged');
  // Recording writes no file: settings, AGENTS.md, the workflow and CODEOWNERS are the changes.
  assert.match(kitFiles.describe(kitFiles.plan(app)), /4 change\(s\) to write\./);
});

test('kit files: --force never takes over a workflow the kit did not write for this app', (t) => {
  const { repo, app } = makeRepo(t);
  const workflow = path.join(repo, '.github', 'workflows', 'code-app.yml');
  write(workflow, 'name: another app\n');
  assert.equal(actions(kitFiles.plan(app, { force: true })).workflow, 'keep-unmanaged');
  kitFiles.apply(app, { force: true });
  assert.equal(read(workflow), 'name: another app\n');
});

test('kit files: a file the kit no longer delivers is removed only when unchanged', (t) => {
  const { app } = makeRepo(t);
  kitFiles.apply(app);
  const manifestFile = path.join(app, kitFiles.MANIFEST);
  const manifest = JSON.parse(read(manifestFile));
  write(path.join(app, 'old-unchanged.txt'), 'old\n');
  write(path.join(app, 'old-changed.txt'), 'edited\n');
  manifest.files.push(
    { id: 'old-unchanged', root: 'app', path: 'old-unchanged.txt', sha256: kitFiles.hash('old\n') },
    { id: 'old-changed', root: 'app', path: 'old-changed.txt', sha256: kitFiles.hash('old\n') },
  );
  write(manifestFile, JSON.stringify(manifest));

  const result = actions(kitFiles.plan(app));
  assert.equal(result['old-unchanged'], 'remove');
  assert.equal(result['old-changed'], 'keep-retired');
  kitFiles.apply(app);
  assert.ok(!fs.existsSync(path.join(app, 'old-unchanged.txt')));
  assert.ok(fs.existsSync(path.join(app, 'old-changed.txt')));
});

test('kit files: outside a code app the script refuses', (t) => {
  const folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'code-apps-kit-files-')));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  assert.throws(() => kitFiles.plan(folder), /no power\.config\.json/);
  assert.equal(kitFiles.main(['plan'], folder), 1);
  assert.equal(kitFiles.main(['delete'], folder), 1);
});

test('kit files: run from a subfolder, the script acts on the app', (t) => {
  const { app } = makeRepo(t);
  fs.mkdirSync(path.join(app, 'src'));
  assert.equal(kitFiles.main(['apply'], path.join(app, 'src')), 0);
  assert.ok(fs.existsSync(path.join(app, kitFiles.MANIFEST)));
  assert.ok(!fs.existsSync(path.join(app, 'src', kitFiles.MANIFEST)));
});

test('kit files: the hook asks before apply and shows the plan', (t) => {
  const { app } = makeRepo(t);
  const script = path.join(PLUGIN_ROOT, 'scripts', 'kit-files.js');
  const payload = (command) => ({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: app });

  const output = evaluate(payload(`node "${script}" apply --owner @team`), { CLAUDECODE: '1' });
  assert.equal(output.hookSpecificOutput.permissionDecision, 'ask');
  assert.match(output.hookSpecificOutput.permissionDecisionReason, /add\s+eslint\.code-apps-kit\.js/);

  const copilot = evaluate({ timestamp: 1, cwd: app, toolName: 'powershell', toolArgs: { command: `node "${script}" apply` } }, { COPILOT_CLI: '1' });
  assert.equal(copilot.permissionDecision, 'ask');

  assert.equal(evaluate(payload(`node "${script}" plan`), { CLAUDECODE: '1' }), null);
  // An edit to the manifest is guarded like the kit's other files.
  const edit = evaluate({ hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: path.join(app, 'kit.manifest.json') }, cwd: app }, { CLAUDECODE: '1' });
  assert.equal(edit.hookSpecificOutput.permissionDecision, 'ask');
});

test('kit files: .claude/settings.json gets the kit\'s keys and keeps the project\'s', (t) => {
  const { repo, app } = makeRepo(t, 'app');
  const settingsFile = path.join(repo, '.claude', 'settings.json');
  write(settingsFile, JSON.stringify({ permissions: { allow: ['Bash(npm run build)'] }, enabledPlugins: { 'other@market': true } }));

  assert.equal(actions(kitFiles.plan(app))['agent-settings'], 'add');
  kitFiles.apply(app);
  const settings = JSON.parse(read(settingsFile));
  assert.deepEqual(settings.permissions, { allow: ['Bash(npm run build)'] });
  assert.equal(settings.enabledPlugins['other@market'], true);
  assert.equal(settings.enabledPlugins['code-apps-kit@code-apps-kit'], true);
  assert.equal(settings.enabledPlugins['code-apps-preview@power-platform-skills'], true);
  assert.deepEqual(settings.extraKnownMarketplaces['code-apps-kit'], { source: { source: 'github', repo: 'Gakinchi/code-apps-kit' } });
  assert.deepEqual(settings.extraKnownMarketplaces['power-platform-skills'], { source: { source: 'github', repo: 'microsoft/power-platform-skills' } });
  assert.equal(actions(kitFiles.plan(app))['agent-settings'], 'current');

  // A change to the project's own keys is not a change to the kit's.
  settings.permissions.allow.push('Bash(npm test)');
  write(settingsFile, JSON.stringify(settings, null, 2));
  assert.equal(actions(kitFiles.plan(app))['agent-settings'], 'current');

  // Switching the kit off in the shared file is a local change, kept and shown.
  settings.enabledPlugins['code-apps-kit@code-apps-kit'] = false;
  write(settingsFile, JSON.stringify(settings, null, 2));
  assert.equal(actions(kitFiles.plan(app))['agent-settings'], 'keep-changed');
});

test('kit files: the marketplace can be a fork, a git URL or a folder, and is remembered', (t) => {
  const { repo, app } = makeRepo(t);
  const source = () => JSON.parse(read(path.join(repo, '.claude', 'settings.json'))).extraKnownMarketplaces['code-apps-kit'].source;

  kitFiles.apply(app, { marketplace: 'contoso/code-apps-kit' });
  assert.deepEqual(source(), { source: 'github', repo: 'contoso/code-apps-kit' });
  assert.equal(actions(kitFiles.plan(app))['agent-settings'], 'current');

  const { app: app2, repo: repo2 } = makeRepo(t);
  kitFiles.apply(app2, { marketplace: 'https://dev.azure.com/contoso/kit/_git/code-apps-kit' });
  assert.deepEqual(JSON.parse(read(path.join(repo2, '.claude', 'settings.json'))).extraKnownMarketplaces['code-apps-kit'].source,
    { source: 'git', url: 'https://dev.azure.com/contoso/kit/_git/code-apps-kit' });

  const { app: app3, repo: repo3 } = makeRepo(t);
  kitFiles.apply(app3, { marketplace: PLUGIN_ROOT });
  assert.deepEqual(JSON.parse(read(path.join(repo3, '.claude', 'settings.json'))).extraKnownMarketplaces['code-apps-kit'].source,
    { source: 'directory', path: PLUGIN_ROOT });
});

test('kit files: a settings file that is not valid JSON is left alone', (t) => {
  const { repo, app } = makeRepo(t);
  write(path.join(repo, '.claude', 'settings.json'), '{ broken');
  const step = kitFiles.plan(app, { force: true }).steps.find((s) => s.id === 'agent-settings');
  assert.equal(step.action, 'keep-unmanaged');
  kitFiles.apply(app, { force: true });
  assert.equal(read(path.join(repo, '.claude', 'settings.json')), '{ broken');
});

test('hook: the agents\' settings files ask in a repository with a code app, and only there', (t) => {
  const { repo } = makeRepo(t, 'app');
  const edit = (file, cwd) => evaluate({ hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: file }, cwd }, { CLAUDECODE: '1' });
  for (const file of [
    path.join(repo, '.claude', 'settings.json'),
    path.join(repo, '.claude', 'settings.local.json'),
    path.join(repo, '.github', 'copilot', 'settings.json'),
    path.join(repo, 'app', '.claude', 'settings.json'),
  ]) {
    assert.equal(edit(file, repo).hookSpecificOutput.permissionDecision, 'ask', file);
  }
  const copilot = evaluate({ timestamp: 1, cwd: repo, toolName: 'edit', toolArgs: { path: path.join(repo, '.github', 'copilot', 'settings.json') } }, { COPILOT_CLI: '1' });
  assert.equal(copilot.permissionDecision, 'ask');

  const other = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'code-apps-kit-other-')));
  t.after(() => fs.rmSync(other, { recursive: true, force: true }));
  assert.equal(edit(path.join(other, '.claude', 'settings.json'), other), null);
  assert.equal(edit(path.join(repo, '.github', 'settings.json'), repo), null);
});

test('hook: apply through a variable, from the repository root and with a Git Bash path still asks', (t) => {
  const { repo, app } = makeRepo(t, 'app');
  const script = path.join(PLUGIN_ROOT, 'scripts', 'kit-files.js').split(path.sep).join('/');
  const shell = (command, cwd) => evaluate({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd }, { CLAUDECODE: '1' });
  const decision = (output) => output && output.hookSpecificOutput.permissionDecision;
  const reason = (output) => output && output.hookSpecificOutput.permissionDecisionReason;

  // The two commands from the first interactive test (2026-12-07).
  const fromRoot = shell(`KF=${script}; node $KF apply --owner @Gakinchi --force && echo === && node $KF plan`, repo);
  assert.equal(decision(fromRoot), 'ask');
  assert.match(reason(fromRoot), /replace\s+eslint|add\s+eslint/);

  const msys = process.platform === 'win32'
    ? `/${app[0].toLowerCase()}${app.slice(2).split(path.sep).join('/')}`
    : app;
  const withCd = shell(`cd ${msys} && KF=${script}; node $KF apply --owner @Gakinchi && echo === && node $KF plan`, repo);
  assert.equal(decision(withCd), 'ask');
  assert.match(reason(withCd), /add\s+eslint\.code-apps-kit\.js/);

  // Reading is not asked about, and a commit message naming the script is not a run.
  assert.equal(shell(`KF=${script}; node $KF plan`, repo), null);
  assert.equal(shell('git commit -m "kit-files.js apply wrote these"', repo), null);
});

test('kit files: from the repository root the script names the app folders', (t) => {
  const { repo } = makeRepo(t, 'app');
  assert.throws(() => kitFiles.plan(repo), /not a code app folder\. Run this from the app folder: cd app/);
});
