# 0001: A companion plugin, not a fork

Date: 2026-11-14. Status: accepted.

## Context

Microsoft ships a plugin for code apps (`code-apps-preview` in `microsoft/power-platform-skills`, MIT). It holds the workflows: create an app, add a data source, deploy. Its safety rules are instruction text, and its only hook tags CLI calls for telemetry. The repository changes several times a week.

A team of developers building code apps with their own coding agents needs rules that hold, for Claude Code and GitHub Copilot CLI.

Three options were considered:

1. Fork Microsoft's plugin and tighten its skills.
2. Build a separate plugin that runs next to Microsoft's and adds guards.
3. Build an agent with the Foundry SDK, hosted in the team's own Microsoft Foundry project.

## Decision

Option 2. The kit is a companion plugin. It contains guard hooks, a rules skill that overrides Microsoft's instructions where they differ, a lint preset, and two small skills for project setup and pre-deploy checks. It does not copy Microsoft's workflow skills.

## Reasons

- A fork drifts. Every Microsoft change to a workflow would need a merge, and the team would run stale CLI guidance in between.
- Hooks are independent of the skill text. They fire on the command, whichever skill produced it, so the kit does not need to own the workflow to guard it.
- A plugin runs in the developer's own agent, as the developer. A hosted agent deploys as a service principal (`pa app push` with `PA_CLI_USE_SP_AUTH`, client secret only, and the maker must first share the app with it), needs a container with Node, Git and the CLI, and builds on Agent Framework packages that are still prerelease. Claude models in Foundry have no EU data zone. (Microsoft Learn, read 2026-11-14.)

## Consequences

- The kit depends on Microsoft's plugin being installed. Without it the rules still apply, but there are no workflows.
- Microsoft's baseline deploy in `/create-code-app` is "pre-approved" in its skill text. The kit's hook asks anyway. The rules skill tells the agent that this is expected.
- One Microsoft skill step patches a generated file (`add-azuredevops`). The kit denies that edit; the developer makes it by hand.
- The skills use the Agent Skills format, and the rule checks are plain functions in `hooks/lib/rules.js`. A hosted agent could later load the same skills and call the same functions from tool-call middleware.
