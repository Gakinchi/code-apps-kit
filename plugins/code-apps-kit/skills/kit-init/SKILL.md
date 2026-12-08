---
name: kit-init
description: Set up a Power Apps code app project for the Code Apps kit, or finish a setup that stopped halfway - kit.config.json with allowed environments and declared connector operations, the kit's files (ESLint preset, build stamp, workflow, CODEOWNERS and AGENTS.md blocks) recorded in kit.manifest.json, and lint and stamp in the build script. Safe to run again. Use when the developer asks to add the kit to a project, or when kit-rules or kit-check reports that a project is not set up.
---

# Set up a project for the Code Apps kit

Shared rules: [rules.md](../../shared/rules.md). The file writer is [kit-files.js](../../scripts/kit-files.js). Resolve both relative to this file, and call the script by its absolute path, written below as `<kit-files>`. Write that path out in every command, and do not keep it in a shell variable: the kit's hook reads the command text to show the plan before `apply`.

Run from the app folder (the folder with `power.config.json`). In a repository with several apps, run this once per app.

Every step starts with a check. A step whose check passes is reported as done and skipped, so the skill can run again after a failure or on a project that is partly set up. Nothing the project already has is replaced without the developer's approval.

Collect the answers in step 2, show the full list of changes in step 3, and wait for approval before writing anything. Writing `kit.config.json` and running `<kit-files> apply` raise a confirmation prompt from the kit's hook; that is expected.

## 1. Check the project

- `power.config.json` exists. If not, this is not an initialised code app: stop and point to `/create-code-app`.
- `git rev-parse --is-inside-work-tree` succeeds and `git remote -v` lists a remote. If either is missing, tell the developer and stop; creating a repository or a remote is their call.
- `package.json` has a `build` script and `eslint` is installed in the project (`npx --no-install eslint --version`). If not, stop and describe what you found.
- Run `node <kit-files> plan` and keep its output for step 3. It reads only.

## 2. Ask and infer

Skip a question whose answer is already in the project.

**Allowed environments.** Done when `kit.config.json` has `allowedEnvironments`. Otherwise read `environmentId` from `power.config.json` and ask:

> "Local `pa app push` will be allowed only to the environments you list. `power.config.json` points at `<id>`. Is that a development environment that developers may deploy to from their own machine? Any others?"

Do not look environments up and do not decide what kind of environment an ID is. If the developer says none, write an empty list: all deploys then go through the pipeline.

**Declared operations.** Done when `kit.config.json` has `allowedOperations`. Otherwise find what the app calls today:

```bash
grep -rhoE '\b[A-Za-z0-9_]+Service\.[A-Za-z0-9_]+' src --include=*.ts --include=*.tsx --include=*.js --include=*.jsx --include=*.vue --include=*.svelte --exclude-dir=generated | sort -u
```

Keep only names that are generated services (a file exists in `src/generated/services/`). Propose exactly that list, per service, and say what it permits:

> "From the code, the app reads and creates orders and sends mail. I'd declare `OrdersService: getAll, create` and `MailService: SendEmailV2`. Anything else it should be allowed to call?"

Never declare every operation a service has. If the app calls nothing yet, write `{}` and say that each new call must be declared when it is added.

**Where the kit comes from.** Done when `kit.manifest.json` has `params.marketplace`. Otherwise ask:

> "The repository's `.claude/settings.json` will tell Claude Code and GitHub Copilot CLI to use the Code Apps kit and Microsoft's `code-apps-preview` plugin. Should it fetch the kit from `Gakinchi/code-apps-kit`, or from your organisation's own copy (a GitHub `owner/repo`, a git URL)?"

Pass the answer as `--marketplace`. Do not pick a fork for the developer.

**Code owner.** Done when `kit.manifest.json` has `params.owner` other than `@OWNER`. Otherwise ask which GitHub user or team reviews changes to the kit's rules. Do not invent a handle. If the developer has none yet, use `@OWNER` and say so in the report.

## 3. Propose the changes

List each step with its state (done, or what will change), in one message, followed by the question:

