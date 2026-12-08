---
name: kit-check
description: Report whether a Power Apps code app project is ready to deploy and healthy under the Code Apps kit - tools, setup, kit files against the installed kit version, lint, declared connector operations, build freshness, git state and whether the environment allows a local deploy - without deploying or changing anything. Use before /deploy or pa app push, when the developer asks "can I deploy", "why was the push blocked" or "is the kit up to date", or after the plugin is updated.
---

# Pre-deploy and health check

Shared rules: [rules.md](../../shared/rules.md) and the file writer [kit-files.js](../../scripts/kit-files.js), resolved relative to this file. Call the script by its absolute path, written below as `<kit-files>`, written out in each command rather than kept in a shell variable.

This skill reads and reports. It does not build, commit, push, update or deploy unless the developer asks after seeing the report.

Run from the app folder and collect:

1. **Tools**: `node --version` is 22 or later, and `git --version` answers. The kit's hooks and scripts need both.
2. **Setup**: `kit.config.json` and `eslint.code-apps-kit.js` exist, and `kit.config.json` parses. If not, say the project is not set up and offer `/kit-init`.
3. **Kit files**: `node <kit-files> plan`. It names the installed kit version and the version in `kit.manifest.json`. Report each line that is not `current`: `add` or `update` means the project is behind the installed kit (offer `/kit-update`); `kept` means the project has changed a kit file, which is information, not an error; no manifest means the project was set up before the manifest existed (offer `/kit-init`, which records what matches).
4. **Kit rules**: `npx --no-install eslint -c eslint.code-apps-kit.js src` exits 0. This is the gate that `npm run build` runs: report undeclared operations, indirect use of generated services, direct network calls and secrets with file and line. The project's own lint (`npm run lint`) is separate; mention its errors in one line, as information, since they do not block a deploy.
5. **Declared operations**: list `allowedOperations` from `kit.config.json` per service, next to what the code calls (`grep -rhoE '\b[A-Za-z0-9_]+Service\.[A-Za-z0-9_]+' src --exclude-dir=generated | sort -u`). Flag operations that are declared and never called; they can be removed.
6. **Build**: `dist/index.html` exists and is newer than every file in `src/`. If not, the next step is `npm run build`.
7. **Git**: `git status --short` is empty, the branch has an upstream, and `git rev-list --count @{u}..HEAD` is 0.
8. **Build stamp**: `dist/build-info.json` exists, `dirty` is false, and `commit` equals `git rev-parse HEAD`. If the stamp is missing, the build script lacks `node code-apps-kit-stamp.mjs` (offer `/kit-init`). If it names another commit or is dirty, the next step is to commit and run `npm run build` again. Report the short commit the next deploy would carry.
9. **Power Apps CLI**: the installed version (`npx --no-install pa --version`, or `version` in `node_modules/@microsoft/power-apps-cli/package.json`) and the latest on npm (`npm view @microsoft/power-apps-cli version`). If the installed one is older, say so as information, with the update command; it does not block a deploy. Do not update it.
10. **Environment**: the `environmentId` in `power.config.json`, and whether it is in `allowedEnvironments`. If it is not, say that this app is deployed by the pipeline after a merge, not from this machine. State the ID; do not look it up or guess what it is.

Report as a short table with one row per check: status, what you saw, and the fix. End with one line: ready to deploy locally, deployed by the pipeline, or the first thing to fix.

The environment, build, git and stamp checks also run in a hook when `pa app push` is called, so a clean report here means the push will reach the confirmation prompt.
