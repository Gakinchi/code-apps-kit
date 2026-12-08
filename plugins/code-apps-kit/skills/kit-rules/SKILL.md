---
name: kit-rules
description: Rules for any work in a Power Apps code app project (a folder with power.config.json) - creating, changing, building or deploying with the pa / power-apps CLI. Load before running /create-code-app, /deploy or an /add-* skill, before editing files in src/, and whenever a code-apps-kit hook denies or asks about a command.
---

# Code Apps kit rules

Read [rules.md](../../shared/rules.md) now and follow it for the rest of the task. Resolve that link relative to this file, not the project directory.

How the rules reach you:

- **Hooks** run before shell commands and file edits. They deny a deploy to an environment that is not listed, from unbuilt, uncommitted or unpushed code, or as a service principal. They deny edits to generated files. They raise a confirmation prompt for `pa app push`, for `pa app share`, `pa connection create` and the commands that add, remove or refresh data sources, for machine-wide installs, and for changes to the kit's settings and files. A denial or prompt comes with a reason that starts with `[code-apps-kit]`.
- **Lint** fails `npm run build` on direct network calls, on connector operations that are not declared in `kit.config.json` and on secrets in the bundle, once the project is set up with `/kit-init`.
- **Instructions** are everything else in `rules.md`.

## A project that is not set up

If the project has no `kit.config.json` or no `eslint.code-apps-kit.js`, it has not been set up. Tell the developer and offer to run `/kit-init`. Until then every `pa app push` is denied, because no environment is listed.

For a new app, this changes the order in `/create-code-app`: run `/kit-init` right after `pa app init` has written `power.config.json`, and before the first deploy. The first deploy has to come from the developer's machine, since the pipeline's service principal can only update an app that already exists.

## A project whose kit files are out of date

If `kit-check` or `kit.manifest.json` shows a kit version older than the installed plugin, offer `/kit-update`. Do not copy templates by hand.

## When a data source is added

The `pa app add` command in an `/add-*` skill raises the kit's confirmation prompt (rule 8). Let the prompt ask; do not ask a second time in chat. If the skill wants to create tables, columns or lists in the environment, show what it will create first (rule 10).

After an `/add-*` skill, the new service has no declared operations and the build fails on the first call to it. Propose the exact operations the new code calls, wait for the developer, and add them to `allowedOperations` in `kit.config.json`.

## When a hook denies a command

Fix what the reason names and run the same command again. Do not work around it.
