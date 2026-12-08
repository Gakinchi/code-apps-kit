# 0004: Platform changes, secrets in the bundle, and the kit's files in a project

Date: 2026-12-07. Status: proposed.

## Context

A review of what other kits for code apps and coding agents offer showed three gaps that apply to any organisation:

1. The hooks guarded `pa app push` and nothing else, although several other Power Apps CLI commands change something outside the repository.
2. Nothing kept secrets out of the bundle, which every user of the app downloads.
3. `kit-init` copied files into each project, and nothing could tell later whether a copy was still the kit's version, changed in the project, or out of date.

## Decision

### Hooks for commands that change Power Platform

`pa app share`, `pa connection create`, `pa app add data-source`, `pa app add dataverse-api`, `pa app add flow`, `pa app remove data-source`, `pa app remove flow` and `pa app refresh data-source` raise an `ask` inside a code app project. They pass the three tests in ADR 0002: sharing and connections act outside the machine, and a data source changes what the app can reach; the command text decides it; and a wrong prompt costs one click. The prompt names the principals, access, connector, table or flow from the command line, so the developer approves from the prompt alone.

`refresh` has its own wording. Microsoft Learn, "Power Apps CLI command reference" (read 2026-12-07): "Refresh doesn't perform the connector-policy check used by `pa app add data-source`. It can regenerate actions omitted when you added the connector." The declared-operations lint still stops calls to those actions in the build.

One setting, `confirmPlatformChanges`, switches the prompts off for a project. A `kit.config.json` that cannot be read keeps them on.

### Secrets: lint, not a scan of the build output

A lint rule fails the build on a `VITE_` variable named like a secret and on a few value shapes that are almost never anything else (a PEM private key, a JSON Web Token, an Azure Storage account key, a GitHub token). The build gate ignores inline `eslint-disable` comments, so a false alarm must have a reviewed way out: `publicEnvVariables` in `kit.config.json`. The rule does not try to find every secret, and `rules.md` says so.

The build output is not scanned. The stamp script is copied into the project unchanged and is tracked by hash, and a scan in the hook would add a slow step to every deploy for a small gain over the lint.

### The kit's files in a project: a manifest with a hash per file

`scripts/kit-files.js` writes the kit's files and records them in `kit.manifest.json` with a SHA-256 of each, after normalising line endings. A file that still has the recorded hash is the kit's and can be updated; a file with another hash was changed in the project and is kept unless the developer chooses `--force`. Files the kit no longer delivers are removed only when unchanged. `AGENTS.md` and `CODEOWNERS` belong to the project, so the kit owns only a block between markers in them; the CODEOWNERS block is per app, so several apps can share the file. The workflow is one file per repository, so `--force` never takes it over from another app.

`plan` only reads. `apply` writes the kit's guarded files through the shell, which the edit hooks do not see, so the shell hook raises an `ask` for it and shows the plan in the prompt. The manifest itself is a guarded file.

`kit-init` uses the script and checks each step before doing it, so it can run again after a failure or on a project set up by hand. Findings the gate reports in existing code are listed per rule and file, and the setup finishes. `kit-update` runs the same script after the plugin is updated. `kit-check` reports the plan as a health check.

The manifest is named `kit.manifest.json`, next to `kit.config.json`.

## Not decided here

- Size-based workflow, test-first, reviewer agents, an end-of-turn hook and a friction log. They change how the agent works, not which rules hold, and were left for a later decision.
- A design system or visual checks (left out of v1 on 2026-11-14).
