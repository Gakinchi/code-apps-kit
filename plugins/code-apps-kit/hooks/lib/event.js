'use strict';

// Normalises a PreToolUse payload from Claude Code or GitHub Copilot CLI into
// one event shape, and formats a decision back in the shape each host expects.
//
// Host detection and the payload handling (tool_name/tool_input versus
// toolName/toolArgs, toolArgs possibly serialised as a JSON string) are adapted
// from microsoft/power-platform-skills, plugins/code-apps/hooks/set-cli-origin.js
// (MIT). See THIRD-PARTY-NOTICES.md.

const SHELL_TOOLS = new Map([
  ['bash', 'bash'], ['sh', 'bash'], ['shell', 'bash'],
  ['powershell', 'powershell'], ['pwsh', 'powershell'],
]);

// Claude Code: Edit, Write, MultiEdit, NotebookEdit. Copilot CLI: edit, create.
const EDIT_TOOLS = new Set([
  'edit', 'write', 'multiedit', 'notebookedit', 'create', 'str_replace_editor',
]);

// Claude Code documents file_path (notebook_path for notebooks). Copilot CLI
// does not document the field name for edit/create, so accept the likely ones.
const PATH_FIELDS = ['file_path', 'notebook_path', 'path', 'filePath', 'filename'];

function hostAgent(env) {
  if (env.CLAUDECODE === '1' || env.CLAUDE_CODE_ENTRYPOINT) return 'claude-code';
  if (env.COPILOT_CLI === '1' || env.COPILOT_AGENT_SESSION_ID) return 'copilot-cli';
  return 'unknown';
}

function parseEvent(payload, env = process.env) {
  if (!payload || typeof payload !== 'object') return null;

  const native = typeof payload.toolName === 'string' && payload.toolArgs !== undefined;
  const host = hostAgent(env);
  // Copilot CLI can also deliver a Claude-shaped event for PascalCase hooks.
  // The native hook file already covers Copilot, so answer only once.
  if (host === 'copilot-cli' && !native) return null;

  const name = native ? payload.toolName : payload.tool_name;
  if (typeof name !== 'string') return null;

  let input = native ? payload.toolArgs : payload.tool_input;
  if (typeof input === 'string') {
    try {
      input = JSON.parse(input);
    } catch {
      return null;
    }
  }
  if (!input || typeof input !== 'object') return null;

  const cwd = typeof payload.cwd === 'string' && payload.cwd ? payload.cwd : process.cwd();
  const key = name.toLowerCase();

  if (SHELL_TOOLS.has(key)) {
    if (typeof input.command !== 'string') return null;
    return { host, native, kind: 'shell', shell: SHELL_TOOLS.get(key), command: input.command, cwd };
  }

  if (EDIT_TOOLS.has(key)) {
    const field = PATH_FIELDS.find((f) => typeof input[f] === 'string' && input[f]);
    if (!field) return null;
    return { host, native, kind: 'edit', filePath: input[field], cwd };
  }

  return null;
}

function formatDecision(event, decision, reason) {
  if (event.native) {
    return { permissionDecision: decision, permissionDecisionReason: reason };
  }
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: decision,
      permissionDecisionReason: reason,
    },
  };
}

module.exports = { hostAgent, parseEvent, formatDecision };
