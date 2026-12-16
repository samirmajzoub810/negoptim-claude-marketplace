#!/usr/bin/env node
// Behind the plugin's slash commands. Usage: node report.mjs <check | snapshot | fix-ready> [--session <id>] [--root <dir>]
//   check      run the rule scanner and the AI review on the code changed since the snapshot, then write a numbered
//              report in negoptim-review/reports/ and a row in negoptim-review/INDEX.md (a new report on every run)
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
import { writeReport, aiResult } from './review-files.mjs';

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

if (!['check', 'snapshot', 'fix-ready'].includes(mode)) { console.log('usage: node report.mjs <check | snapshot | fix-ready> [--session <id>] [--root <dir>]'); process.exit(0); }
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

// ---- check: scanner + AI review + numbered report in negoptim-review/reports/ ----
function countLines(f) { try { return fs.readFileSync(f, 'utf8').split('\n').length; } catch { return 0; } }
const started = new Date().toISOString();
const cfg = (() => { try { return readConfig(root); } catch { return {}; } })();
const r = runChecker(root, { trigger: opt('--from') === 'fix' ? 'fix' : 'manual', sessionId });
const a = cfg.aiReview !== 'off' && r.status !== 3
    ? spawnSync(process.execPath, [path.join(here, 'ai-review.mjs'), root], { encoding: 'utf8', timeout: 540000, maxBuffer: 20e6,
        env: { ...process.env, NEGOPTIM_SESSION_ID: sessionId || '', NEGOPTIM_TRIGGER: 'manual' } })
    : null;
const ai = aiResult(root, a, started, cfg);
const aiEntry = logEntries().reverse().find((e) => e.source === 'ai-review' && e.at >= started);
const rep = writeReport(root, { trigger: opt('--from') === 'fix' ? 'fix' : 'manual', sessionId, r, ai, started,
    newUndecided: (r.newUndecided || 0) + (aiEntry?.newUndecided || 0), snapshotLine: snapshotStatus().lines[0] });
console.log(`Report: ${rep.relPath}`);
console.log(`Rule scanner: ${r.status === 3 ? 'could not run' : `${r.findings.filter((x) => x.level === 'ERROR').length} error(s)`}. AI review: ${ai.text}.`);
console.log(`negOptim ${rep.line}`);
process.exit(0);
