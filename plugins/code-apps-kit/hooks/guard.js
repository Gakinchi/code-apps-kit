'use strict';

// PreToolUse guard for Power Apps Code App projects. Reads one hook payload on
// stdin and prints a decision (deny or ask) only when a kit rule applies.
// Printing nothing leaves the host's normal permission flow untouched.
//
// Failure policy: a payload the guard cannot read is ignored (exit 0, no
// output), so the kit never blocks unrelated work. Once a command is recognised
// as a deploy, an error in the checks denies it (see rules.js).

const fs = require('node:fs');
const { parseEvent, formatDecision } = require('./lib/event.js');
const { checkEdit, checkShell } = require('./lib/rules.js');

function evaluate(payload, env = process.env) {
  const event = parseEvent(payload, env);
  if (!event) return null;
  const result = event.kind === 'edit' ? checkEdit(event) : checkShell(event, env);
  return result ? formatDecision(event, result.decision, result.reason) : null;
}

// Long strings (file contents in a Write payload) are cut, so the trace shows
// the shape of a payload without copying what the agent wrote.
function shorten(value, depth = 0) {
  if (typeof value === 'string') return value.length > 200 ? `${value.slice(0, 200)}… (${value.length} chars)` : value;
  if (Array.isArray(value)) return depth > 4 ? '[…]' : value.slice(0, 20).map((item) => shorten(item, depth + 1));
  if (value && typeof value === 'object') {
    if (depth > 4) return '{…}';
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, shorten(item, depth + 1)]));
  }
  return value;
}

// Diagnostics, off by default. Set CODE_APPS_KIT_DEBUG to a file path to append
// one JSON line per hook call: what the host sent and what the guard answered.
function trace(record, env) {
  const file = env.CODE_APPS_KIT_DEBUG;
  if (!file) return;
  try {
    fs.appendFileSync(file, `${JSON.stringify({ time: new Date().toISOString(), ...record })}\n`);
  } catch {
    // Diagnostics must never affect the decision.
  }
}

function main() {
  const env = process.env;
  let raw = '';
  let payload;
  try {
    raw = fs.readFileSync(0, 'utf8');
    payload = JSON.parse(raw);
  } catch {
    trace({ unreadable: raw.slice(0, 200) }, env);
    return;
  }
  const output = evaluate(payload, env);
  trace({ payload: shorten(payload), output }, env);
  if (output) process.stdout.write(JSON.stringify(output));
}

module.exports = { evaluate, main };
