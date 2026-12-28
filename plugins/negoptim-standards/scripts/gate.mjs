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
import { startSession, computeScope, NO_COMMIT } from './scope.mjs';
import { commitDeployed, askSalesforce } from './deploy-commit.mjs';
import { findRoot, readConfig, stateDir } from './project.mjs';
import { runChecker, packageDirs } from './checks.mjs';
import { normalize, isValidation, judge, scriptText } from './org-guard.mjs';
import { switchedOff, changedState, unreviewed, remindOnce, changedSinceFinish } from './review-state.mjs';
import { syncImports } from './kit-css.mjs';
import { ensureReviewFiles, writeReview, recordDeployResult, aiResult, openCases, REVIEW_DIR } from './review-files.mjs';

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

// What a command does to which org, and whether it needs approval: org-guard.mjs.
const isDeployCmd = (c) => /\b(sf|sfdx)\b[^|;&\n]*\bdeploy\b(?!\s+(preview|report)\b)/i.test(c) || /\bdeploy\.(mjs|js|sh|ps1)\b/i.test(c) || /force:(source|mdapi):deploy/i.test(c);
// A deployment that really changes the org (not a dry run, validation, report or preview).
const isRealDeploy = (c) => isDeployCmd(c) && !/\bdeploy\s+validate\b/i.test(c) && !isValidation(c);
// Modes in which Claude Code shows the developer an approval prompt. In other modes (bypassPermissions, auto, dontAsk)
// an "ask" may not reach the developer, so the command is refused instead and the developer runs it.
const PROMPTING_MODES = new Set(['default', 'acceptEdits', 'plan']);
// advice: { summary, context } from the checks in advise mode: the summary goes into the developer's prompt, the details to Claude.
// org: the judgement of org-guard.mjs (which org, its type, why it asks)
const askApproval = (cmd, permissionMode, org, undecided = 0, pending = 0, advice = {}) => {
    const short = cmd.length > 140 ? cmd.slice(0, 140) + '…' : cmd;
    const prompts = !permissionMode || PROMPTING_MODES.has(permissionMode);
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: prompts ? 'ask' : 'deny',
        ...(advice.context ? { additionalContext: advice.context } : {}),
        permissionDecisionReason: prompts
            ? `This command ${org.write ? 'changes' : 'runs a check or tests in'} a Salesforce org (${short}). ${org.why} Your approval covers this command only.`
              + (advice.summary ? ` ${advice.summary}` : '')
              + (undecided ? ` ${undecided} construct(s) no decision covers were added to negoptim-review/undecided.md for the Tech Lead.` : '')
              + (pending ? ` ${pending} finding(s) are documented cases in negoptim-review/undecided.md and do not block.` : '')
            : `This command ${org.write ? 'changes' : 'runs a check or tests in'} a Salesforce org (${short}). ${org.why} The current permission mode (${permissionMode}) would run it without asking the developer, so it was stopped. `
              + (org.approvable ? `If the developer wants Claude to work there on its own, they type this themselves, once: ${org.approvable.join(' and ')}. Tell them exactly that. Otherwise: ` : '')
              + 'Ask the developer to run it themselves, or to switch to a mode that asks for approval (default or acceptEdits) and retry.' } }));
    process.exit(0);
};
// Advise mode (default): findings never stop Claude or a deployment; they are given to Claude to fix and shown to the developer.
// "enforcement": "block" in .negoptim-standards.json (Tech Lead decision) restores blocking. Invalid settings count as advise.
const isBlocking = (root) => { try { return readConfig(root).enforcement === 'block'; } catch { return false; } };
// The developer's own switches (/negoptim-standards:validation). A strict project ignores them.
const offFor = (root) => (isBlocking(root) ? { checker: false, ai: false } : switchedOff(root));
// The imports of the shared styles follow from the classes a screen uses, so the plugin sets them itself (kit-css.mjs).
function setImports(root) {
    try {
        const files = computeScope(root, packageDirs(root)).files;
        if (![...(files?.keys() || [])].some((f) => /[\\/]lwc[\\/]/.test(f))) return null;
        const r = syncImports(root, files.keys());
        return r.set.length || r.modules.length ? r : null;
    } catch { return null; }
}
const importsText = (r) => [r.set.length ? `the style imports of ${r.set.map((s) => s.name).join(', ')} were set from the classes used` : '', r.modules.length ? `added to the project: ${r.modules.join(', ')}` : ''].filter(Boolean).join('; ');
// What stands in for a checker run when the developer switched the checker off: which code changed, and no findings.
function notChecked(root) {
    let scope = null;
    try { scope = computeScope(root, packageDirs(root)); } catch { /* then the changed files are unknown */ }
    return { off: true, status: 0, text: '', scope, findings: [], notes: [], undecided: 0, pending: 0 };
}
const DEPLOY_HELP = 'Fix each finding at its line with the approved alternative from the skills, without changing other code, then retry the deployment. '
    + 'Only when no approved alternative can work here: keep your code, ' + DOCUMENT + ', and retry. '
    + 'Documented cases do not block; the AI reviewer checks the claim. Syntax that no rule mentions is not a violation.';
