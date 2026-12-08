#!/usr/bin/env node
// negOptim standards gate (Claude Code hooks). Active only in projects that contain .negoptim-standards.json.
// start: SessionStart, records what was already in the project, so only this session's changes are checked.
// pre:   before a deploy command or an edit of the gate's own files. stop: before Claude finishes.
// Existing code is never checked or reported: only lines added or modified in this session are in scope.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startSession, computeScope, inScope } from './scope.mjs';

const mode = process.argv[2];
const here = path.dirname(fileURLToPath(import.meta.url));
const block = (msg) => { process.stderr.write(msg + '\n'); process.exit(2); };
const FINDING = /^(ERROR|WARN) \[([\w-]+)\] (.+?):(\d+) (.*)$/;

function findRoot(dir) {
    // accept Git Bash style paths (/c/Users/...) as well as Windows and POSIX paths
    if (process.platform === 'win32' && /^\/[a-zA-Z]\//.test(dir)) dir = `${dir[1]}:${dir.slice(2)}`;
    for (let d = path.resolve(dir); ; d = path.dirname(d)) {
        if (fs.existsSync(path.join(d, '.negoptim-standards.json'))) return d;
        if (path.dirname(d) === d) return null;
    }
}

function packageDirs(root) {
    const project = path.join(root, 'sfdx-project.json');
    return fs.existsSync(project) ? JSON.parse(fs.readFileSync(project, 'utf8')).packageDirectories.map((p) => p.path) : ['force-app'];
}

// Checks only the code changed in this session. Returns { status: 0 pass | 1 errors | 3 could not check, text, scope }.
function check(root) {
    const scope = computeScope(root, packageDirs(root));
    if (scope.mode === 'none') return { status: 3, text: scope.note, scope };
    const targets = [...scope.files.keys()];
    if (!targets.length) return { status: 0, text: '', scope };
    const r = spawnSync(process.execPath, [path.join(here, 'check-standards.mjs'), '--root', root, ...targets], { encoding: 'utf8', maxBuffer: 20e6 });
    if (!(r.stdout || '').includes('files checked')) return { status: 3, text: (r.stderr || r.stdout || 'checker failed').slice(-1500), scope };
    const kept = [];
    let errors = 0;
    for (const line of r.stdout.split('\n')) {
        const m = FINDING.exec(line.trim());
        if (!m || !inScope(scope.files, m[3], Number(m[4]))) continue;
        if (m[1] === 'ERROR') errors++;
        kept.push(line.trim());
    }
    const log = path.join(root, '.negoptim', 'findings.log');
    fs.mkdirSync(path.dirname(log), { recursive: true });
    fs.appendFileSync(log, JSON.stringify({ at: new Date().toISOString(), source: 'checker', scope: scope.mode, errors, findings: kept }) + '\n');
    return { status: errors ? 1 : 0, text: kept.join('\n'), scope };
}

const HELP = 'Fix each ERROR at its line, using the approved alternative it names, then retry. Fix only the listed lines, which are the code this session changed: '
    + 'do not change other code, and do not fix existing problems elsewhere. If an unapproved construct is the only valid option, do NOT use it silently: '
    + 'write the case to negoptim-exception-requests.md (file, decision id, reason, alternatives tried), stop and ask the user to get the Tech Lead\'s approval.';

// Commands that change an org or its data or configuration. They always need the developer's approval (Claude Code asks),
// even when every check passes and even in repositories without the gate. Read-only commands (query, retrieve, describe,
// test runs, org login) are not listed.
const ORG_WRITE = /\b(sf|sfdx)(\.cmd)?\s+(project\s+deploy(?!\s+(preview|report)\b)|deploy\b|metadata\s+(deploy|create|update|delete)|data\s+(create|update|upsert|delete|import)|apex\s+run\b(?!\s+test\b)|org\s+(create|delete|assign)|package\s+(install|uninstall)|user\s+(create|update)|config\s+set)|force:(source:deploy|source:push|mdapi:deploy|data:|apex:execute)|\bdeploy\.(mjs|js|sh|ps1)\b/i;
// Modes in which Claude Code shows the developer an approval prompt. In other modes (bypassPermissions, auto, dontAsk)
// an "ask" may not reach the developer, so the command is refused instead and the developer runs it.
const PROMPTING_MODES = new Set(['default', 'acceptEdits', 'plan']);
const askApproval = (cmd, permissionMode) => {
    const short = cmd.length > 140 ? cmd.slice(0, 140) + '…' : cmd;
    const prompts = !permissionMode || PROMPTING_MODES.has(permissionMode);
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: prompts ? 'ask' : 'deny',
        permissionDecisionReason: prompts
            ? `This command changes a Salesforce org (${short}). Approve it yourself before it runs; checks have been run first.`
            : `This command changes a Salesforce org (${short}). The current permission mode (${permissionMode}) would run it without asking the developer, so it was stopped. `
              + 'Ask the developer to run it themselves, or to switch to a mode that asks for approval (default or acceptEdits) and retry.' } }));
    process.exit(0);
};

