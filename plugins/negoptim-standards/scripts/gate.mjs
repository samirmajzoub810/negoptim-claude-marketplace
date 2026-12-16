#!/usr/bin/env node
// negOptim standards gate (Claude Code hooks). On by default in every Salesforce DX project (sfdx-project.json);
// .negoptim-standards.json changes the settings, and "enabled": false turns it off for that project (see project.mjs).
// start: SessionStart, records what was already in the project, so only this session's changes are checked.
// pre:   before a deploy command or an edit of the gate's own files. stop: before Claude finishes.
// Existing code is never checked or reported: only lines added or modified in this session are in scope.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startSession } from './scope.mjs';
import { findRoot, readConfig } from './project.mjs';
import { runChecker } from './checks.mjs';

const mode = process.argv[2];
const here = path.dirname(fileURLToPath(import.meta.url));
const block = (msg) => { process.stderr.write(msg + '\n'); process.exit(2); };

const real = (p) => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
const isReviewerDir = (dir) => path.basename(real(dir)).startsWith('negoptim-review-') && real(path.dirname(real(dir))) === real(os.tmpdir());

// Variables that would switch the gate off or replace the reviewer. They are refused in any Claude Code settings file.
const GATE_ENV = /NEGOPTIM_(REVIEWER|CLAUDE_BIN)/;
const settingsWithGateEnv = (root) => [path.join(root, '.claude'), path.join(os.homedir(), '.claude')]
    .flatMap((d) => ['settings.json', 'settings.local.json'].map((f) => path.join(d, f)))
    .find((f) => { try { return GATE_ENV.test(fs.readFileSync(f, 'utf8')); } catch { return false; } });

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

// Public API and component settings need the developer's confirmation (Tech Lead rule): an edit that adds @api to an LWC
// JavaScript file, global to Apex, or a <property> to an LWC js-meta.xml asks the developer first. In modes that would not
// show the question, the edit is refused and Claude must ask in the chat.
const PUBLIC_API = [
    [/[\\/]lwc[\\/][^\\/]+[\\/][^\\/]+\.js$/i, /@api\b/g, '@api'],
    [/\.(cls|trigger)$/i, /\bglobal\b/gi, 'global'],
    [/[\\/]lwc[\\/][^\\/]+[\\/][^\\/]+\.js-meta\.xml$/i, /<property\b/g, 'a new <property>']
];
const codeOnly = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '').replace(/<!--[\s\S]*?-->/g, '');
const count = (re, text) => (codeOnly(text).match(re) || []).length;
function confirmPublicApi(t, permissionMode) {
    const file = t.file_path || '';
    const rule = PUBLIC_API.find(([p]) => p.test(file) && !/__tests__|\.test\.js$/.test(file));
    if (!rule) return;
    const [, re, what] = rule;
    let before = '', after = '';
    if (t.content !== undefined) { try { before = fs.readFileSync(file, 'utf8'); } catch { /* new file */ } after = t.content; }
    else for (const e of [t, ...(t.edits || [])]) { before += `${e.old_string || ''}\n`; after += `${e.new_string || ''}\n`; }
    if (count(re, after) <= count(re, before)) return;
    const prompts = !permissionMode || PROMPTING_MODES.has(permissionMode);
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: prompts ? 'ask' : 'deny',
        permissionDecisionReason: prompts
            ? `negOptim: this edit adds ${what} to ${path.basename(file)}. The standard needs your confirmation for that. Approve only if you want it.`
            : `negOptim: this edit adds ${what} to ${path.basename(file)}, which needs the developer's confirmation. Do not add it on your own and do not work around this: ask the developer in the chat. If they confirm, they add it themselves or switch to a mode that asks (default or acceptEdits) so you can retry; otherwise write the code without it.` } }));
    process.exit(0);
}

