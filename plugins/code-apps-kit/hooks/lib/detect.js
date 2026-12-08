'use strict';

// Recognises the commands the kit guards. This is pattern matching on the
// command text, not a shell parser: it catches the forms a coding agent writes,
// and it is not a defence against someone who hides a command on purpose
// (for example inside `bash -c "..."` or a script file).

// Quoted text with whitespace is prose or an argument (a commit message, an
// echo), so blank it. A quoted single token is usually a path, so unquote it.
function sanitize(command) {
  return command.replace(/"((?:[^"\\]|\\.)*)"|'([^']*)'/g, (match, dq, sq) => {
    const inner = dq !== undefined ? dq : sq;
    return /\s/.test(inner) ? '""' : inner;
  });
}

const BOUNDARY = String.raw`(?:^|[\s;&|(])`;
const CLI = String.raw`(?:\$\{?PA\}?|(?:[^\s;&|()]*[\\/])?(?:pa|power-apps)(?:\.cmd|\.exe|\.ps1)?)`;
const PUSH = new RegExp(`${BOUNDARY}${CLI}\\s+(?:app\\s+)?push(?=$|[\\s;&|)])([^;&|\\r\\n]*)`, 'i');

// True for `pa app push` and the flat `power-apps push`, however the binary is
// reached (npx --no-install, ./node_modules/.bin, $PA). False for `--help`.
function isPush(command) {
  const match = PUSH.exec(sanitize(command));
  if (!match) return false;
  return !/(?:^|\s)(?:--help|-h)(?:\s|$)/.test(match[1]);
}

// Power Apps CLI commands that change something outside the repository, or
// that change which connector operations the generated code contains
// (Microsoft Learn, "Power Apps CLI command reference", read 2026-12-07).
const PLATFORM_COMMANDS = [
  { group: 'app', verb: 'share', what: 'share' },
  { group: 'connection', verb: 'create', what: 'connection' },
  { group: 'app', verb: 'add', target: 'data-source', what: 'add' },
  { group: 'app', verb: 'add', target: 'dataverse-api', what: 'add' },
  { group: 'app', verb: 'add', target: 'flow', what: 'add' },
  { group: 'app', verb: 'remove', target: 'data-source', what: 'remove' },
  { group: 'app', verb: 'remove', target: 'flow', what: 'remove' },
  { group: 'app', verb: 'refresh', target: 'data-source', what: 'refresh' },
];

const WORD = String.raw`(?=$|[\s;&|)])`;

