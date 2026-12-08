# 0005: The repository declares the kit for both agents

Date: 2026-12-07. Status: proposed.

## Context

The kit is a plugin installed in each developer's coding agent. A project folder holds only the files the kit writes there (ADR 0004), so nothing in a cloned repository told a new developer, or their agent, that the kit belongs to it.

Both agents read a repository-level declaration (docs read 2026-12-07):

- Claude Code reads `extraKnownMarketplaces` and `enabledPlugins` from `.claude/settings.json` in the folder a session starts in, not from parent folders. The marketplaces are registered after the developer trusts the folder. The plugins are not installed by the file: each developer runs `claude plugin install <plugin>@<marketplace> --scope project` once per clone.
- GitHub Copilot CLI reads the same two keys from `.claude/settings.json` (and from `.github/copilot/settings.json`), and installs and activates the enabled plugins in that repository only. How the two Copilot files rank against each other is not documented.

## Decision

- `kit-files.js` owns four keys in `.claude/settings.json` at the repository root: the `code-apps-kit` and `power-platform-skills` marketplaces, and `code-apps-kit@code-apps-kit` and `code-apps-preview@power-platform-skills` enabled. Other keys are the project's. One file serves both agents, so the kit does not write `.github/copilot/settings.json`.
- The kit's marketplace source is a parameter (`--marketplace`), remembered in `kit.manifest.json`: `Gakinchi/code-apps-kit` by default, or an organisation's own copy as `owner/repo`, a git URL or a folder.
- Edits by the agent to `.claude/settings.json`, `.claude/settings.local.json` and `.github/copilot/settings*.json` raise a confirmation prompt when a code app lives in that repository, since these files can switch the kit or all hooks off. CODEOWNERS covers the shared files.
- A repository file is a declaration, not enforcement: a developer can change it. Mandatory use is a managed-settings (Claude Code) or MDM (Copilot CLI) decision for the organisation, described in the README and not automated.

## Consequences

- Developers start the agent in the repository root, so Claude Code sees the file.
- A marketplace name is unique per user. A developer who already has a `code-apps-kit` marketplace from another source (for example the kit's own authors, from a local folder) should run `kit-init` with that same source. What Claude Code does when a project declares the same name with another source is not documented.
- The `extraKnownMarketplaces` source fields for Copilot CLI (`repo`, `url`, `path`) are taken from Claude Code's documentation; GitHub's documentation names the source types but gives no full example.
