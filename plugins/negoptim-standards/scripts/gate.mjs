#!/usr/bin/env node
// negOptim standards gate (Claude Code hooks). On by default in every Salesforce DX project (sfdx-project.json);
// .negoptim-standards.json changes the settings, and "enabled": false turns it off for that project (see project.mjs).
// start: SessionStart, records what was already in the project, so only this session's changes are checked.
// pre:   before a deploy command or an edit of the gate's own files. stop: before Claude finishes.
// Existing code is never checked or reported: only lines added or modified in this session are in scope.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startSession, computeScope, inScope } from './scope.mjs';
import { findRoot, readConfig, stateDir } from './project.mjs';
const undecidedMod = await import(new URL('./undecided.mjs', import.meta.url)).catch(() => null);

const mode = process.argv[2];
const here = path.dirname(fileURLToPath(import.meta.url));
const block = (msg) => { process.stderr.write(msg + '\n'); process.exit(2); };
const FINDING = /^(ERROR|WARN|INFO) \[([\w-]+)\] (.+?):(\d+) (.*)$/;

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
    const kept = [], notes = [];
    let errors = 0;
    for (const line of r.stdout.split('\n')) {
        const m = FINDING.exec(line.trim());
        if (!m || !inScope(scope.files, m[3], Number(m[4]))) continue;
        if (m[1] === 'INFO') {
            const d = /^(.+?) \((.+?)\): /.exec(m[5]);
            if (d) notes.push({ name: d[1], kind: d[2], file: path.relative(root, path.resolve(root, m[3])), line: Number(m[4]) });
            continue;
        }
        if (m[1] === 'ERROR') errors++;
        kept.push(line.trim());
    }
    // constructs no decision covers: written to negoptim-undecided-syntax.md, never a reason to block
    try { if (undecidedMod) undecidedMod.logUndecided(root, notes); } catch { /* a log problem must not block work */ }
    const log = path.join(stateDir(root), 'findings.log');
    fs.appendFileSync(log, JSON.stringify({ at: new Date().toISOString(), source: 'checker', scope: scope.mode, errors, findings: kept }) + '\n');
    return { status: errors ? 1 : 0, text: kept.join('\n'), scope, undecided: new Set(notes.map((n) => n.name)).size };
}

const HELP = 'Fix each ERROR at its line, using the approved alternative it names, then retry. Fix only the listed lines, which are the code this session changed: '
    + 'do not change other code, and do not fix existing problems elsewhere. If an unapproved construct is the only valid option, do NOT use it silently: '
    + 'write the case to negoptim-exception-requests.md (file, decision id, reason, alternatives tried), stop and ask the user to get the Tech Lead\'s approval.';

// Commands that change an org or its data or configuration. They always need the developer's approval (Claude Code asks),
// even when every check passes and even in repositories without the gate. Read-only commands (query, retrieve, describe,
// test runs, org login) are not listed.
const ORG_WRITE = /\b(sf|sfdx)\s+(project\s+deploy(?!\s+(preview|report)\b)|deploy\b|metadata\s+(deploy|create|update|delete)|data\s+(create|update|upsert|delete|import)|apex\s+run\b(?!\s+test\b)|org\s+(create|delete|assign)|package\s+(install|uninstall)|user\s+(create|update)|config\s+set)|force:(source:deploy|source:push|mdapi:deploy|data:|apex:execute)|\bdeploy\.(mjs|js|sh|ps1)\b/i;
// The same command however the CLI is called: quoted ('sf'), by path (C:\...\sf.cmd), as sf.exe or through npx @salesforce/cli.
const normalize = (cmd) => cmd
    .replace(/["'`]/g, ' ')
    .replace(/(?:\bnpx\s+(?:-y\s+|--yes\s+)?)?@salesforce\/cli\b/gi, ' sf ')
    .replace(/[^\s;&|()]*[\\/](sf|sfdx)(?:\.(?:cmd|exe|ps1))?(?=\s|$)/gi, ' $1')
    .replace(/\b(sf|sfdx)\.(?:cmd|exe|ps1)\b/gi, '$1')
    .replace(/\s+/g, ' ');
// A check-only deployment (validation) does not change the org: it is checked like a deployment but needs no approval.
// (-c means check-only only for the old force: commands; in sf it means --ignore-conflicts.)
const isValidation = (c) => /--dry-run\b|--check-only\b|\bdeploy\s+validate\b|force:\S*deploy\b[^|;&\n]*\s-c\b/i.test(c);
const isDeployCmd = (c) => /\b(sf|sfdx)\b[^|;&\n]*\bdeploy\b(?!\s+(preview|report)\b)/i.test(c) || /\bdeploy\.(mjs|js|sh|ps1)\b/i.test(c) || /force:(source|mdapi):deploy/i.test(c);
// A deployment that really changes the org (not a dry run, validation, report or preview).
const isRealDeploy = (c) => isDeployCmd(c) && !/\bdeploy\s+validate\b/i.test(c) && !isValidation(c);
// Modes in which Claude Code shows the developer an approval prompt. In other modes (bypassPermissions, auto, dontAsk)
// an "ask" may not reach the developer, so the command is refused instead and the developer runs it.
const PROMPTING_MODES = new Set(['default', 'acceptEdits', 'plan']);
const askApproval = (cmd, permissionMode, undecided = 0) => {
    const short = cmd.length > 140 ? cmd.slice(0, 140) + '…' : cmd;
    const prompts = !permissionMode || PROMPTING_MODES.has(permissionMode);
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: prompts ? 'ask' : 'deny',
        permissionDecisionReason: prompts
            ? `This command changes a Salesforce org (${short}). Approve it yourself before it runs; checks have been run first.`
              + (undecided ? ` ${undecided} construct(s) no decision covers were logged in negoptim-undecided-syntax.md for the Tech Lead.` : '')
            : `This command changes a Salesforce org (${short}). The current permission mode (${permissionMode}) would run it without asking the developer, so it was stopped. `
              + 'Ask the developer to run it themselves, or to switch to a mode that asks for approval (default or acceptEdits) and retry.' } }));
    process.exit(0);
};

