#!/usr/bin/env node
// Behind the plugin's slash commands. Usage: node report.mjs <check | snapshot | fix-ready> [--session <id>] [--root <dir>]
//   check      run the rule scanner and the AI review on the code changed since the snapshot; results in the chat
//   audit      by hand only: check whole files under the given folders (existing code included) and write negoptim-review/AUDIT.md;
//              the AI review runs when a folder or file is named or with --ai (a whole-project AI review can be expensive)
//   snapshot   say whether this session took a new snapshot of the code, and what has changed since
//   fix-ready  list what the last check of this session found; exits 1 (which stops /negoptim-standards:fix) when
//              neither the scanner nor the AI review has run in this session yet
// The pre-deploy and Stop hooks keep running both checks as before; this script only adds a manual way in.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { findRoot, readConfig, stateDir } from './project.mjs';
import { readSession, changedRanges } from './scope.mjs';
import { runChecker, FINDING } from './checks.mjs';
import { writeAudit, aiResult } from './review-files.mjs';
import { packageDirs as packageDirsOf } from './checks.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const mode = argv[0];
const opt = (name) => { const i = argv.indexOf(name); return i > 0 ? argv[i + 1] : null; };
const sessionId = (opt('--session') || '').replace(/^\$\{.*\}$/, '') || null; // an unsubstituted ${CLAUDE_SESSION_ID} counts as none
const root = findRoot(opt('--root') || process.cwd());
const REPORTS = 'negoptim-reports';
const short = (id) => (id ? String(id).slice(0, 8) : 'unknown');
// The reviewer answers with relative or absolute paths, with / or \: always compare them as project-relative paths.
const projectPath = (f) => path.relative(root || '.', path.resolve(root || '.', String(f))).replace(/\\/g, '/');
const time = (iso) => (iso ? iso.replace('T', ' ').slice(0, 16) + ' UTC' : 'unknown time');

if (!['check', 'snapshot', 'fix-ready', 'audit'].includes(mode)) { console.log('usage: node report.mjs <check | audit [paths] [--ai] | snapshot | fix-ready> [--session <id>] [--root <dir>]'); process.exit(0); }
if (!root) {
    console.log('negOptim is not active in this folder: there is no sfdx-project.json, or .negoptim-standards.json says "enabled": false.');
    process.exit(mode === 'fix-ready' ? 1 : 0);
}

// ---- snapshot status ----
function snapshotStatus() {
    const s = (() => { try { return readSession(root); } catch { return null; } })();
    if (!s) return { took: null, lines: ['No snapshot has been taken in this project yet. Start a new Claude Code session (or run /clear) to take one.'] };
    const events = Array.isArray(s.events) ? s.events : [];
    const mine = sessionId ? events.filter((e) => e.sessionId === sessionId) : [];
    const last = mine[mine.length - 1];
    const what = s.git ? `git tree ${short(s.baseline)}, HEAD ${short(s.head)}` : 'no git: whole modified files are checked';
    let took, head;
    if (!last) {
        took = null;
        head = sessionId
            ? `No snapshot event is recorded for this session (it may have started before the plugin was enabled). The current snapshot was taken at ${time(s.startedAt)}.`
            : `The current snapshot was taken at ${time(s.startedAt)}.`;
    } else if (last.action === 'kept') {
        took = false;
        head = `No: this session did not take a new snapshot. It kept the one from an earlier session, taken at ${time(s.startedAt)}, because git HEAD had not moved.`;
    } else {
        took = true;
        head = last.action === 'deploy'
            ? `Yes: this session took a new snapshot at ${time(last.at)}, after a successful deployment.`
            : `Yes: this session took a new snapshot at ${time(last.at)}.`;
    }
    return { took, lines: [head, `Snapshot: ${what}. Only code changed after it is checked.`] };
}

if (mode === 'snapshot') {
    const st = snapshotStatus();
    const { computeScope } = await import('./scope.mjs');
    const { packageDirs } = await import('./checks.mjs');
    const sc = computeScope(root, packageDirs(root));
    const files = [...sc.files.keys()];
    const lines = files.reduce((n, f) => n + (sc.files.get(f) === 'all' ? countLines(f) : sc.files.get(f).size), 0);
    console.log(st.lines.join('\n'));
    console.log(files.length ? `Changed since the snapshot: ${files.length} file(s), ${lines} line(s): ${files.map((f) => path.basename(f)).join(', ')}.` : 'Nothing has changed since the snapshot.');
    process.exit(0);
}

// ---- fix-ready: what the last check of this session found ----
function logEntries() {
    const p = path.join(root, '.negoptim', 'findings.log');
    if (!fs.existsSync(p)) return [];
    return fs.readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}