try {
    if (process.env.NEGOPTIM_REVIEWER) process.exit(0); // the AI reviewer's own session is never gated
    const input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
    const cmd = (input.tool_input || {}).command || '';
    const orgWrite = mode === 'pre' && ['Bash', 'PowerShell'].includes(input.tool_name) && ORG_WRITE.test(cmd);
    const root = findRoot(input.cwd || process.cwd());
    if (!root) { if (orgWrite) askApproval(cmd, input.permission_mode); process.exit(0); }
    if (mode === 'start') { startSession(root); process.exit(0); }
    if (mode === 'pre') {
        const t = input.tool_input || {};
        const protectedFile = /\.negoptim-(standards|exceptions|baseline)\.json/;
        if (['Edit', 'Write', 'NotebookEdit'].includes(input.tool_name)) {
            if (protectedFile.test(t.file_path || '')) block('negOptim gate: this file is controlled by the Tech Lead. Write a request to negoptim-exception-requests.md instead.');
            process.exit(0);
        }
        // reading the gate's files is fine; changing them is not
        const writes = /(>|\btee\b|sed\s+-i|\b(rm|mv|cp|del|copy|move|truncate)\b|Set-Content|Add-Content|Out-File|Remove-Item|Move-Item|Copy-Item|writeFile|unlink)/i;
        if ((protectedFile.test(cmd) && writes.test(cmd)) || /--update-baseline|init-project/.test(cmd)) block('negOptim gate: baseline and exception files can only be changed by a person.');
        const isDeploy = /\b(sf|sfdx)(\.cmd)?\b[^|;&\n]*\bdeploy\b(?!\s+(preview|report)\b)/.test(cmd) || /\bdeploy\.(mjs|js|sh|ps1)\b/.test(cmd) || /force:(source|mdapi):deploy/.test(cmd);
        if (!isDeploy) { if (orgWrite) askApproval(cmd, input.permission_mode); process.exit(0); }
        const r = check(root);
        if (r.status === 3) block(`negOptim gate could not check this session's changes, so the deployment is blocked.\n${r.text}`);
        if (r.status === 1) block(`negOptim gate BLOCKED this deployment. Only code changed in this session is checked.\n${r.text}\n${HELP}`);
        const cfg = JSON.parse(fs.readFileSync(path.join(root, '.negoptim-standards.json'), 'utf8') || '{}');
        const ai = cfg.aiReview || 'required';
        if (ai !== 'off') {
            const a = spawnSync(process.execPath, [path.join(here, 'ai-review.mjs'), root], { encoding: 'utf8', timeout: 540000, maxBuffer: 20e6 });
            if (a.status === 1) block(`negOptim AI review BLOCKED this deployment. Only code changed in this session is reviewed.\n${a.stdout.slice(-6000)}\n${HELP}`);
            if (a.status !== 0 && ai === 'required') block(`negOptim gate: the AI review could not run, so the deployment is blocked.\n${(a.stdout || a.stderr || a.error?.message || '').slice(-1500)}\nAsk the user to check that the claude CLI is logged in, or to set "aiReview": "advisory" in .negoptim-standards.json (Tech Lead decision).`);
        }
        if (orgWrite) askApproval(cmd, input.permission_mode);
        process.exit(0);
    }
    if (mode === 'stop') {
        if (input.stop_hook_active) process.exit(0); // one forced retry, then hand over to the person
        const r = check(root);
        if (r.status === 3) block(`negOptim gate could not check this session's changes.\n${r.text}`);
        if (r.status === 1) block(`negOptim standards are not met yet for this session's changes.\n${r.text}\n${HELP}`);
        process.exit(0);
    }
    process.exit(0);
} catch (e) {
    block(`negOptim gate could not run, so the action is blocked: ${e.message}`);
}
