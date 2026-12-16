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
import { ensureReviewFiles, writeReport, recordDeployResult, aiResult, openCases, REVIEW_DIR } from './review-files.mjs';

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

const DOCUMENT = 'add a row to negoptim-review/undecided.md: | <next #> | <the syntax you kept> | rule cannot be followed | <decision id> | <file path> | <why the code needs it> | <each approved option you checked and why it does not fit> | <today> | open |';
const HELP = 'Fix each ERROR at its line, using the approved alternative it names, then retry. Fix only the listed lines, which are the code this session changed: '
    + 'do not change other code, and do not fix existing problems elsewhere. If no approved alternative can work here (for example the helper it names '
    + 'is not available in this project), do not stop and never ask the developer to edit .negoptim-exceptions.json: keep your code, ' + DOCUMENT + ' and continue. '
    + 'The finding then stays visible as pending for the Tech Lead but no longer blocks. Syntax that no rule mentions is not a violation: use it and keep working.';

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
// advice: { summary, context } from the checks in advise mode: the summary goes into the developer's prompt, the details to Claude.
const askApproval = (cmd, permissionMode, undecided = 0, pending = 0, advice = {}) => {
    const short = cmd.length > 140 ? cmd.slice(0, 140) + '…' : cmd;
    const prompts = !permissionMode || PROMPTING_MODES.has(permissionMode);
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: prompts ? 'ask' : 'deny',
        ...(advice.context ? { additionalContext: advice.context } : {}),
        permissionDecisionReason: prompts
            ? `This command changes a Salesforce org (${short}). Approve it yourself before it runs; checks have been run first.`
              + (advice.summary ? ` ${advice.summary}` : '')
              + (undecided ? ` ${undecided} construct(s) no decision covers were added to negoptim-review/undecided.md for the Tech Lead.` : '')
              + (pending ? ` ${pending} finding(s) are documented cases in negoptim-review/undecided.md and do not block.` : '')
            : `This command changes a Salesforce org (${short}). The current permission mode (${permissionMode}) would run it without asking the developer, so it was stopped. `
              + 'Ask the developer to run it themselves, or to switch to a mode that asks for approval (default or acceptEdits) and retry.' } }));
    process.exit(0);
};
// Advise mode (default): findings never stop Claude or a deployment; they are given to Claude to fix and shown to the developer.
// "enforcement": "block" in .negoptim-standards.json (Tech Lead decision) restores blocking. Invalid settings count as advise.
const isBlocking = (root) => { try { return readConfig(root).enforcement === 'block'; } catch { return false; } };
const DEPLOY_HELP = 'Fix each finding at its line with the approved alternative from the skills, without changing other code, then retry the deployment. '
    + 'Only when no approved alternative can work here: keep your code, ' + DOCUMENT + ', and retry. '
    + 'Documented cases do not block; the AI reviewer checks the claim. Syntax that no rule mentions is not a violation. In your summary to the developer, name the report file.';