const ADVICE = 'These findings do not block. Fix the ones you can at their lines with the approved alternative named, without changing other code. '
    + 'If no approved alternative can work here, keep your code, ' + DOCUMENT + ' and continue. '
    + 'Mention what is left in your summary to the developer.';
// The findings at Stop (errors and design warnings, documented cases left out) in the files that changed since the last
// finish, and that Claude was not given before in this session. Counted per rule, file and message, without the line, which moves with every edit. A finding that was fixed is
// forgotten, so it is given again if it comes back.
function newFindings(root, sessionId, r, sending) {
    if (r.status === 3) return []; // the check could not run: keep what is recorded
    const file = path.join(stateDir(root), 'sent-back.json');
    let sent = {};
    try { const s = JSON.parse(fs.readFileSync(file, 'utf8')); if (s.sessionId === sessionId) sent = s.sent; } catch { /* nothing sent yet */ }
    const touched = changedSinceFinish(root, r.scope?.files);
    const now = {}, given = {}, fresh = [];
    for (const f of r.findings) {
        if (!(f.level === 'ERROR' || f.id.startsWith('ui-')) || f.msg.includes('pending Tech Lead decision')) continue;
        const key = `${f.id}|${f.file}|${f.msg}`;
        now[key] = (now[key] || 0) + 1;
        const known = now[key] <= (sent[key] || 0);
        if (!known && touched.has(f.file)) fresh.push(f);
        if (known || (sending && touched.has(f.file))) given[key] = now[key];
    }
    fs.writeFileSync(file, JSON.stringify({ sessionId, sent: given }));
    return fresh;
}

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
    const isShell = ['Bash', 'PowerShell'].includes(input.tool_name);
    // with the text of the npm scripts it runs, so that "npm run deploy" is checked like the deployment it is
    const cmd = normalize(rawCmd) + (isShell && rawCmd ? ` ; ${normalize(scriptText(rawCmd, input.cwd || process.cwd()))}` : '');
    // asks Salesforce for the type of the org, so only when needed, after the free checks
    let judged = null;
    const org = () => (judged ??= mode === 'pre' && isShell ? judge(rawCmd, input.cwd || process.cwd()) : { ask: false });
    const t = input.tool_input || {};
    if (mode === 'pre') {
        // The gate's own files and state are protected everywhere, also where the gate is off, so Claude can neither
        // turn the gate on or off nor change its settings, baseline or exceptions. Only a person changes them.
        // the reports and the index are a record: only the plugin writes them (Claude may add rows to undecided.md)
        const protectedFile = /\.negoptim-(standards|exceptions|baseline|known-syntax)\.json|[\\/]\.negoptim[\\/]|[\\/]negoptim-review[\\/](REVIEW|AUDIT)\.md$/;
        const isFileTool = ['Edit', 'Write', 'NotebookEdit', 'MultiEdit'].includes(input.tool_name);
        if (isFileTool && protectedFile.test(t.file_path || '')) {
            block('negOptim gate: this file is controlled by the gate or the Tech Lead and cannot be changed by Claude. If no approved option fits, add a row to negoptim-review/undecided.md instead.');
        }
        if (isFileTool && /[\\/](gate|org-guard|org-approval)\.mjs$/i.test(t.file_path || '')) {
            block('negOptim gate: the scripts that protect the Salesforce orgs can only be changed by a person.');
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
        if (/\b(gate|scope|ai-review|org-guard)\.mjs\b/.test(cmd)) block('negOptim gate: only Claude Code runs the gate scripts. Run check-standards.mjs to check your code.');
        if (/\bvalidation-switch\.mjs\b|\bclaude\b[^|;&\n]*(negoptim-standards:|\/)validation\b/i.test(cmd)) block('negOptim gate: only a person switches the automatic checks. Ask the developer to type /negoptim-standards:validation themselves.');
        if (/\borg-approval\b|\bclaude\b[^|;&\n]*\b(approve|remove)-org\b|\bapproved-orgs\b/i.test(cmd)) block('negOptim gate: only a person approves an org for Claude. Ask the developer to type /negoptim-standards:approve-org themselves.');
    }
    const root = findRoot(input.cwd || process.cwd());
    if (!root) { if (org().ask) askApproval(rawCmd, input.permission_mode, org()); process.exit(0); }
    if (mode === 'start') {
        // Keeps the starting point of an earlier session while the branch has not moved, so work spread over several sessions
        // is still checked before it is deployed. Tells Claude that the gate is on and how to check its own changes.
        const s = startSession(root, { sessionId: input.session_id || null, dirs: packageDirs(root) });
        const own = s.kept ? 0 : Object.keys(s.own || {}).length;
        // the review folder always exists, so the developer and the Tech Lead find it
        let openCount = 0;
        const off = offFor(root);
        const offNames = [off.checker && 'rule checker', off.ai && 'AI review'].filter(Boolean).join(' and the ');
        try { ensureReviewFiles(root); openCount = openCases(root); } catch { /* never stop a session for this */ }
        // what is already there is not Claude's work of this session
        try { changedSinceFinish(root, computeScope(root, packageDirs(root)).files); } catch { /* then everything counts as changed */ }
        process.stdout.write(JSON.stringify({ systemMessage: `negOptim: review files are in ${REVIEW_DIR}/ (REVIEW.md, undecided.md)${openCount ? `; ${openCount} undecided case(s) wait for the Tech Lead` : ''}.${offNames ? ` Off for you here: the ${offNames} (/negoptim-standards:validation on).` : ''}${own ? ` You have uncommitted work in ${own} file(s). Commit it first, or it is checked together with Claude's changes.` : ''}`,
            hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext:
            `negOptim keeps its review files in ${REVIEW_DIR}/: REVIEW.md is written at the check before every deployment, and undecided.md lists the cases the standard does not settle. `
            +
            `negOptim standards gate is on in this project. Code changed since ${!s.git ? s.startedAt : s.baseline === NO_COMMIT ? 'the start (this repository has no commit yet)' : `commit ${s.baseline.slice(0, 8)}`} (${s.kept ? 'an earlier session on this branch' : 'this session'}) `
            + (isBlocking(root) ? 'is checked before every deployment (pattern checker, then an AI review) and when you finish, and errors block. '
                : (off.checker && off.ai ? 'is not checked automatically: the developer switched the rule checker and the AI review off. Follow the skills all the same; '
                    : off.checker ? 'is checked before every deployment by an AI review only: the developer switched the rule checker off. A deployment waits until what an approved alternative can fix is fixed; '
                    : 'is checked when you finish (what is left comes back to you once) and before every deployment (pattern checker' + (off.ai ? '' : ', then an AI review') + '). A deployment waits until what an approved alternative can fix is fixed; ')
                + 'when no approved alternative fits, keep your code, document it as a row in negoptim-review/undecided.md and continue. Nothing else is blocked. ')
            + 'Existing code is not checked. '
            + (own ? `${own} file(s) already had uncommitted work of the developer: do not change that work because of a finding, mention it instead. ` : '')
            + (s.git ? 'After a successful deployment the plugin commits the deployed files itself, without pushing: do not commit them yourself. ' : '')
            + 'Check your own changes with: node <negoptim skill base directory>/../../scripts/check-standards.mjs --changed force-app' } }));
        process.exit(0);
    }
    if (mode === 'post') {
        // After a successful real deployment (which the developer approved), the deployed files are committed and
        // that commit is the new starting point: from now on only changes made after this deployment are checked. Dry runs, validations, reports, failures,
        // failing tests and interrupted commands never reset it. Claude Code gives hooks no exit code, so the output is read.
        if (!['Bash', 'PowerShell'].includes(input.tool_name) || !isDeployCmd(cmd)) process.exit(0);
        // The Salesforce CLI can end with an error code although the deployment succeeded (for example because of a warning of
        // another CLI plugin). Claude Code then reports PostToolUseFailure, with the output in "error".
        const res = input.tool_response || { stdout: typeof input.error === 'string' ? input.error : '', interrupted: Boolean(input.is_interrupt) };
        let out = `${res.stdout || ''}\n${res.stderr || ''}`.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
        // Claude Code cuts a long output (10,000 characters for a command reported as failed), so the result can be missing.
        let components = null;
        if (!res.interrupted && isRealDeploy(cmd) && !/Status:\s*(Succeeded|Failed)|Deployed Source|Dry-run|"success":|Component Failures/i.test(out)) {
            const asked = askSalesforce(cmd, out, input.cwd || root);
            if (asked && /^(Succeeded|Failed)$/.test(asked.status)) { out += `\nStatus: ${asked.status}\n${asked.checkOnly ? '"checkOnly": true\n' : ''}`; components = asked.components; }
        }
        const succeeded = /Status:\s*Succeeded|Deployed Source|"success":\s*true/.test(out);
        const notReal = /Dry-run|"checkOnly":\s*true|Status:\s*Failed|Component Failures|Failing:\s*[1-9]|"success":\s*false/i.test(out);
        // the result of every deployment or validation goes into the report of the check that preceded it
        let recorded = null;
        try {
            const failed = res.interrupted ? 'interrupted' : /Status:\s*Failed|Component Failures|Failing:\s*[1-9]|"success":\s*false/i.test(out) ? 'failed' : succeeded ? 'succeeded' : 'unknown (see the command output)';
            recorded = recordDeployResult(root, { command: rawCmd.slice(0, 160), kind: isRealDeploy(cmd) && !/Dry-run|"checkOnly":\s*true/i.test(out) ? 'deployment' : 'validation', status: failed,
                componentErrors: (/Component Failures \[(\d+)\]/.exec(out) || [])[1], testFailures: (/Failing:\s*(\d+)/.exec(out) || [])[1] });
        } catch { /* recording must never stop the work */ }
        const note = recorded ? ` The result was added to ${REVIEW_DIR}/REVIEW.md.` : '';
        if (!isRealDeploy(cmd) || res.interrupted || !succeeded || notReal) {
            if (note) process.stdout.write(JSON.stringify({ systemMessage: `negOptim:${note}` }));
            process.exit(0);
        }
        // The check comes first: what is committed from now on no longer shows as a change once the starting point moves.
        // With the checker switched off nothing was checked, so the starting point stays and the code is checked later.
        const checkerOff = offFor(root).checker;
        const clean = !checkerOff && runChecker(root, { trigger: 'post', sessionId: input.session_id || null }).status === 0;
        let c = { files: [] };
        try { if (computeScope(root, packageDirs(root)).mode !== 'modified-files') c = commitDeployed(root, packageDirs(root), cmd, out, input.cwd || root, components); }
        catch (e) { c = { files: [], problem: e.message }; }
        const committed = c.hash ? ` ${c.files.length} deployed file(s) were committed as ${c.hash} ("${c.title}"), not pushed.`
            : c.problem ? ` The deployed files were not committed: ${c.problem}. The developer can commit them.` : '';
        // The deployment may have covered only some files. Moving the starting point would exempt the others that are
        // already committed, so it moves only when everything pending passes the checker.
        if (clean) startSession(root, { force: true, sessionId: input.session_id || null, reason: 'deploy' });
        process.stdout.write(JSON.stringify({ ...(committed ? { systemMessage: `negOptim: deployment succeeded.${committed}` } : {}), hookSpecificOutput: { hookEventName: input.hook_event_name || 'PostToolUse',
            additionalContext: `negOptim: the deployment succeeded.${committed} ` + (clean ? 'The latest commit is the new starting point: from now on only changes made after it are checked, with what is not committed yet.'
                : checkerOff ? 'The developer switched the rule checker off, so the starting point was kept: this code is checked when the checker is on again.'
                : 'Some changed code does not pass the checker, so the starting point was kept and that code is still checked.') + note } }));
        process.exit(0);
    }
    if (mode === 'pre') {
        if (['Edit', 'Write', 'MultiEdit'].includes(input.tool_name)) confirmPublicApi(t, input.permission_mode);
        if (!['Bash', 'PowerShell'].includes(input.tool_name)) process.exit(0);
        if (!isDeployCmd(cmd)) { if (org().ask) askApproval(rawCmd, input.permission_mode, org()); process.exit(0); }
        const envFile = settingsWithGateEnv(root);
        if (envFile && isBlocking(root)) block(`negOptim gate: ${envFile} sets a NEGOPTIM_REVIEWER or NEGOPTIM_CLAUDE_BIN variable, which would bypass the checks, so the deployment is blocked. Ask the developer to remove it.`);
        const blocking = isBlocking(root);
        const started = new Date().toISOString();
        const off = offFor(root);
        const styles = setImports(root);
        // the deployment command was written before these files: it may leave them out
        if (styles && (styles.modules.length || styles.set.some((s) => s.added.length))) block(`negOptim: ${importsText(styles)}. Nothing is wrong with your code. Make sure that the deployment (and package.xml) holds these components and the modules ${[...new Set(styles.set.flatMap((s) => s.added).concat(styles.modules.map((m) => path.basename(m))))].join(', ')}, then run it again.`);
        const r = off.checker ? notChecked(root) : runChecker(root, { trigger: 'pre', sessionId: input.session_id || null });
        let cfg = {};
        try { cfg = readConfig(root); } catch { /* invalid settings: defaults */ }
        // every check before a deployment writes negoptim-review/REVIEW.md (overwritten; git keeps the history)
        const report = (a) => {
            try {
                const ai = aiResult(root, a, started, cfg);
                return writeReview(root, { r, ai, started });
            } catch { return null; }
        };
        const reportNote = (rep) => (rep ? `\nnegOptim ${rep.line}` : '');
        if (blocking && r.status === 3) block(`negOptim gate could not check this session's changes, so the deployment is blocked.\n${r.text}${reportNote(report(null))}`);
        // in every mode: what an approved alternative can fix is fixed before deploying; documented "no alternative" cases pass
        if (r.status === 1) block(`negOptim: fix these before deploying. Only code changed in this session is checked.\n${r.text}\n${DEPLOY_HELP}${reportNote(report('skipped'))}`);
        const advice = [], summary = [];
        if (r.status === 3) { advice.push(`The rule checker could not run: ${r.text.slice(-500)}`); summary.push('The rule checker could not run.'); }
        if (r.off) summary.push('The rule checker is off for you: this code was not checked against the rules (/negoptim-standards:check does it).');
        const open = r.findings.filter((f) => f.level === 'WARN');
        if (open.length) { advice.push(`Warnings and documented deviations:\n${open.map((f) => `WARN [${f.id}] ${f.file}:${f.line} ${f.msg}`).join('\n')}`); summary.push(`${open.length} warning(s) or documented deviation(s) remain for you to review.`); }
        const ai = cfg.aiReview || 'required';
        let a = null;
        if (ai !== 'off' && off.ai) {
            a = 'auto-off';
            if (Object.keys(unreviewed(root, r.scope?.files)).length) summary.push('This code has had no AI review: the automatic review is off for you (/negoptim-standards:check runs one).');
        } else if (ai !== 'off' && (blocking || r.status !== 3)) {
            a = spawnSync(process.execPath, [path.join(here, 'ai-review.mjs'), root], { encoding: 'utf8', timeout: 540000, maxBuffer: 20e6,
                env: { ...process.env, NEGOPTIM_SESSION_ID: input.session_id || '', NEGOPTIM_TRIGGER: 'pre' } });
            if (a.status === 1 && /AI review found/.test(a.stdout || '')) block(`negOptim AI review: fix these before deploying. Only code changed in this session is reviewed.\n${a.stdout.slice(-6000)}\n${DEPLOY_HELP}${reportNote(report(a))}`);
            if (blocking && a.status !== 0 && ai === 'required') block(`negOptim gate: the AI review could not run, so the deployment is blocked.${reportNote(report(a))}\n${(a.stdout || a.stderr || a.error?.message || '').slice(-1500)}\nAsk the user to check that the claude CLI is logged in, or to set "aiReview": "advisory" in .negoptim-standards.json (Tech Lead decision).`);
            const aiWarn = (a.stdout || '').split('\n').filter((l) => l.startsWith('WARN '));
            if (a.status === 0 && aiWarn.length) { advice.push(`AI review warnings and documented deviations:\n${aiWarn.join('\n')}`); summary.push(`The AI review left ${aiWarn.length} warning(s) or documented deviation(s) for you to review.`); }
            if (a.status !== 0) { advice.push(`The AI review could not run: ${(a.stdout || a.stderr || a.error?.message || '').slice(-500)}`); summary.push('The AI review could not run.'); }
        }
        const rep = report(a);
        if (rep) summary.push(`Review: ${rep.relPath}.`);
        const context = (advice.length ? `negOptim checks before this deployment (nothing here blocks it):\n${advice.join('\n\n')}\n${ADVICE}\n` : '')
            + (rep ? `negOptim ${rep.line}` : '');
        if (org().ask) askApproval(rawCmd, input.permission_mode, org(), r.undecided, r.pending, { summary: summary.join(' '), context });
        if (context) process.stdout.write(JSON.stringify({ systemMessage: `negOptim: ${summary.join(' ')}`, hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: context } }));
        process.exit(0);
    }
    if (mode === 'stop') {
        const blocking = isBlocking(root);
        if (blocking && input.stop_hook_active) process.exit(0); // one forced retry, then hand over to the person
        // no file when Claude finishes: the results go to the chat, REVIEW.md is written before a deployment
        const styles = setImports(root);
        if (offFor(root).checker) {
            if (remindOnce(root, changedState(root, notChecked(root).scope?.files), 'unchecked-reminder.json')) process.stdout.write(JSON.stringify({ systemMessage: 'negOptim: the changed code was not checked, because the rule checker is off for you here. /negoptim-standards:check checks it once, /negoptim-standards:validation on turns the automatic checks back on.' }));
            process.exit(0);
        }
        const r = runChecker(root, { trigger: 'stop', sessionId: input.session_id || null });
        if (blocking) {
            if (r.status === 3) block(`negOptim gate could not check this session's changes.\n${r.text}`);
            if (r.status === 1) block(`negOptim standards are not met yet for this session's changes.\n${r.text}\n${HELP}`);
            process.exit(0);
        }
        // advise mode: findings Claude has not been given yet go back to it, once per finish; the developer sees what is left
        const fresh = newFindings(root, input.session_id || 'x', r, !input.stop_hook_active);
        if (fresh.length && !input.stop_hook_active) {
            process.stdout.write(JSON.stringify({ decision: 'block', reason:
                `${styles ? `negOptim: ${importsText(styles)}. Add new modules to package.xml.\n` : ''}negOptim check of the code this session changed, before you finish:\n${fresh.map((f) => `${f.level} [${f.id}] ${f.file}:${f.line} ${f.msg}`).join('\n')}\n${ADVICE}` }));
            process.exit(0);
        }
        const errors = r.findings.filter((f) => f.level === 'ERROR').length;
        const parts = [];
        if (styles) parts.push(`${importsText(styles)[0].toUpperCase()}${importsText(styles).slice(1)}.`);
        if (r.status === 1) parts.push(`${errors} standard finding(s) remain in this session's changed code; they must be fixed before a deployment.`);
        const cfg = (() => { try { return readConfig(root); } catch { return {}; } })();
        if (r.status !== 3 && cfg.aiReview !== 'off' && remindOnce(root, unreviewed(root, r.scope?.files))) parts.push('The changed code has not had an AI review yet: run /negoptim-standards:check when it is ready.');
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
