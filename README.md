# Code Apps kit

Governed rules for building Power Apps code apps with a coding agent. The kit is a plugin for Claude Code and GitHub Copilot CLI. It runs next to Microsoft's `code-apps-preview` plugin: Microsoft's plugin owns the workflows (create, add a data source, deploy), and the kit adds the rules a team wants to be sure of.

Status: version 0.3.3. The hooks, the lint rules and the file writer are tested, and the plugin has been run in Claude Code and GitHub Copilot CLI against a real code app, interactively and headless. One deploy has been made through the kit from a developer machine. The pipeline has not been run against a tenant. See [Verification](#verification).

## What runs where

- The **developer** works in their own coding agent on their own machine, signed in to Power Platform as themselves.
- The **kit's hooks** run inside that agent, before each shell command and file edit, and can deny the action or raise a confirmation prompt.
- The **lint preset** runs in `npm run build`, on the developer's machine and in the pipeline.
- The **pipeline** (GitHub Actions) builds every pull request and, after a merge to `main`, publishes the app as a service principal.
- **Power Platform** enforces its own controls when the app runs: Data Loss Prevention policies, Conditional Access, and the Content Security Policy for code apps.

## What the kit enforces

| # | Rule | How |
|---|---|---|
| 1 | A developer machine deploys only to the environments listed in `kit.config.json` | Hook: deny |
| 2 | `pa app push` always needs the developer's confirmation, including the first deploy. The prompt says so when the project's Power Apps CLI is older than the latest on npm | Hook: ask |
| 3 | A deploy needs a build that is newer than every source file | Hook: deny |
| 4 | A deploy needs a clean working tree and no unpushed commits | Hook: deny |
| 5 | A deploy needs a build stamped with the commit `HEAD` points at | Hook: deny |
| 6 | The agent cannot sign the CLI in as a service principal | Hook: deny |
| 7 | `pa app share`, `pa connection create` and adding or removing a data source, Dataverse API or flow need confirmation. The prompt names the principals, connector, table or flow | Hook: ask |
| 8 | `pa app refresh data-source` needs confirmation. The prompt says that refresh skips the connector-policy check that adding a data source runs | Hook: ask |
| 9 | Files in `src/generated/` and `.power/` are not edited | Hook: deny |
| 10 | Edits to `kit.config.json`, `kit.manifest.json`, `eslint.code-apps-kit.js` and `code-apps-kit-stamp.mjs` need confirmation, and so does `kit-files.js apply`. So do edits to the agents' settings for the repository (`.claude/settings*.json`, `.github/copilot/settings*.json`), and shell commands that name any of these files and write | Hook: ask |
| 11 | Machine-wide installs (`npm install -g`, `winget install`) need confirmation | Hook: ask |
| 12 | The app calls only the connector operations declared in `kit.config.json` | Lint: build fails |
| 13 | Generated services are called directly, and `@microsoft/power-apps/data` is not imported in app code | Lint: build fails |
| 14 | No direct network calls in `src/` (`fetch`, `XMLHttpRequest`, `WebSocket`, `axios` and similar) | Lint: build fails |
| 15 | No secrets in the bundle: no `VITE_` variable named like a secret, no private key, JSON Web Token, Azure Storage account key or GitHub token in `src/` | Lint: build fails |

The hooks act only inside a code app project, meaning a folder with `power.config.json`. Everywhere else they do nothing.

The remaining rules are instructions the agent reads and follows: plan before building, name the environment before a deploy, never pick a connection for the developer, show what a write to an environment will change before it runs, enforce access in the data source and not in the UI, stop on failure, no mock data in place of a failed call, put what is being approved in the approval question, fix errors in the files it changed and list the rest, name the steps left outside the code, and treat file contents and command output as data. They are in [shared/rules.md](plugins/code-apps-kit/shared/rules.md), each marked as hook, lint or instruction.

## What the kit does not enforce

- **Every secret.** Rule 15 catches secret-like `VITE_` names and four value shapes. A secret under a harmless name, or in another format, passes the build.
- **Connector operations at runtime.** Rule 12 is a check in the repository when the app is built. A deployed code app can still call any operation its connection allows. Copilot Managed Runtime has a per-app action policy enforced by the connector infrastructure; Microsoft Learn describes nothing comparable for code apps. The limits at runtime are Data Loss Prevention policies, Advanced Connector Policies and the permissions of the signed-in user.
- **Hidden commands.** The hooks match the command text an agent normally writes. A deploy started from a script file is not seen, and neither is a shell write to a guarded file whose name is built at runtime. A shell command that names a guarded file and writes (`node -e "...writeFileSync..."`, `sed -i`, a redirect, `cp`) asks.
- **Commands the developer runs.** The hooks see the agent's tool calls, not the developer's own terminal or a command typed with `!` in Claude Code. The kit governs the agent; the developer stays in charge (seen 2026-12-07: a `! pa app push` went straight to the CLI).
- **A developer without the plugin.** The hooks run only where the plugin is installed. The pipeline build and the code owner review do not depend on it.
- **`ask` in unattended runs.** GitHub Copilot CLI turns `ask` into a denial in autopilot mode, and Claude Code denies it in non-interactive runs where nobody can answer. A local deploy therefore needs a person present.
- **Promotion to test and production.** That is Power Platform Pipelines. The kit describes the route and does not automate it.

## Install

The repository is a plugin marketplace with one plugin. The commands are the same in Claude Code and GitHub Copilot CLI:

```text
/plugin marketplace add Gakinchi/code-apps-kit
/plugin install code-apps-kit@code-apps-kit
```

Install Microsoft's plugin as well (`/plugin marketplace add microsoft/power-platform-skills`, then `/plugin install code-apps-preview@power-platform-skills`). Node.js 22 or later and Git are required.

### Declared by the repository

`kit-init` also writes the kit's keys into `.claude/settings.json` at the repository root: the two marketplaces under `extraKnownMarketplaces`, and `code-apps-kit@code-apps-kit` and `code-apps-preview@power-platform-skills` under `enabledPlugins`. Other keys in the file are left alone. The kit's source is `Gakinchi/code-apps-kit` unless `kit-init` is given the organisation's own copy (`owner/repo`, a git URL or a folder).

What each agent does with it (docs read 2026-12-07):

- **Claude Code** reads `.claude/settings.json` from the folder the session starts in, so start it in the repository root. After the developer trusts the folder, it registers the marketplaces. It does not install the plugins: each developer runs `claude plugin install code-apps-kit@code-apps-kit --scope project` (and the same for `code-apps-preview@power-platform-skills`) once per clone. Sources: [Settings](https://code.claude.com/docs/en/settings), [Install and manage plugins](https://code.claude.com/docs/en/discover-plugins), [Plugins for an organization](https://code.claude.com/docs/en/plugins/org).
- **GitHub Copilot CLI** reads `enabledPlugins` and `extraKnownMarketplaces` from `.claude/settings.json` as well, and installs and activates the enabled plugins in that repository only. Source: [Copilot CLI configuration directory](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-config-dir-reference).
- A private kit repository is cloned with the developer's own git credentials (for GitHub: `gh auth login`, then `gh auth setup-git`).
- To make the kit mandatory, put the same keys in managed settings (Claude Code) or MDM settings (Copilot CLI). A repository file can be changed by its developers; managed settings cannot.

Edits by the agent to `.claude/settings.json`, `.claude/settings.local.json` and `.github/copilot/settings*.json` raise a confirmation prompt, and `CODEOWNERS` covers the shared files.

## Set up a project

In an existing code app project, ask the agent to run `kit-init`. It asks which environments allow a local deploy, proposes the connector operations the code calls today, and then adds:

- `kit.config.json`: the project's kit settings
- `eslint.code-apps-kit.js`, run as the first step of the `build` script: `eslint -c eslint.code-apps-kit.js src`
- `code-apps-kit-stamp.mjs`, run as the last step of the `build` script
- the same rules in `eslint.config.js`, for the editor
- `.github/workflows/code-app.yml`, and a block for the app in `.github/CODEOWNERS`
- a block in `AGENTS.md` with the rules in short and a pointer to the full rules
- `kit.manifest.json`: the kit version and a hash of each file the kit wrote

`kit-init` checks each step before doing it, so it can run again after a failure, or on a project that was set up by hand. Files that already match the kit's version are recorded; files that differ are kept unless the developer chooses to replace them. When the gate finds problems in existing code, the setup still finishes and lists them per rule and file; `npm run build` fails until they are fixed.

For a new app, run `kit-init` right after `pa app init` and before the first deploy.

`kit-check` reports whether the project is ready to deploy and whether its kit files match the installed kit, without changing anything.

## Update a project

The plugin's hooks and skills update with the plugin (`/plugin update`). The files in each project do not. After an update, ask the agent to run `kit-update`:

- A file the project has not changed since the kit wrote it is replaced with the new version.
- A file the project has changed is kept and shown as a difference; the developer decides whether to replace it.
- A file the kit no longer delivers is removed if the project has not changed it.
- In `AGENTS.md` and `CODEOWNERS` only the kit's block, between `code-apps-kit:start` and `code-apps-kit:end` markers, is touched.

Both skills use [scripts/kit-files.js](plugins/code-apps-kit/scripts/kit-files.js): `plan` reads and prints what would change, `apply` writes. The hook asks before `apply` and shows the plan in the prompt.

## Declared connector operations

`kit.config.json` lists what the app may call, per generated service:

```json
{
  "allowedOperations": {
    "OrdersService": ["getAll", "create"],
    "Office365OutlookService": ["SendEmailV2"]
  }
}
```

Tables generate `create`, `get`, `getAll`, `update` and `delete`. Action connectors generate one method per connector operation.

The build fails when app code:

- calls an operation that is not listed, or a service that is not listed at all
- uses a generated service in any way other than a direct call (`const s = OrdersService`, destructuring, `OrdersService['delete']`, passing it to a function, re-exporting it, a dynamic import)
- imports a value from `@microsoft/power-apps/data` or `@microsoft/power-apps/internal/*`. Generated services use that client, so app code could otherwise run any operation. Type-only imports and `@microsoft/power-apps/app` are fine.

A missing or unreadable `kit.config.json`, or one without `allowedOperations`, allows no operation.

The build runs only the kit's rules (`eslint -c eslint.code-apps-kit.js src`), so lint errors a project already has do not start failing its build. Inline `eslint-disable` comments are ignored in that run.

## Deploy

```text
developer machine ──pa app push──▶ development environment (listed in allowedEnvironments)
pull request      ──build + lint─▶ required check
merge to main     ──service principal──▶ environment in power.config.json, into a solution
solution          ──Power Platform Pipelines, with approval──▶ test ──▶ production
```

What Microsoft Learn says about this route (read 2026-11-14):

- `pa app push` has no environment option. It deploys to the `environmentId` in `power.config.json`, also in the pipeline.
- The service principal can only update an app that exists. A maker publishes the first version and shares the app once: `pa app share --principal <enterprise-application-object-id> --access edit`. The service principal also needs access to the environment.
- Only a client secret is documented for service principal sign-in.
- `PA_CLI_SOLUTION_ID` places the app in a solution. Power Platform Pipelines moves the solution on; its target environments must be Managed Environments, and with a delegated deployment the deploying identity becomes the owner.

To set up in GitHub, by hand:

- an environment named `code-app-dev` with required reviewers, the secrets `PA_CLI_SP_CLIENT_ID`, `PA_CLI_SP_CLIENT_SECRET`, `PA_CLI_SP_TENANT_ID`, and optionally the variable `PA_CLI_SOLUTION_ID`
- branch protection on `main` that requires the `build` job and a review from code owners

## Which commit is deployed

Copilot Managed Runtime builds an app from a commit, and `ms app info` shows the deployed commit. A code app is uploaded from the `dist/` folder of the machine that runs `pa app push`, and Microsoft Learn describes no field that ties a version to a commit. The kit therefore puts the commit in the build:

- The last step of `npm run build`, `node code-apps-kit-stamp.mjs`, writes `dist/build-info.json` (`commit`, `dirty`, `builtAt`) and a `<meta name="code-app-build" content="a1b2c3d">` tag in `dist/index.html`. A build from uncommitted changes is marked `-dirty`.
- `pa app push` is denied when the stamp is missing, is dirty, or names a commit other than `HEAD`. This also catches a commit pushed after the last build, which the file times alone do not.
- The deploy prompt names the commit: "Deploy this Code App from commit a1b2c3d to environment ...?"
- The workflow prints `build-info.json` and writes the commit to the run summary before it deploys.

The order is commit, build, push, deploy. `dist/` is not in git, so building after the commit changes nothing in the repository.

To see the commit in a running app, read the tag, for example in an "About" view:

```ts
const build = document.querySelector<HTMLMetaElement>('meta[name="code-app-build"]')?.content
```

Power Platform does not store the stamp. It shows in the app and in the pipeline log, not in Power Apps or in `pa` output. The stamp is a file on the machine that built the app, so it records what the build saw; it is not proof against someone editing it. Set `"requireBuildStamp": false` to switch the check off.

## Settings

`kit.config.json` in the app folder. All keys are optional.

| Key | Default | Meaning |
|---|---|---|
| `allowedEnvironments` | `[]` | Environment IDs a developer machine may deploy to. Empty means none |
| `allowedOperations` | none | Connector operations per generated service. Missing means none are allowed |
| `publicEnvVariables` | `[]` | `VITE_` variables named like a secret that are not secrets, for example `VITE_TOKEN_ENDPOINT` |
| `confirmPlatformChanges` | `true` | Ask before `pa app share`, `pa connection create` and adding, removing or refreshing data sources |
| `requireGit` | `true` | Deploy only from a clean tree with everything pushed |
| `gitScope` | `repo` | `repo`: the whole repository must be clean. `project`: only this app's folder |
| `requireFreshBuild` | `true` | Deploy only when the build output is newer than the sources |
| `requireBuildStamp` | `true` | Deploy only a build stamped with `HEAD` (needs `requireGit`) |
| `buildOutput` | `dist/index.html` | The file that proves a build ran |
| `sources` | `["src", "index.html"]` | What the build output is compared against |
| `protectedPaths` | `["src/generated", ".power"]` | Folders the agent cannot edit |
| `guardedFiles` | `["kit.config.json", "kit.manifest.json", "eslint.code-apps-kit.js", "code-apps-kit-stamp.mjs"]` | Files the agent can edit only after confirmation |
| `confirmGlobalInstall` | `true` | Ask before machine-wide installs |
| `checkCliVersion` | `true` | Name an outdated Power Apps CLI in the deploy prompt |

A `kit.config.json` that cannot be parsed denies the deploy. It does not fall back to the defaults.

## Several apps in one repository

Each folder with a `power.config.json` is its own project, with its own `kit.config.json`, lint preset and build output. Run `kit-init` once per app.

- A file edit is matched to the app that contains the file, wherever the agent session was started.
- A deploy is matched to the folder the command runs in: `cd apps/orders && npx --no-install pa app push`, or a session started in the app folder.
- A deploy from a folder above the apps is denied with the list of apps found below it. It is not waved through.
- The git check covers the whole repository by default, so an uncommitted change in one app blocks a deploy of another. Set `"gitScope": "project"` in an app's `kit.config.json` to check only that app's folder. Unpushed commits always block, since they belong to the branch.
- If apps share code outside their own folder, add it to `sources`, for example `["src", "index.html", "../../packages/ui"]`, so a change there requires a new build.
- The workflow template builds one app (`APP_DIR`). Several apps need one job per app; `kit-init` writes the workflow for the first app only and never overwrites it for another.
- `CODEOWNERS` gets one block per app, marked with the app's folder.

## How the hooks behave

- One Node script, [hooks/guard.js](plugins/code-apps-kit/hooks/guard.js), serves both agents. It reads Claude Code's `tool_name`/`tool_input` and Copilot's `toolName`/`toolArgs`, and answers in the shape each one expects.
- It prints a decision only when a rule applies. No output means the agent's normal permission flow continues.
- A payload it cannot read is ignored, so the kit never blocks unrelated work. Once a command is recognised as a deploy, an error in the checks denies it.
- To see what an agent sends and what the guard answers, set `CODE_APPS_KIT_DEBUG` to a file path before starting the agent. Each hook call appends one JSON line. Long strings are cut. Off by default.
- The kit sends no telemetry. The git checks compare against the local copy of the remote branch and do not fetch.
- Its one network call is the CLI version check at deploy: `npm view @microsoft/power-apps-cli version`, so the developer's npm registry and proxy settings apply. The answer is cached for 12 hours in the system temp folder. If the lookup fails, the prompt simply has no note; it never blocks a deploy. The installed version is read from `node_modules`, in the app folder or a parent. Set `CODE_APPS_KIT_CLI_LATEST=off` to skip the lookup on a machine without npm access, or `"checkCliVersion": false` in `kit.config.json` for one app.
- The kit does not update the CLI. Microsoft's Copilot Managed Runtime plugin asks the same question about its `ms` CLI; here the developer decides, since an update changes `package.json` and the lock file and has to be committed.

## Verification

```bash
npm ci
npm test
```

runs the tests with `node:test` (Node 22 or later, Git on the path): the hooks against both agents' payload shapes and temporary projects with a local remote, the launcher command through the platform shell, the lint rule with ESLint's `RuleTester`, and the build gate against temporary projects.

Verified on Windows with Node 24, in Claude Code and GitHub Copilot CLI, against a real code app with a Dataverse table and a cloud flow, both in sessions where a person answered the prompts and in headless sessions where every `ask` becomes a denial:

- all tests pass, and the build gate fails on direct network calls, undeclared operations, aliases, data client imports and secrets in a real Vite project, also under `/* eslint-disable */`, while generated code and type-only imports pass
- the hooks deny an edit to a generated file, a `pa app push` to an environment that is not listed, a push without a fresh, committed, pushed and stamped build, and a command that sets the service principal variables
- the hooks raise the kit's prompt for `pa app push` (naming the commit, the environment and an outdated Power Apps CLI), `pa app share`, `pa connection create`, `pa app add data-source` (also when Microsoft's `add-dataverse` skill runs it), `pa app refresh data-source`, a machine-wide install, `kit-files.js apply` (with the plan), an edit to the kit's settings, and a shell command that writes them
- `kit-init` sets up an app in a subfolder of a repository and can run again; `kit-update` finds a missing kit file and stops at the prompt before writing
- a deploy through the kit from a developer machine: the running app's `<meta name="code-app-build">` showed the deployed commit
- GitHub Copilot CLI switches the kit on in a repository whose `.claude/settings.json` declares it, and only there
- testing found agents writing the kit's files through the shell, keeping script paths in shell variables, using Git Bash paths and suggesting a deploy with `!`; each case is now covered by the hooks or the rules, and by a regression test

Not yet checked:

- a person answering yes to a data source prompt from an `/add-*` skill
- GitHub Copilot CLI's `create` tool (only `edit` was observed), and a deploy prompt in Copilot CLI
- `kit-update` writing files after a person answers yes
- the GitHub Actions workflow against a tenant, including the first publish and the sharing with the service principal
- whether Advanced Connector Policies or connector action control stop an action call from a code app

## Sources

Read on 2026-11-14. These change often:

- Claude Code hooks: https://code.claude.com/docs/en/hooks
- GitHub Copilot CLI hooks: https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-hooks-reference
- Publish code apps with a service principal: https://learn.microsoft.com/power-apps/developer/code-apps/how-to/use-service-principal
- Application lifecycle management for code apps: https://learn.microsoft.com/power-apps/developer/code-apps/how-to/alm
- Power Apps CLI command reference (read again 2026-12-07 for the platform-change prompts): https://learn.microsoft.com/power-apps/developer/code-apps/reference/cli
- Content Security Policy for code apps: https://learn.microsoft.com/power-apps/developer/code-apps/how-to/content-security-policy
- Code apps overview and limitations: https://learn.microsoft.com/power-apps/developer/code-apps/overview
- Delegated deployments in Power Platform Pipelines: https://learn.microsoft.com/power-platform/alm/delegated-deployments-setup

Design decisions are in [docs/adr](docs/adr).

## License

MIT. The host detection and payload handling are adapted from Microsoft's `code-apps` plugin (MIT); see [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