1. `kit.config.json`: done when it exists and parses. Otherwise from the [template](../../templates/kit.config.json), with `allowedEnvironments` and `allowedOperations` from step 2. If it exists, add only the missing keys from step 2.
2. The kit's files, from `node <kit-files> plan --owner <owner> --marketplace <source>`: the kit's keys in `.claude/settings.json` at the repository root (the kit's marketplace and Microsoft's `power-platform-skills`, and `code-apps-kit` and `code-apps-preview` enabled; every other key in the file stays as it is), the ESLint preset `eslint.code-apps-kit.js`, the build stamp `code-apps-kit-stamp.mjs`, a block in `AGENTS.md`, `.github/workflows/code-app.yml` at the repository root with `APP_DIR` set to the app folder, and a block for this app in `.github/CODEOWNERS`. Show the plan's lines as they are. A line that says `kept` is a file that differs from the kit's version: show the difference (`git diff --no-index <kit template> <file>`) and ask whether to keep it or replace it with `--force`. Never pass `--force` without that answer. For the workflow, `--force` does not apply: in a repository with several apps, the developer adds a job per app by hand.
3. `package.json`: done when the `build` script starts with `eslint -c eslint.code-apps-kit.js src` and ends with `node code-apps-kit-stamp.mjs`. Otherwise add what is missing and keep whatever the script already runs, for example `"build": "eslint -c eslint.code-apps-kit.js src && tsc -b && vite build && node code-apps-kit-stamp.mjs"`. The gate runs only the kit's rules, so lint errors the project already has do not start failing the build.
4. `eslint.config.js` (optional, for the same findings in the editor and in `npm run lint`): done when it already spreads `codeAppsKit`. Otherwise, if the project has a flat config, import the preset and add it as the last entries:
   ```js
   import { codeAppsKit } from './eslint.code-apps-kit.js'
   // ...
   export default defineConfig([
     // existing entries
     ...codeAppsKit,
   ])
   ```
5. `.gitignore`: done when the build output folder (`dist`) is listed.

## 4. Apply and verify

- Write `kit.config.json`, run `node <kit-files> apply --owner <owner> --marketplace <source>` (with `--force` only where the developer said replace), and make the edits in steps 3.3 to 3.5.
- Run `node <kit-files> plan` again. Every line should say `current`, or `kept` where the developer chose to keep a file.
- Run `npm run build`. If the gate reports findings in code the project already has (direct network calls, `@microsoft/power-apps/data` imports, undeclared operations, secrets), do not stop the setup and do not rewrite the code. List them per rule and file with line numbers, and say that `npm run build` fails until each is fixed or, for an operation, declared. Inline `eslint-disable` comments have no effect on the gate.
- A build that passes prints `build stamped: <commit>-dirty`, since the kit's files are not committed yet. That is expected: after the commit, the next `npm run build` stamps a clean commit.
- Show `git status --short` and propose a commit message that names the files. Commit only after approval, staging files by name.

## 5. Report

- Each step: done before, done now, or kept as it was.
- The declared operations per service, and which environments allow a local deploy.
- The gate's findings from step 4, if any: the first thing to fix.
- What the developer still has to do by hand, because the kit cannot: create the GitHub environment `code-app-dev` with reviewers and the three service principal secrets, share the app with the service principal once (`pa app share --principal <enterprise-application-object-id> --access edit`; the hook asks first), and turn on "Require review from Code Owners" on `main`.
- How the team gets the kit from the repository, once `.claude/settings.json` is committed:
  - Start the coding agent in the repository root and accept the folder trust prompt. Claude Code reads `.claude/settings.json` only from the folder the session starts in.
  - GitHub Copilot CLI installs the enabled plugins for this repository by itself.
  - Claude Code registers the marketplaces after trust but does not install the plugins: each developer runs `claude plugin install code-apps-kit@code-apps-kit --scope project` and `claude plugin install code-apps-preview@power-platform-skills --scope project` once per clone, or `--scope user` for every project.
  - A private kit repository needs the developer's git credentials for it (for GitHub: `gh auth login` and `gh auth setup-git`).
- That the workflow has not been run yet.
