---
name: kit-update
description: Bring the Code Apps kit's files in a code app project up to the installed kit version - the ESLint preset, the build stamp, the workflow and the kit's blocks in AGENTS.md and CODEOWNERS - keeping local changes unless the developer says otherwise. Use after the code-apps-kit plugin is updated, when kit-check reports kit files that are out of date, or when the developer asks to update the kit in a project.
---

# Update the kit's files in a project

Shared rules: [rules.md](../../shared/rules.md). The file writer is [kit-files.js](../../scripts/kit-files.js). Resolve both relative to this file, and call the script by its absolute path, written below as `<kit-files>`. Write that path out in every command, and do not keep it in a shell variable: the kit's hook reads the command text to show the plan before `apply`.

The plugin's hooks and skills update with the plugin. The files `kit-init` copied into the project do not: `kit.manifest.json` records the hash of each, so this skill can tell what the kit wrote from what the project changed.

Run from the app folder. In a repository with several apps, run it once per app.

1. If `kit.manifest.json` is missing, the project was set up before the manifest existed or by hand. Run `kit-init` instead; it records what matches and asks about the rest.
2. Run `node <kit-files> plan` and show its output as it is. What each state means:
   - `add`, `update`: the kit writes its version. The file was missing or still exactly what the kit wrote before.
   - `current`: nothing to do.
   - `kept`: the project changed the file, or it was never written by the kit. Show the difference (`git diff --no-index <kit template> <file>`, or the block for `AGENTS.md` and `CODEOWNERS`) and ask whether to keep it or replace it.
   - `remove`: the kit no longer delivers the file and the project has not changed it.
3. If nothing changes, say so and stop.
4. Ask for approval in one message that holds the plan and, for each `kept` file, the developer's choice. Then run `node <kit-files> apply`, adding `--force` only if the developer chose to replace every kept file. The kit's hook raises a confirmation prompt with the same plan; that is expected.
5. Run `npm run build`. New kit rules can find problems in code that passed before: list them per rule and file, and do not rewrite code without a plan.
6. Show `git status --short` and propose a commit message such as `Update Code Apps kit files to <version>`. Commit only after approval, staging files by name.

Do not change `kit.config.json` here. A new setting with a default needs no entry; mention any setting the release notes ask the developer to decide.
