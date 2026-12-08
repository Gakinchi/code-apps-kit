# 0003: Deploy through a pipeline, and declare connector operations

Date: 2026-11-14. Status: accepted.

## Context

Two gaps were left after the first set of rules:

1. The hooks only work where the plugin is installed. A developer without it can deploy anything, anywhere.
2. A code app can call any operation its connections allow. Copilot Managed Runtime limits this per app (`allowedActions` for shared connections, enforced by the connector infrastructure). Microsoft Learn describes nothing comparable for code apps.

Other platforms solve the first gap by moving the deploy off the developer's machine (Vercel and Netlify build from the repository; Power Platform Pipelines and Retool promote between environments with approval), and the second by checking code against a declared list (SAP's released-API check, the action policy in Copilot Managed Runtime).

## What Microsoft Learn says (read 2026-11-14)

- `pa app push --non-interactive` can sign in as a service principal through `PA_CLI_USE_SP_AUTH` and three `PA_CLI_SP_*` variables. Only a client secret is documented.
- The service principal can update an existing app only. A maker publishes first and shares the app once with `pa app share --principal <enterprise-application-object-id> --access edit`. The service principal also needs access to the environment.
- `pa app push` has no environment option. It deploys to the `environmentId` in `power.config.json`.
- `--solution-id` or `PA_CLI_SOLUTION_ID` places the app in a solution. Power Platform Pipelines then moves it from development to test and production. Pipeline targets must be Managed Environments, and a delegated deployment needs approval and makes the deploying identity the owner.
- Code apps do not support Power Platform Git integration.
- For code apps the overview lists "Data Loss policy enforcement during app launch". Connector action control in data policies and Advanced Connector Policies can restrict individual actions per environment; whether they stop a single call from a code app at runtime is not documented.

Not found on Learn: a GitHub Actions setup for code apps, and federated sign-in for `pa`.

## Decision

**Deploy**

- `allowedEnvironments` in `kit.config.json` lists the environments a developer machine may deploy to. The hook denies `pa app push` to anything else. An empty or missing list allows none.
- The agent cannot set the service principal variables, and a session that inherited them cannot deploy.
- The kit ships a GitHub Actions workflow: build on every pull request, and after a merge to `main` build again and publish as the service principal, behind a GitHub environment with required reviewers.
- Test and production are reached with Power Platform Pipelines. The kit documents that step and does not automate it.

**Operations**

- `allowedOperations` in `kit.config.json` lists the operations per generated service.
- An ESLint rule in the kit's preset fails the build on a call that is not listed, on any use of a generated service other than a direct `Service.operation` call, and on value imports of `@microsoft/power-apps/data` outside `src/generated/` (generated services use that client, so app code could otherwise run any operation).
- A missing or unreadable `kit.config.json` allows no operation.
- `kit-init` proposes the list from what the code calls today and waits for the developer.

**Both**

- Edits to `kit.config.json` and `eslint.code-apps-kit.js` by the agent raise a confirmation prompt.
- A CODEOWNERS template puts those files and the workflow under review, so the rules cannot be loosened in a pull request without the owner.

## Consequences

- The pipeline deploys to the same environment the developer's `power.config.json` points at. It replaces the developer's own deploy to that environment; it does not promote between environments.
- The first deploy of a new app still comes from a developer machine, so that environment has to be in `allowedEnvironments` at least until the app exists.
- The organisation has to own a service principal and rotate its secret, and accepts that it, not the developer, is recorded as the one who deployed.
- The operation list is checked at build time, in the repository. It is not a runtime restriction, and the README says so.
- The kit's tests now need ESLint, so the repository has a dev dependency and CI runs `npm ci`.

## To verify in a tenant

- The workflow end to end: first publish by a maker, sharing with the service principal, then a publish from GitHub Actions.
- Whether Advanced Connector Policies or connector action control block an action call from a code app.