// Reads `--name value`, `--name=value` and `--name "two words"` from the
// original command text (quotes kept, since prompt text should show them).
function option(args, name) {
  const pattern = new RegExp(String.raw`(?:^|\s)--${name}(?:=|\s+)("[^"]*"|'[^']*'|[^\s;&|]+)`, 'gi');
  const values = [];
  for (const match of args.matchAll(pattern)) values.push(match[1].replace(/^["']|["']$/g, ''));
  return values;
}

// Returns { name, what, args } for a guarded `pa` command, or null. `name` is
// the command as Learn writes it, for example `pa app add data-source`.
function platformCommand(command) {
  const clean = sanitize(command);
  for (const entry of PLATFORM_COMMANDS) {
    const words = [entry.group, entry.verb, entry.target].filter(Boolean).join(String.raw`\s+`);
    const pattern = new RegExp(`${BOUNDARY}${CLI}\\s+${words}${WORD}([^;&|\\r\\n]*)`, 'i');
    const match = pattern.exec(clean);
    if (!match) continue;
    if (/(?:^|\s)(?:--help|-h)(?:\s|$)/.test(match[1])) return null;
    // Options are read from the original text, so a quoted value keeps its words.
    const original = new RegExp(`${BOUNDARY}${CLI}\\s+${words}${WORD}([^;&|\\r\\n]*)`, 'i').exec(command);
    return {
      name: ['pa', entry.group, entry.verb, entry.target].filter(Boolean).join(' '),
      what: entry.what,
      args: original ? original[1] : match[1],
    };
  }
  return null;
}

// The kit's own file writer: `node .../scripts/kit-files.js apply`. It writes
// the kit's guarded files through the shell, so the hook asks first. Agents
// also put the path in a variable (`KF=.../kit-files.js; node $KF apply`), so
// any command that names the script and has an `apply` word counts.
function isKitFilesApply(command) {
  if (!/kit-files\.js/i.test(command)) return false;
  return /(?:^|[\s;&|(])apply(?=$|[\s;&|)])/i.test(sanitize(command));
}

// True when a shell command writes files: a script call that writes
// (writeFileSync, Set-Content, sed -i ...), a copy or move, or an output
// redirect. Used together with the name of a guarded file, so the hook can ask
// before `node -e "...writeFileSync('kit.config.json')..."` and the like.
const WRITE_CALLS = /\b(?:writeFile(?:Sync)?|appendFile(?:Sync)?|copyFile(?:Sync)?|renameSync|rmSync|unlinkSync|Set-Content|Add-Content|Out-File|Copy-Item|Move-Item|Remove-Item|Rename-Item|WriteAllText|WriteAllLines)\b|\bsed\s+(?:-[a-zA-Z]*i|--in-place)|\b(?:tee|cp|mv|rm|copy|move|del|ren|rename)\s/;

function writesFiles(command) {
  if (WRITE_CALLS.test(command)) return true;
  // An output redirect, not 2>&1 or a comparison inside quoted script text.
  return /(?:^|[^0-9&>=<-])>>?\s*(?!&)[^\s>|&]/.test(sanitize(command));
}

// Returns the tool being installed machine-wide, or null.
function globalInstall(command) {
  const segments = sanitize(command).split(/&&|\|\||[;|\r\n]/);
  for (const raw of segments) {
    const segment = raw.trim().replace(/^sudo\s+/i, '');
    if (/^(?:npm|pnpm)(?:\.cmd|\.exe)?\s/i.test(segment)
      && /\s(?:i|install|add)(?:\s|$)/i.test(segment)
      && /\s(?:-g|--global)(?:\s|$)/.test(segment)) {
      return segment.split(/\s+/)[0].replace(/\.(?:cmd|exe)$/i, '');
    }
    if (/^yarn(?:\.cmd|\.exe)?\s+global\s+add(?:\s|$)/i.test(segment)) return 'yarn';
    if (/^winget(?:\.exe)?\s+install(?:\s|$)/i.test(segment)) return 'winget';
    if (/^choco(?:\.exe)?\s+install(?:\s|$)/i.test(segment)) return 'choco';
  }
  return null;
}

// `cd app && pa app push` runs in ./app, not in the session directory.
function leadingCd(command) {
  const match = /^\s*(?:cd|pushd|Set-Location)\s+(?:"([^"\r\n]+)"|'([^'\r\n]+)'|([^\s;&|]+))\s*(?:&&|;)/i.exec(command);
  return match ? (match[1] || match[2] || match[3]) : null;
}

// Every directory the command changes into, wherever it appears, for example
// inside a subshell: `(cd apps/orders && pa app push)`.
function cdTargets(command) {
  const pattern = /(?:^|[\s;&|(])(?:cd|pushd|Set-Location)\s+(?:"([^"\r\n]+)"|'([^'\r\n]+)'|([^\s;&|)]+))/gi;
  const targets = [];
  for (const match of command.matchAll(pattern)) targets.push(match[1] || match[2] || match[3]);
  return targets;
}

// Setting the variables that make the Power Apps CLI sign in as a service
// principal: `export PA_CLI_USE_SP_AUTH=true`, `$env:PA_CLI_SP_CLIENT_SECRET = "..."`.
function setsServicePrincipal(command) {
  return /\bPA_CLI_(?:USE_SP_AUTH|SP_[A-Z_]+)\b\s*=/i.test(command)
    || /(?:\bsetx\s+|SetEnvironmentVariable\(\s*)['"]?PA_CLI_(?:USE_SP_AUTH|SP_)/i.test(command);
}

module.exports = {
  sanitize, isPush, platformCommand, option, isKitFilesApply, writesFiles, globalInstall, leadingCd, cdTargets, setsServicePrincipal,
};
