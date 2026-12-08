# 0002: Which rules are hooks, which are lint, which are instructions

Date: 2026-11-14. Status: accepted.

## Context

On Copilot Managed Runtime the rules an agent follows come in three strengths: instruction text the model reads, hooks in the coding agent, and checks in the CLI and the platform that cannot be bypassed. Code apps have fewer platform checks at build and deploy time: no platform-managed Git repository, no preview build, no per-app action policy for shared connections.

## Decision

A rule becomes a hook or a lint rule when all three hold:

1. Breaking it has an effect outside the developer's machine (a deploy) or damages something the CLI owns (generated code).
2. It can be decided from the command text, the file path or the state of the project folder, without calling a service.
3. A wrong "deny" costs the developer one extra step, not lost work.

Everything else stays an instruction.

| Rule | Strength | Why |
|---|---|---|
| Confirm every `pa app push` | Hook, ask | Updates the live app |
| Fresh build before deploy | Hook, deny | Decidable from file times |
| Clean, pushed tree before deploy | Hook, deny | Decidable from git; code apps have no platform repository, so this is the only link between a deploy and a commit |
| No edits to generated code | Hook, deny | Decidable from the path |
| Confirm machine-wide installs | Hook, ask | Affects the machine beyond the project |
| No direct network calls | Lint | Needs to read code; a build failure is the right moment |
| Plan first, name the environment, never choose a connection, stop on failure, no mock fallback | Instruction | Judgement, not decidable from a command |

## Details that follow from the hosts' documented behaviour (read 2026-11-14)

- Both hosts accept `allow`, `deny` and `ask` from a PreToolUse hook. With several hooks, Claude Code applies `deny` over `ask` over `allow`.
- GitHub Copilot CLI denies the tool call when a command hook crashes or exits non-zero, and lets it through on a timeout. Claude Code blocks on exit code 2. The guard therefore always exits 0 and expresses decisions in JSON, so a bug in the kit cannot block every shell command.
- Fail-open applies only to payloads the guard cannot read. After a command is recognised as a deploy, any error in the checks is a denial.
- `ask` becomes a denial in Copilot's autopilot mode and in non-interactive Claude Code runs. That is accepted: a deploy needs a person.
- The direct-call rule is also enforced by the platform at runtime: the default Content Security Policy for code apps is enforced with `connect-src 'none'`, set per environment. Lint gives the failure at build time and names the file and line; it also keeps holding if an administrator loosens the policy.

## Not decided here

- The allow-list of environments, the service principal rule and declared connector operations came later the same day. See ADR 0003.
- The limit of 10 connectors and 20 connection references per app. Microsoft documents it for canvas apps, not for code apps, so the kit does not state it as a code app rule.
