'use strict';

// Tests for the ESLint rule in templates/eslint-code-apps.js. The rule is an ES
// module, so it is loaded with a dynamic import.

const test = require('node:test');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { RuleTester } = require('eslint');

const PRESET = pathToFileURL(
  path.resolve(__dirname, '..', '..', 'templates', 'eslint-code-apps.js'),
).href;

const allowedOperations = {
  OrdersService: ['getAll', 'create'],
  MailService: ['SendEmailV2'],
};
const options = [{ allowedOperations }];

test('declared-operations', async () => {
  const { declaredOperations } = await import(PRESET);
  const tester = new RuleTester({
    languageOptions: { ecmaVersion: 2022, sourceType: 'module' },
  });

  tester.run('declared-operations', declaredOperations, {
    valid: [
      { options, code: "import { OrdersService } from './generated'; OrdersService.getAll();" },
      { options, code: "import { OrdersService } from '../generated/services/OrdersService'; await OrdersService.create({});" },
      { options, code: "import { OrdersService as Orders } from './generated'; Orders.getAll();" },
      { options, code: "import { OrdersService } from '@/generated'; const load = () => OrdersService?.getAll();" },
      { options, code: "import { MailService, OrdersService } from './generated'; MailService.SendEmailV2({}); OrdersService.getAll();" },
      // Models and other names from the generated folder are not services.
      { options, code: "import { OrdersModel } from './generated'; const empty = OrdersModel;" },
      // An unused import calls nothing.
      { options, code: "import { OrdersService } from './generated';" },
      // Something that only looks like a service but is not generated.
      { options, code: "import { AuditService } from './lib/audit'; AuditService.remove(1);" },
      // The app entry point of the SDK is fine.
      { options, code: "import { getContext } from '@microsoft/power-apps/app'; getContext();" },
      // Without a manifest, code that calls no service still passes.
      { options: [{ allowedOperations: null }], code: "import { OrdersModel } from './generated'; export const x = 1;" },
    ],

    invalid: [
      {
        options,
        code: "import { OrdersService } from './generated'; OrdersService.delete(1);",
        errors: [{ messageId: 'undeclared', data: { service: 'OrdersService', operation: 'delete' } }],
      },
      {
        // A service that is not in the manifest at all.
        options,
        code: "import { StockService } from './generated'; StockService.getAll();",
        errors: [{ messageId: 'undeclared', data: { service: 'StockService', operation: 'getAll' } }],
      },
      {
        // The manifest is keyed by the generated name, not the local alias.
        options,
        code: "import { OrdersService as Orders } from './generated'; Orders.update(1, {});",
        errors: [{ messageId: 'undeclared', data: { service: 'OrdersService', operation: 'update' } }],
      },
      {
        options,
        code: "import { OrdersService } from './generated'; const s = OrdersService; s.delete(1);",
        errors: [{ messageId: 'indirect' }],
      },
      {
        options,
        code: "import { OrdersService } from './generated'; const { delete: remove } = OrdersService;",
        errors: [{ messageId: 'indirect' }],
      },
      {
        options,
        code: "import { OrdersService } from './generated'; OrdersService['delete'](1);",
        errors: [{ messageId: 'indirect' }],
      },
      {
        options,
        code: "import { OrdersService } from './generated'; run(OrdersService);",
        errors: [{ messageId: 'indirect' }],
      },
      {
        options,
        code: "import * as generated from './generated'; generated.OrdersService.delete(1);",
        errors: [{ messageId: 'namespace' }],
      },
      {
        options,
        code: "export * from './generated';",
        errors: [{ messageId: 'reexport' }],
      },
      {
        options,
        code: "export { OrdersService } from './generated';",
        errors: [{ messageId: 'reexport' }],
      },
      {
        options,
        code: "const load = () => import('./generated');",
        errors: [{ messageId: 'dynamic' }],
      },
      {
        options,
        code: "import { getClient } from '@microsoft/power-apps/data'; getClient({});",
        errors: [{ messageId: 'dataClient' }],
      },
      {
        options,
        code: "import { anything } from '@microsoft/power-apps/internal/data';",
        errors: [{ messageId: 'dataClient' }],
      },
      {
        options,
        code: "const data = () => import('@microsoft/power-apps/data');",
        errors: [{ messageId: 'dataClient' }],
      },
      {
        // No manifest: every service call fails, declared or not.
        options: [{ allowedOperations: null }],
        code: "import { OrdersService } from './generated'; OrdersService.getAll();",
        errors: [{ messageId: 'noManifest' }],
      },
      {
        options: [{}],
        code: "import { OrdersService } from './generated'; OrdersService.getAll();",
        errors: [{ messageId: 'noManifest' }],
      },
      {
        // An empty manifest is a manifest: nothing is declared.
        options: [{ allowedOperations: {} }],
        code: "import { OrdersService } from './generated'; OrdersService.getAll();",
        errors: [{ messageId: 'undeclared' }],
      },
    ],
  });
});

test('no-secrets-in-bundle', async () => {
  const { noSecretsInBundle } = await import(PRESET);
  const tester = new RuleTester({
    languageOptions: { ecmaVersion: 2022, sourceType: 'module' },
  });
  // Built from pieces, so this test file holds no secret-shaped literal itself.
  const jwt = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxMjM0NTY3ODkwIn0', 'c2lnbmF0dXJlLXNpZ25hdHVyZQ'].join('.');
  const pem = ['-----BEGIN', 'RSA PRIVATE KEY-----'].join(' ');
  const accountKey = `AccountKey=${'A'.repeat(86)}==`;
  const github = `ghp_${'a1'.repeat(18)}`;

  tester.run('no-secrets-in-bundle', noSecretsInBundle, {
    valid: [
      { code: 'const url = import.meta.env.VITE_API_URL;' },
      { code: 'const mode = import.meta.env.MODE;' },
      { code: 'const { VITE_APP_TITLE } = import.meta.env;' },
      { code: 'const id = import.meta.env.VITE_CLIENT_ID;' },
      { options: [{ publicEnvVariables: ['VITE_TOKEN_ENDPOINT'] }], code: 'const e = import.meta.env.VITE_TOKEN_ENDPOINT;' },
      { code: "const label = 'Access token';" },
      { code: "const header = 'eyJ';" },
    ],
    invalid: [
      { code: 'const s = import.meta.env.VITE_CLIENT_SECRET;', errors: [{ messageId: 'envName', data: { name: 'VITE_CLIENT_SECRET' } }] },
      { code: 'const k = import.meta.env.VITE_API_KEY;', errors: [{ messageId: 'envName' }] },
      { code: "const k = import.meta.env['VITE_SAS_TOKEN'];", errors: [{ messageId: 'envName' }] },
      { code: 'const { VITE_DB_PASSWORD, VITE_APP_TITLE } = import.meta.env;', errors: [{ messageId: 'envName' }] },
      { code: `const t = '${jwt}';`, errors: [{ messageId: 'value', data: { kind: 'a JSON Web Token' } }] },
      { code: `const k = \`${pem}\nabc\`;`, errors: [{ messageId: 'value', data: { kind: 'a private key' } }] },
      { code: `const c = 'DefaultEndpointsProtocol=https;${accountKey}';`, errors: [{ messageId: 'value' }] },
      { code: `const g = '${github}';`, errors: [{ messageId: 'value', data: { kind: 'a GitHub token' } }] },
    ],
  });
});
