#!/usr/bin/env node
// Behind the plugin's slash commands. Usage: node report.mjs <check | snapshot | fix-ready> [--session <id>] [--root <dir>]
//   check      run the rule scanner and the AI review on the code changed since the snapshot, then write a numbered
//              report negoptim-reports/check-NNN.md (a new file on every run, even when nothing changed)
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
    console.log('UNDECIDED constructs are not listed: they are not violations and stay in negoptim-undecided-syntax.md for the Tech Lead.');
    process.exit(0);
}

// ---- check: scanner + AI review + numbered report ----
function countLines(f) { try { return fs.readFileSync(f, 'utf8').split('\n').length; } catch { return 0; } }
const started = new Date().toISOString();
const cfg = (() => { try { return readConfig(root); } catch { return {}; } })();
const r = runChecker(root, { trigger: 'manual', sessionId });

let ai = { status: 'off', text: 'switched off in .negoptim-standards.json', findings: [] };
if (cfg.aiReview !== 'off' && r.status !== 3) {
    const a = spawnSync(process.execPath, [path.join(here, 'ai-review.mjs'), root], { encoding: 'utf8', timeout: 540000, maxBuffer: 20e6,
        env: { ...process.env, NEGOPTIM_SESSION_ID: sessionId || '', NEGOPTIM_TRIGGER: 'manual' } });
    const out = a.stdout || '';
    const entry = logEntries().reverse().find((e) => e.source === 'ai-review' && e.at >= started);
    const cost = entry ? ` (${entry.seconds} s, $${Number(entry.costUsd || 0).toFixed(2)})` : '';
    if (a.status === 0 && /already approved/.test(out)) ai = { status: 'pass', text: 'passed earlier for exactly this code, so it was not asked again', findings: [] };
    else if (a.status === 0 && /no code was changed/.test(out)) ai = { status: 'none', text: 'nothing to review: no code changed since the snapshot', findings: [] };
    else if (a.status === 0) ai = { status: 'pass', text: `passed${cost}`, findings: entry?.advisory || [] };
    else if (a.status === 1) ai = { status: 'fail', text: `found ${entry?.findings?.length || 0} problem(s)${cost}`, findings: [...(entry?.findings || []), ...(entry?.advisory || [])] };
    else ai = { status: 'error', text: `could not run: ${(out || a.stderr || a.error?.message || 'no output').trim().split('\n').pop().slice(0, 200)}`, findings: [] };
}

// new syntax on the changed lines (Apex only: the other languages are not parsed)
const apexAst = await import(new URL('./apex-ast.mjs', import.meta.url)).catch(() => null);
const undecidedNames = new Set(r.notes.map((n) => `${n.file}|${n.name}`));
const files = [...(r.scope?.files?.keys() || [])];
const relOf = (f) => path.relative(root, f).replace(/\\/g, '/');
const rows = [];
const esc = (t) => String(t).replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
const split = (msg) => { const i = msg.indexOf(': '); return i > 0 ? [msg.slice(0, i), msg.slice(i + 2)] : [msg, '—']; };
for (const f of files) {
    const rel = relOf(f), lines = r.scope.files.get(f);
    let syntax = 'not parsed (only Apex is parsed)';
    if (/\.(cls|trigger)$/.test(f) && apexAst?.listConstructs) {
        // everyday basics (String, List, Id, System, @AuraEnabled …) are left out: they are not worth listing as new syntax
        const basics = new Set(apexAst.BASICS || []);
        const cs = (apexAst.listConstructs(fs.readFileSync(f, 'utf8'), f) || []).filter((c) => (lines === 'all' || lines.has(c.line)) && !basics.has(c.name.replace(/^@/, '').toLowerCase()));
        const names = [...new Set(cs.map((c) => c.name))].map((n) => (undecidedNames.has(`${rel}|${n}`) ? `${n} (undecided)` : n));
        syntax = names.length ? names.join(', ') : 'none';
    }
    const items = [];
    for (const x of r.findings.filter((x) => x.file === rel)) { const [p, fix] = split(x.msg); items.push([`${x.level} ${x.id}, line ${x.line} (scanner): ${p}`, fix]); }
    for (const x of ai.findings.filter((x) => projectPath(x.file) === rel)) items.push([`ERROR ${x.decisionId}, line ${x.line} (AI review): ${x.problem}`, x.fix]);
    for (const n of r.notes.filter((n) => n.file === rel)) items.push([`UNDECIDED ${n.name}, line ${n.line}`, 'none known yet: logged in negoptim-undecided-syntax.md for the Tech Lead']);
    if (!items.length) items.push(['none', '—']);
    items.forEach(([v, fix], i) => rows.push(`| ${i ? '' : esc(path.basename(f))} | ${i ? '' : esc(syntax)} | ${esc(v)} | ${esc(fix)} |`));
}

// number: one more than the highest existing report, so a re-run never overwrites
const dir = path.join(root, REPORTS);
fs.mkdirSync(dir, { recursive: true });
if (!fs.existsSync(path.join(dir, '.gitignore'))) fs.writeFileSync(path.join(dir, '.gitignore'), '*\n');
const n = Math.max(0, ...fs.readdirSync(dir).map((f) => Number((/^check-(\d+)\.md$/.exec(f) || [])[1] || 0))) + 1;
const file = path.join(dir, `check-${String(n).padStart(3, '0')}.md`);

const errors = r.findings.filter((x) => x.level === 'ERROR').length, warns = r.findings.filter((x) => x.level === 'WARN').length;
const changedLines = files.reduce((k, f) => k + (r.scope.files.get(f) === 'all' ? countLines(f) : r.scope.files.get(f).size), 0);
const st = snapshotStatus();
const summary = [
    r.status === 3 ? `- The scanner could not check the changes: ${esc(r.text)}`
        : files.length ? `- Checked ${files.length} file(s), ${changedLines} line(s) changed since the snapshot: ${files.map((f) => `${path.basename(f)} (${changedRanges(r.scope.files.get(f))})`).join(', ')}.`
            : '- No code has changed since the snapshot, so there was nothing new to check.',
    `- Rule scanner: ${errors} error(s), ${warns} warning(s), ${r.notes.length} undecided construct(s). AI review: ${ai.text}.`,
    `- Snapshot: ${st.lines[0]}`
];
const md = [
    `# negOptim check ${String(n).padStart(3, '0')}`, '',
    `${time(started)} · session ${short(sessionId)} · ${opt('--from') === 'fix' ? 're-check after /negoptim-standards:fix' : 'run by hand (/negoptim-standards:check)'}`, '',
    '## Summary', ...summary, '',
    '## By file', '',
    ...(rows.length ? ['| File | New syntax in the changed lines | Violation | Proposed replacement |', '|---|---|---|---|', ...rows] : ['Nothing to list.']), '',
    'Fix with `/negoptim-standards:fix`. Undecided constructs are not violations: the Tech Lead decides them.', ''
].join('\n');
fs.writeFileSync(file, md);
console.log(`Report: ${path.relative(root, file).replace(/\\/g, '/')}`);
console.log(summary.join('\n'));
stateDir(root);
process.exit(0);