if (mode === 'fix-ready') {
    const mine = logEntries().filter((e) => sessionId && e.sessionId === sessionId && (e.source === 'checker' || e.source === 'ai-review'));
    if (!mine.length) {
        console.log('NOT READY: neither the rule scanner nor the AI review has run in this session yet, so there is nothing to fix. Run /negoptim-standards:check first.');
        process.exit(1);
    }
    const lastChecker = [...mine].reverse().find((e) => e.source === 'checker');
    const lastAi = [...mine].reverse().find((e) => e.source === 'ai-review');
    const items = [];
    for (const line of lastChecker?.findings || []) {
        const m = FINDING.exec(line);
        if (m) items.push(`${m[1]} [${m[2]}] ${path.relative(root, path.resolve(root, m[3])).replace(/\\/g, '/')}:${m[4]} (rule scanner): ${m[5]}`);
    }
    for (const f of lastAi?.findings || []) items.push(`ERROR [${f.decisionId}] ${projectPath(f.file)}:${f.line} (AI review): ${f.problem} -> ${f.fix}`);
    for (const f of lastAi?.advisory || []) items.push(`WARN [${f.decisionId}] ${projectPath(f.file)}:${f.line} (AI review): ${f.problem} -> ${f.fix}`);
    const when = [lastChecker && `rule scanner at ${time(lastChecker.at)} (${lastChecker.trigger || 'gate'})`, lastAi && `AI review at ${time(lastAi.at)}`].filter(Boolean).join(', ');
    if (!items.length) { console.log(`READY, NOTHING TO FIX: the last checks in this session (${when}) found no violations.`); process.exit(0); }
    console.log(`READY: ${items.length} item(s) from the last checks in this session (${when}).`);
    items.forEach((t, i) => console.log(`${i + 1}. ${t}`));
    console.log('UNDECIDED constructs are not listed: they are not violations and stay in negoptim-review/undecided.md for the Tech Lead.');
    process.exit(0);
}

// ---- check (changed code) and audit (whole files, by hand): results in the chat; audit also writes AUDIT.md ----
const started = new Date().toISOString();
const cfg = (() => { try { return readConfig(root); } catch { return {}; } })();
const lastAuditFile = path.join(stateDir(root), 'last-audit.json');
// /fix re-checks what the last check covered: the audit's paths when the last check was an audit
const VALUED = ['--session', '--root', '--from'];
let auditPaths = mode === 'audit' ? argv.slice(1).filter((a, i, all) => !a.startsWith('--') && !VALUED.includes(all[i])&& !VALUED.includes(all[i - 1] || '')) : null;
if (mode === 'audit' && !auditPaths.length) auditPaths = packageDirsOf(root);
if (mode === 'check' && opt('--from') === 'fix' && fs.existsSync(lastAuditFile)) {
    const last = JSON.parse(fs.readFileSync(lastAuditFile, 'utf8'));
    if (last.sessionId === sessionId) auditPaths = last.paths;
}
const withAi = mode === 'check' || argv.includes('--ai') || (auditPaths && auditPaths.length && !auditPaths.every((t) => packageDirsOf(root).includes(t)));
const trigger = auditPaths ? 'audit' : opt('--from') === 'fix' ? 'fix' : 'manual';
const r = runChecker(root, { trigger, sessionId, paths: auditPaths });
const a = withAi && cfg.aiReview !== 'off' && r.status !== 3
    ? spawnSync(process.execPath, [path.join(here, 'ai-review.mjs'), root], { encoding: 'utf8', timeout: 900000, maxBuffer: 50e6,
        env: { ...process.env, NEGOPTIM_SESSION_ID: sessionId || '', NEGOPTIM_TRIGGER: trigger, ...(auditPaths ? { NEGOPTIM_AUDIT_PATHS: JSON.stringify(auditPaths) } : {}) } })
    : null;
const ai = withAi ? aiResult(root, a, started, cfg) : { status: 'off', text: 'not run (add --ai, or name a folder or file)', findings: [] };
const errors = r.findings.filter((x) => x.level === 'ERROR');
const files = [...(r.scope?.files?.keys() || [])];
console.log(`${auditPaths ? `Audit of ${auditPaths.join(', ')}` : 'Check of the code changed since the snapshot'}: ${files.length} file(s).`);
console.log(`Rule scanner: ${r.status === 3 ? `could not run: ${r.text}` : `${errors.length} error(s), ${r.findings.length - errors.length} warning(s)`}. AI review: ${ai.text}.`);
const items = [...r.findings.map((x) => `${x.level} [${x.id}] ${path.relative(root, path.resolve(root, x.file)).replace(/\\/g, '/')}:${x.line} ${x.msg}`),
    ...ai.findings.map((x) => `${x.pending ? 'WARN' : 'ERROR'} [${x.decisionId}] ${projectPath(x.file)}:${x.line} (AI review) ${x.problem} -> ${x.fix}`)];
items.slice(0, 60).forEach((t) => console.log(t));
if (items.length > 60) console.log(`… and ${items.length - 60} more.`);
if (auditPaths) {
    const out = writeAudit(root, { r, ai, started, targets: auditPaths });
    fs.writeFileSync(lastAuditFile, JSON.stringify({ sessionId, paths: auditPaths, at: started }));
    console.log(`Audit written to ${out.relPath}. Fix what it lists with /negoptim-standards:fix.`);
} else {
    console.log(items.length ? 'Fix with /negoptim-standards:fix. The review file negoptim-review/REVIEW.md is written at the check before a deployment.' : 'Nothing to fix.');
}
process.exit(0);