try {
    if (process.env.NEGOPTIM_REVIEWER) process.exit(0); // the AI reviewer's own session is never gated
    const input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
    const rawCmd = (input.tool_input || {}).command || '';
    const cmd = normalize(rawCmd);
    const orgWrite = mode === 'pre' && ['Bash', 'PowerShell'].includes(input.tool_name) && ORG_WRITE.test(cmd) && !isValidation(cmd);
    const t = input.tool_input || {};
    if (mode === 'pre') {
        // The gate's own files and state are protected everywhere, also where the gate is off, so Claude can neither
        // turn the gate on or off nor change its settings, baseline or exceptions. Only a person changes them.
        const protectedFile = /\.negoptim-(standards|exceptions|baseline|known-syntax)\.json|[\\/]\.negoptim[\\/]/;
        const isFileTool = ['Edit', 'Write', 'NotebookEdit', 'MultiEdit'].includes(input.tool_name);
        if (isFileTool && protectedFile.test(t.file_path || '')) {
            block('negOptim gate: this file is controlled by the gate or the Tech Lead and cannot be changed by Claude. Write a request to negoptim-exception-requests.md instead.');
        }
        // Claude Code settings: Claude must not disable this plugin or all hooks (that would switch the gate off).
        if (isFileTool && /[\\/]\.claude[\\/]settings(\.local)?\.json$/i.test(t.file_path || '')) {
            const touched = `${t.old_string || ''}\n${t.new_string || ''}\n${(t.edits || []).map((e) => `${e.old_string}\n${e.new_string}`).join('\n')}`;
            let before = '';
            try { before = fs.readFileSync(t.file_path, 'utf8'); } catch { /* new file */ }
            const keepsPlugin = (text) => /"negoptim-standards@negoptim"\s*:\s*true/.test(text);
            const disables = /negoptim|disableAllHooks|allowManagedHooksOnly/i.test(touched)
                || /disableAllHooks/.test(t.content || '')
                || (t.content !== undefined && keepsPlugin(before) && !keepsPlugin(t.content));
            if (disables) block('negOptim gate: only a person can turn off the negOptim plugin or Claude Code hooks. Ask the developer; the Tech Lead decides per project with "enabled": false in .negoptim-standards.json.');
        }
        if (/\bclaude\s+plugin\s+(disable|uninstall|remove|rm)\b[^|;&\n]*negoptim|\bclaude\s+plugin\s+marketplace\s+(remove|rm)\s+negoptim\b/i.test(cmd)) {
            block('negOptim gate: only a person can turn off or remove the negOptim plugin.');
        }
        // Reading the gate's files is fine; changing them, or running the gate's own scripts, is not. A redirection counts
        // as a write only when it targets a gate file (2>/dev/null next to "cat .negoptim-standards.json" is fine).
        const gateFiles = /\.negoptim(-(standards|exceptions|baseline|known-syntax)\.json|[\\/]|(?=[\s;|&)]|$))/;
        const redirectsToGate = /(^|[^\d&>])>>?\s*\S*\.negoptim/.test(cmd);
        const writes = /(\btee\b|sed\s+-i|\b(rm|mv|cp|del|copy|move|truncate|touch|chmod)\b|Set-Content|Add-Content|Out-File|Remove-Item|Move-Item|Copy-Item|Clear-Content|New-Item|writeFile|unlink|\[IO\.File\])/i;
        if (redirectsToGate || (gateFiles.test(cmd) && writes.test(cmd)) || /--update-baseline|init-project/.test(cmd)) block('negOptim gate: the gate\'s files and baseline can only be changed by a person.');
        if (/\b(gate|scope|ai-review)\.mjs\b/.test(cmd)) block('negOptim gate: only Claude Code runs the gate scripts. Run check-standards.mjs to check your code.');
    }
    const root = findRoot(input.cwd || process.cwd());
    if (!root) { if (orgWrite) askApproval(rawCmd, input.permission_mode); process.exit(0); }
    if (mode === 'start') {
        // Keeps the baseline of an earlier session while the branch has not moved, so work spread over several sessions
        // is still checked before it is deployed. Tells Claude that the gate is on and how to check its own changes.
        const s = startSession(root);
        process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext:
            `negOptim standards gate is on in this project. Code changed since ${s.startedAt} (${s.kept ? 'an earlier session on this branch' : 'this session'}) `
            + 'is checked before every deployment (pattern checker, then an AI review) and when you finish. Existing code is not checked. '
            + 'Check your own changes with: node <negoptim skill base directory>/../../scripts/check-standards.mjs --changed force-app' } }));
        process.exit(0);
    }
    if (mode === 'post') {
        // After a successful real deployment (which the developer approved), the deployed code becomes the new baseline:
        // from now on only changes made after this deployment are checked. Dry runs, validations, reports, failures,
        // failing tests and interrupted commands never reset it. Claude Code gives hooks no exit code, so the output is read.
        if (!['Bash', 'PowerShell'].includes(input.tool_name) || !isRealDeploy(cmd)) process.exit(0);
        const res = input.tool_response || {};
        const out = `${res.stdout || ''}\n${res.stderr || ''}`.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
        const succeeded = /Status:\s*Succeeded|Deployed Source|"success":\s*true/.test(out);
        const notReal = /Dry-run|"checkOnly":\s*true|Status:\s*Failed|Component Failures|Failing:\s*[1-9]|"success":\s*false/i.test(out);
        if (res.interrupted || !succeeded || notReal) process.exit(0);
        startSession(root, { force: true });
        process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse',
            additionalContext: 'negOptim: the deployment succeeded, so a new baseline was recorded. From now on only changes made after this deployment are checked.' } }));
        process.exit(0);
    }
    if (mode === 'pre') {
        if (!['Bash', 'PowerShell'].includes(input.tool_name)) process.exit(0);
        if (!isDeployCmd(cmd)) { if (orgWrite) askApproval(rawCmd, input.permission_mode); process.exit(0); }
        const r = check(root);
        if (r.status === 3) block(`negOptim gate could not check this session's changes, so the deployment is blocked.\n${r.text}`);
        if (r.status === 1) block(`negOptim gate BLOCKED this deployment. Only code changed in this session is checked.\n${r.text}\n${HELP}`);
        const cfg = readConfig(root);
        const ai = cfg.aiReview || 'required';
        if (ai !== 'off') {
            const a = spawnSync(process.execPath, [path.join(here, 'ai-review.mjs'), root], { encoding: 'utf8', timeout: 540000, maxBuffer: 20e6 });
            if (a.status === 1) block(`negOptim AI review BLOCKED this deployment. Only code changed in this session is reviewed.\n${a.stdout.slice(-6000)}\n${HELP}`);
            if (a.status !== 0 && ai === 'required') block(`negOptim gate: the AI review could not run, so the deployment is blocked.\n${(a.stdout || a.stderr || a.error?.message || '').slice(-1500)}\nAsk the user to check that the claude CLI is logged in, or to set "aiReview": "advisory" in .negoptim-standards.json (Tech Lead decision).`);
        }
        if (orgWrite) askApproval(rawCmd, input.permission_mode, r.undecided);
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