try {
    const input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
    // The AI reviewer's own session is never gated. The variable alone is not enough (a settings "env" entry could set it
    // for a normal session): the session must also run in the temporary folder ai-review.mjs creates.
    if (process.env.NEGOPTIM_REVIEWER && isReviewerDir(input.cwd || process.cwd())) process.exit(0);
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
                || /disableAllHooks/.test(t.content || '') || GATE_ENV.test(t.content || '')
                || (t.content !== undefined && keepsPlugin(before) && !keepsPlugin(t.content));
            if (disables) block('negOptim gate: only a person can turn off the negOptim plugin or Claude Code hooks. Ask the developer; the Tech Lead decides per project with "enabled": false in .negoptim-standards.json.');
        }
        if (/\bclaude\s+plugin\s+(disable|uninstall|remove|rm)\b[^|;&\n]*negoptim|\bclaude\s+plugin\s+marketplace\s+(remove|rm)\s+negoptim\b/i.test(cmd)) {
            block('negOptim gate: only a person can turn off or remove the negOptim plugin.');
        }
        // The same protection for shell commands: reading Claude Code settings is fine, writing them is not. This reads the
        // command text, so it stops ordinary attempts only; managed settings are the complete control.
        const namesSettings = /\.claude\b/i.test(cmd) && /\bsettings(\.local)?\.json\b/i.test(cmd);
        const redirectsToSettings = /(^|[^\d&>])>>?\s*\S*settings(\.local)?\.json/i.test(cmd);
        const changes = /(\btee\b|sed\s+(-\S+\s+)*-[a-z]*i|perl\s+-\S*i|\b(rm|mv|cp|del|copy|move|truncate|ren)\b|Set-Content|Add-Content|Out-File|Remove-Item|Move-Item|Copy-Item|Rename-Item|Clear-Content|New-Item|writeFile|write_text|json\.dump|unlink|WriteAll(Text|Lines))/i;
        if (namesSettings && (redirectsToSettings || changes.test(cmd))) block('negOptim gate: Claude Code settings can only be changed by a person through the shell.');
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
        const s = startSession(root, { sessionId: input.session_id || null });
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
        // The deployment may have covered only some files. A new baseline would exempt all of them, so it is recorded only
        // when everything pending still passes the checker.
        if (runChecker(root, { trigger: 'post', sessionId: input.session_id || null }).status !== 0) {
            process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse',
                additionalContext: 'negOptim: the deployment succeeded, but some changed code does not pass the checker, so the baseline was kept and that code is still checked.' } }));
            process.exit(0);
        }
        startSession(root, { force: true, sessionId: input.session_id || null, reason: 'deploy' });
        process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse',
            additionalContext: 'negOptim: the deployment succeeded, so a new baseline was recorded. From now on only changes made after this deployment are checked.' } }));
        process.exit(0);
    }
    if (mode === 'pre') {
        if (['Edit', 'Write', 'MultiEdit'].includes(input.tool_name)) confirmPublicApi(t, input.permission_mode);
        if (!['Bash', 'PowerShell'].includes(input.tool_name)) process.exit(0);
        if (!isDeployCmd(cmd)) { if (orgWrite) askApproval(rawCmd, input.permission_mode); process.exit(0); }
        const envFile = settingsWithGateEnv(root);
        if (envFile) block(`negOptim gate: ${envFile} sets a NEGOPTIM_REVIEWER or NEGOPTIM_CLAUDE_BIN variable, which would bypass the checks, so the deployment is blocked. Ask the developer to remove it.`);
        const r = runChecker(root, { trigger: 'pre', sessionId: input.session_id || null });
        if (r.status === 3) block(`negOptim gate could not check this session's changes, so the deployment is blocked.\n${r.text}`);
        if (r.status === 1) block(`negOptim gate BLOCKED this deployment. Only code changed in this session is checked.\n${r.text}\n${HELP}`);
        const cfg = readConfig(root);
        const ai = cfg.aiReview || 'required';
        if (ai !== 'off') {
            const a = spawnSync(process.execPath, [path.join(here, 'ai-review.mjs'), root], { encoding: 'utf8', timeout: 540000, maxBuffer: 20e6,
                env: { ...process.env, NEGOPTIM_SESSION_ID: input.session_id || '', NEGOPTIM_TRIGGER: 'pre' } });
            if (a.status === 1) block(`negOptim AI review BLOCKED this deployment. Only code changed in this session is reviewed.\n${a.stdout.slice(-6000)}\n${HELP}`);
            if (a.status !== 0 && ai === 'required') block(`negOptim gate: the AI review could not run, so the deployment is blocked.\n${(a.stdout || a.stderr || a.error?.message || '').slice(-1500)}\nAsk the user to check that the claude CLI is logged in, or to set "aiReview": "advisory" in .negoptim-standards.json (Tech Lead decision).`);
        }
        if (orgWrite) askApproval(rawCmd, input.permission_mode, r.undecided);
        process.exit(0);
    }
    if (mode === 'stop') {
        if (input.stop_hook_active) process.exit(0); // one forced retry, then hand over to the person
        const r = runChecker(root, { trigger: 'stop', sessionId: input.session_id || null });
        if (r.status === 3) block(`negOptim gate could not check this session's changes.\n${r.text}`);
        if (r.status === 1) block(`negOptim standards are not met yet for this session's changes.\n${r.text}\n${HELP}`);
        process.exit(0);
    }
    process.exit(0);
} catch (e) {
    block(`negOptim gate could not run, so the action is blocked: ${e.message}`);
}
