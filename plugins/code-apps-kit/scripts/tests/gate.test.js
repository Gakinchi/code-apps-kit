'use strict';

// Runs the preset the way a project's build does: as a standalone ESLint config
// (`eslint -c eslint.code-apps-kit.js src`) next to a kit.config.json.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ESLint } = require('eslint');

const PRESET = path.resolve(__dirname, '..', '..', 'templates', 'eslint-code-apps.js');

function makeProject(t, { config, files }) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'code-apps-kit-gate-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ type: 'module' }));
  fs.copyFileSync(PRESET, path.join(root, 'eslint.code-apps-kit.js'));
  if (config !== undefined) fs.writeFileSync(path.join(root, 'kit.config.json'), config);
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
  return root;
}

async function lint(root) {
  const eslint = new ESLint({ cwd: root, overrideConfigFile: path.join(root, 'eslint.code-apps-kit.js') });
  const results = await eslint.lintFiles(['src']);
  return results.flatMap((result) => result.messages.map((message) => ({
    file: path.relative(root, result.filePath).split(path.sep).join('/'),
    rule: message.ruleId,
    severity: message.severity,
    text: message.message,
  })));
}

const generated = {
  'src/generated/index.js': "export { OrdersService } from './services/OrdersService.js'\n",
  'src/generated/services/OrdersService.js': [
    "import { getClient } from '@microsoft/power-apps/data'",
    'export class OrdersService {',
    '  static getAll() { return getClient({}).executeAsync({}) }',
    "  static delete(id) { return fetch('/internal/' + id) }",
    '}',
    '',
  ].join('\n'),
};

test('gate: a project that follows the rules passes, and generated code is not checked', async (t) => {
  const root = makeProject(t, {
    config: JSON.stringify({ allowedOperations: { OrdersService: ['getAll'] } }),
    files: {
      ...generated,
      'src/app.jsx': [
        "import { OrdersService } from './generated'",
        'export const load = () => OrdersService.getAll()',
        'export const View = () => <p>orders</p>',
        '',
      ].join('\n'),
    },
  });
  assert.deepEqual(await lint(root), []);
});

test('gate: undeclared operations and direct network calls fail', async (t) => {
  const root = makeProject(t, {
    config: JSON.stringify({ allowedOperations: { OrdersService: ['getAll'] } }),
    files: {
      ...generated,
      'src/app.js': [
        "import { OrdersService } from './generated'",
        'export const remove = (id) => OrdersService.delete(id)',
        "export const me = () => fetch('https://graph.microsoft.com/v1.0/me')",
        '',
      ].join('\n'),
    },
  });
  const messages = await lint(root);
  assert.deepEqual(messages.map((m) => `${m.file} ${m.rule}`).sort(), [
    'src/app.js code-apps-kit/declared-operations',
    'src/app.js no-restricted-globals',
  ]);
});

test('gate: inline eslint-disable comments do not switch the rules off', async (t) => {
  const root = makeProject(t, {
    config: JSON.stringify({ allowedOperations: { OrdersService: ['getAll'] } }),
    files: {
      ...generated,
      'src/app.js': [
        '/* eslint-disable */',
        "import { OrdersService } from './generated'",
        '// eslint-disable-next-line code-apps-kit/declared-operations',
        'export const remove = (id) => OrdersService.delete(id)',
        '',
      ].join('\n'),
    },
  });
  const messages = await lint(root);
  // ESLint adds a warning per ignored comment. Only errors fail the build.
  const errors = messages.filter((m) => m.severity === 2);
  assert.equal(errors.length, 1);
  assert.equal(errors[0].rule, 'code-apps-kit/declared-operations');
  assert.ok(messages.some((m) => m.severity === 1 && /noInlineConfig/.test(m.text)));
});

test('gate: without a readable kit.config.json no operation is allowed', async (t) => {
  const files = {
    ...generated,
    'src/app.js': "import { OrdersService } from './generated'\nexport const load = () => OrdersService.getAll()\n",
  };
  for (const config of [undefined, '{ broken', JSON.stringify({ allowedEnvironments: [] }), JSON.stringify({ allowedOperations: ['getAll'] })]) {
    const messages = await lint(makeProject(t, { config, files }));
    assert.equal(messages.length, 1, String(config));
    assert.match(messages[0].text, /no "allowedOperations"/, String(config));
  }
});

test('gate: a secret-named VITE_ variable fails unless it is listed as public', async (t) => {
  const files = {
    ...generated,
    'src/config.js': 'export const key = import.meta.env.VITE_MAPS_API_KEY\n',
  };
  const failing = await lint(makeProject(t, { config: JSON.stringify({ allowedOperations: {} }), files }));
  assert.deepEqual(failing.map((m) => m.rule), ['code-apps-kit/no-secrets-in-bundle']);

  const passing = await lint(makeProject(t, {
    config: JSON.stringify({ allowedOperations: {}, publicEnvVariables: ['VITE_MAPS_API_KEY'] }),
    files,
  }));
  assert.deepEqual(passing, []);
});