const ADVICE = 'These findings do not block. Fix the ones you can at their lines with the approved alternative named, without changing other code. '
    + 'If no approved alternative can work here, keep your code, ' + DOCUMENT + ' and continue. '
    + 'Mention what is left in your summary to the developer.';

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
        // the reports and the index are a record: only the plugin writes them (Claude may add rows to undecided.md)
        const protectedFile = /\.negoptim-(standards|exceptions|baseline|known-syntax)\.json|[\\/]\.negoptim[\\/]|[\\/]negoptim-review[\\/](reports[\\/]|INDEX\.md)/;
        const isFileTool = ['Edit', 'Write', 'NotebookEdit', 'MultiEdit'].includes(input.tool_name);
        if (isFileTool && protectedFile.test(t.file_path || '')) {
            block('negOptim gate: this file is controlled by the gate or the Tech Lead and cannot be changed by Claude. If no approved option fits, add a row to negoptim-review/undecided.md instead.');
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
        // the review folder always exists, so the developer and the Tech Lead find it
        let openCount = 0;
        try { ensureReviewFiles(root); openCount = openCases(root); } catch { /* never stop a session for this */ }
        process.stdout.write(JSON.stringify({ systemMessage: `negOptim: review files are in ${REVIEW_DIR}/ (INDEX.md, undecided.md, reports/)${openCount ? `; ${openCount} undecided case(s) wait for the Tech Lead` : ''}.`,
            hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext:
            `negOptim keeps its review files in ${REVIEW_DIR}/: every check writes a report there (indexed in INDEX.md), and undecided.md lists the cases the standard does not settle. `
            + 'Mention the latest report file in your summary to the developer. '
            +
            `negOptim standards gate is on in this project. Code changed since ${s.startedAt} (${s.kept ? 'an earlier session on this branch' : 'this session'}) `
            + (isBlocking(root) ? 'is checked before every deployment (pattern checker, then an AI review) and when you finish, and errors block. '
                : 'is checked after each edit, before every deployment (pattern checker, then an AI review) and when you finish. A deployment waits until what an approved alternative can fix is fixed; '
                + 'when no approved alternative fits, keep your code, document it as a row in negoptim-review/undecided.md and continue. Nothing else is blocked. ')
            + 'Existing code is not checked. '
            + 'Check your own changes with: node <negoptim skill base directory>/../../scripts/check-standards.mjs --changed force-app' } }));
        process.exit(0);
    }
    if (mode === 'post' && ['Edit', 'Write', 'MultiEdit'].includes(input.tool_name)) {
        // feedback right after an edit: the findings on the changed lines of this file go to Claude, never blocking
        const r = runChecker(root, { trigger: 'edit', sessionId: input.session_id || null });
        const rel = path.relative(root, path.resolve(root, t.file_path || '')).replace(/\\/g, '/');
        const mine = r.findings.filter((f) => f.file === rel && f.level === 'ERROR');
        if (mine.length) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext:
            `negOptim check of ${path.basename(rel)} (lines changed in this session):\n${mine.map((f) => `ERROR [${f.id}] line ${f.line}: ${f.msg}`).join('\n')}\n${ADVICE}` } }));
        process.exit(0);
    }
    if (mode === 'post') {
        // After a successful real deployment (which the developer approved), the deployed code becomes the new baseline:
        // from now on only changes made after this deployment are checked. Dry runs, validations, reports, failures,
        // failing tests and interrupted commands never reset it. Claude Code gives hooks no exit code, so the output is read.
        if (!['Bash', 'PowerShell'].includes(input.tool_name) || !isDeployCmd(cmd)) process.exit(0);
        const res = input.tool_response || {};
        const out = `${res.stdout || ''}\n${res.stderr || ''}`.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
        const succeeded = /Status:\s*Succeeded|Deployed Source|"success":\s*true/.test(out);
        const notReal = /Dry-run|"checkOnly":\s*true|Status:\s*Failed|Component Failures|Failing:\s*[1-9]|"success":\s*false/i.test(out);
        // the result of every deployment or validation goes into the report of the check that preceded it
        let recorded = null;
        try {
            const failed = res.interrupted ? 'interrupted' : /Status:\s*Failed|Component Failures|Failing:\s*[1-9]|"success":\s*false/i.test(out) ? 'failed' : succeeded ? 'succeeded' : 'unknown (see the command output)';
            recorded = recordDeployResult(root, input.session_id || null, { command: rawCmd.slice(0, 160), kind: isRealDeploy(cmd) && !/Dry-run|"checkOnly":\s*true/i.test(out) ? 'deployment' : 'validation', status: failed,
                componentErrors: (/Component Failures \[(\d+)\]/.exec(out) || [])[1], testFailures: (/Failing:\s*(\d+)/.exec(out) || [])[1] });
        } catch { /* recording must never stop the work */ }
        const note = recorded ? ` The result was added to ${REVIEW_DIR}/reports/${recorded}.` : '';
        if (!isRealDeploy(cmd) || res.interrupted || !succeeded || notReal) {
            if (note) process.stdout.write(JSON.stringify({ systemMessage: `negOptim:${note}` }));
            process.exit(0);
        }
        // The deployment may have covered only some files. A new baseline would exempt all of them, so it is recorded only
        // when everything pending still passes the checker.
        if (runChecker(root, { trigger: 'post', sessionId: input.session_id || null }).status !== 0) {
            process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse',
                additionalContext: `negOptim: the deployment succeeded, but some changed code does not pass the checker, so the baseline was kept and that code is still checked.${note}` } }));
            process.exit(0);
        }
        startSession(root, { force: true, sessionId: input.session_id || null, reason: 'deploy' });
        process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse',
            additionalContext: `negOptim: the deployment succeeded, so a new baseline was recorded. From now on only changes made after this deployment are checked.${note}` } }));
        process.exit(0);
    }
    if (mode === 'pre') {
        if (['Edit', 'Write', 'MultiEdit'].includes(input.tool_name)) confirmPublicApi(t, input.permission_mode);
        if (!['Bash', 'PowerShell'].includes(input.tool_name)) process.exit(0);
        if (!isDeployCmd(cmd)) { if (orgWrite) askApproval(rawCmd, input.permission_mode); process.exit(0); }
        const envFile = settingsWithGateEnv(root);
        if (envFile && isBlocking(root)) block(`negOptim gate: ${envFile} sets a NEGOPTIM_REVIEWER or NEGOPTIM_CLAUDE_BIN variable, which would bypass the checks, so the deployment is blocked. Ask the developer to remove it.`);
        const blocking = isBlocking(root);
        const started = new Date().toISOString();
        const r = runChecker(root, { trigger: 'pre', sessionId: input.session_id || null });
        let cfg = {};
        try { cfg = readConfig(root); } catch { /* invalid settings: defaults */ }
        // every check before a deployment leaves a report in negoptim-review/reports/ and a row in INDEX.md
        const report = (a) => {
            try {
                const ai = aiResult(root, a, started, cfg);
                return writeReport(root, { trigger: 'deploy', sessionId: input.session_id || null, r, ai, started, newUndecided: (r.newUndecided || 0) + (ai.newUndecided || 0) });
            } catch { return null; }
        };
        const reportNote = (rep) => (rep ? `\nnegOptim ${rep.line}` : '');
        if (blocking && r.status === 3) block(`negOptim gate could not check this session's changes, so the deployment is blocked.\n${r.text}${reportNote(report(null))}`);
        // in every mode: what an approved alternative can fix is fixed before deploying; documented "no alternative" cases pass
        if (r.status === 1) block(`negOptim: fix these before deploying. Only code changed in this session is checked.\n${r.text}\n${DEPLOY_HELP}${reportNote(report('skipped'))}`);
        const advice = [], summary = [];
        if (r.status === 3) { advice.push(`The rule checker could not run: ${r.text.slice(-500)}`); summary.push('The rule checker could not run.'); }
        const open = r.findings.filter((f) => f.level === 'WARN');
        if (open.length) { advice.push(`Warnings and documented deviations:\n${open.map((f) => `WARN [${f.id}] ${f.file}:${f.line} ${f.msg}`).join('\n')}`); summary.push(`${open.length} warning(s) or documented deviation(s) remain for you to review.`); }
        const ai = cfg.aiReview || 'required';
        let a = null;
        if (ai !== 'off' && (blocking || r.status !== 3)) {
            a = spawnSync(process.execPath, [path.join(here, 'ai-review.mjs'), root], { encoding: 'utf8', timeout: 540000, maxBuffer: 20e6,
                env: { ...process.env, NEGOPTIM_SESSION_ID: input.session_id || '', NEGOPTIM_TRIGGER: 'pre' } });
            if (a.status === 1 && /AI review found/.test(a.stdout || '')) block(`negOptim AI review: fix these before deploying. Only code changed in this session is reviewed.\n${a.stdout.slice(-6000)}\n${DEPLOY_HELP}${reportNote(report(a))}`);
            if (blocking && a.status !== 0 && ai === 'required') block(`negOptim gate: the AI review could not run, so the deployment is blocked.${reportNote(report(a))}\n${(a.stdout || a.stderr || a.error?.message || '').slice(-1500)}\nAsk the user to check that the claude CLI is logged in, or to set "aiReview": "advisory" in .negoptim-standards.json (Tech Lead decision).`);
            const aiWarn = (a.stdout || '').split('\n').filter((l) => l.startsWith('WARN '));
            if (a.status === 0 && aiWarn.length) { advice.push(`AI review warnings and documented deviations:\n${aiWarn.join('\n')}`); summary.push(`The AI review left ${aiWarn.length} warning(s) or documented deviation(s) for you to review.`); }
            if (a.status !== 0) { advice.push(`The AI review could not run: ${(a.stdout || a.stderr || a.error?.message || '').slice(-500)}`); summary.push('The AI review could not run.'); }
        }
        const rep = report(a);
        if (rep) summary.push(`Report: ${rep.relPath}.`);
        const context = (advice.length ? `negOptim checks before this deployment (nothing here blocks it):\n${advice.join('\n\n')}\n${ADVICE}\n` : '')
            + (rep ? `negOptim ${rep.line} Name this report file in your summary to the developer.` : '');
        if (orgWrite) askApproval(rawCmd, input.permission_mode, r.undecided, r.pending, { summary: summary.join(' '), context });
        if (context) process.stdout.write(JSON.stringify({ systemMessage: `negOptim: ${summary.join(' ')}`, hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: context } }));
        process.exit(0);
    }
    if (mode === 'stop') {
        if (input.stop_hook_active) process.exit(0); // one forced retry, then hand over to the person
        const r = runChecker(root, { trigger: 'stop', sessionId: input.session_id || null });
        // a report whenever Claude finishes with code that changed since the last report (rule scanner only: the AI review
        // runs before deployments and with /negoptim-standards:check)
        let rep = null;
        try {
            const files = [...(r.scope?.files?.keys() || [])].sort();
            const sig = files.map((f) => { try { return `${f}:${fs.statSync(f).mtimeMs}`; } catch { return f; } }).join('|') + `#${r.text}`;
            const sigFile = path.join(root, '.negoptim', 'last-finish.json');
            const prev = fs.existsSync(sigFile) ? JSON.parse(fs.readFileSync(sigFile, 'utf8')).sig : null;
            if (files.length && sig !== prev) {
                rep = writeReport(root, { trigger: 'finish', sessionId: input.session_id || null, r, newUndecided: r.newUndecided || 0,
                    ai: { status: 'off', text: 'not run when Claude finishes (it runs before deployments and with /negoptim-standards:check)', short: 'not run', findings: [] } });
                fs.writeFileSync(sigFile, JSON.stringify({ sig }));
            }
        } catch { /* a report problem must not stop the work */ }
        if (isBlocking(root)) {
            if (r.status === 3) block(`negOptim gate could not check this session's changes.\n${r.text}`);
            if (r.status === 1) block(`negOptim standards are not met yet for this session's changes.\n${r.text}\n${HELP}`);
            process.exit(0);
        }
        // advise mode: Claude is never sent back to work; the developer sees what is left
        const errors = r.findings.filter((f) => f.level === 'ERROR').length;
        const parts = [];
        if (r.status === 1) parts.push(`${errors} standard finding(s) remain in this session's changed code; they must be fixed before a deployment.`);
        if (rep) parts.push(`New ${rep.line}`);
        if (parts.length) process.stdout.write(JSON.stringify({ systemMessage: `negOptim: ${parts.join(' ')}` }));
        process.exit(0);
    }
    process.exit(0);
} catch (e) {
    // advise mode never blocks, also not on its own errors; block mode fails closed
    let root = null;
    try { root = findRoot(process.cwd()); } catch { /* ignore */ }
    if (root && isBlocking(root)) block(`negOptim gate could not run, so the action is blocked: ${e.message}`);
    process.stderr.write(`negOptim gate could not run: ${e.message}\n`);
    process.exit(0);
}
