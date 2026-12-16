// The files the plugin writes for people, all in one visible folder at the project root, committed to git:
//   negoptim-review/INDEX.md            start here: one row per check report, and how many cases wait for the Tech Lead
//   negoptim-review/undecided.md        every case the standard does not settle yet, one table row per case
//   negoptim-review/reports/check-NNN-<session>.md   one report per check (by hand, /fix, before a deploy, when Claude finishes)
// Everything is a Markdown table. The folder and its files are created at session start, so they are always there.
import fs from 'node:fs';
import path from 'node:path';
import { changedRanges } from './scope.mjs';
import { stateDir } from './project.mjs';

export const REVIEW_DIR = 'negoptim-review';
const UNDECIDED = 'undecided.md';
const INDEX = 'INDEX.md';
const REPORTS = 'reports';
const day = () => new Date().toISOString().slice(0, 10);
const esc = (t) => String(t ?? '').replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim() || '—';
const rel = (root, f) => path.relative(root, path.resolve(root, String(f))).replace(/\\/g, '/');
const short = (id) => (id ? String(id).slice(0, 8) : 'unknown');
const readLines = (p) => (fs.existsSync(p) ? fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n').split('\n') : []);
const cells = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));

const UNDECIDED_HEAD = [
    '# negOptim undecided cases',
    '',
    'For the Tech Lead. Each row is a case the standard does not settle yet. Development did not stop: the code kept the syntax shown.',
    'Type **new syntax**: no rule mentions it (added by the plugin). Type **rule cannot be followed**: a rule exists, but none of its approved',
    'options can work here (added by Claude, with its reasons). A "rule cannot be followed" row with Status open or approved does not hold a',
    'deployment; the AI reviewer checks that no approved option fits. Tech Lead: set Status to approved, banned or alternative added, then',
    'update the skills. A banned row, or one marked alternative added, no longer lets the code through.',
    '',
    '| # | Syntax or case | Type | Rule | File | Why it was used | Approved options checked | First seen | Status |',
    '|---|---|---|---|---|---|---|---|---|'
];
const INDEX_HEAD = [
    '# negOptim review index',
    '',
    'Start here. Every check of the code changed in a session writes a report in `reports/`; each one is a row below.',
    'Cases the standard does not settle yet are in [undecided.md](undecided.md).',
    '',
    '| # | Date (UTC) | Session | Triggered by | Files | Rule scanner errors | AI review | Fixed since previous | Still open | Documented cases | New undecided | Deploy / validation | Report |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|---|'
];

// The folder and its files, created if missing. Never rewrites what is there.
export function ensureReviewFiles(root) {
    const dir = path.join(root, REVIEW_DIR);
    fs.mkdirSync(path.join(dir, REPORTS), { recursive: true });
    if (!fs.existsSync(path.join(dir, UNDECIDED))) fs.writeFileSync(path.join(dir, UNDECIDED), UNDECIDED_HEAD.join('\n') + '\n');
    if (!fs.existsSync(path.join(dir, INDEX))) fs.writeFileSync(path.join(dir, INDEX), INDEX_HEAD.join('\n') + '\n');
    return dir;
}

// ---- undecided.md ----
function undecidedRows(root) {
    const lines = readLines(path.join(root, REVIEW_DIR, UNDECIDED));
    const rows = [];
    lines.forEach((l, i) => {
        if (!/^\s*\|/.test(l) || /^\s*\|\s*#\s*\|/.test(l) || /^\s*\|[\s|:-]+\|\s*$/.test(l)) return;
        const c = cells(l);
        if (c.length >= 9) rows.push({ index: i, n: Number(c[0]) || 0, name: c[1], type: c[2], rule: c[3], file: c[4], why: c[5], checked: c[6], first: c[7], status: c[8].toLowerCase() });
    });
    return { lines, rows };
}

// Cases Claude documented as "rule cannot be followed" that still let the code through (status open or approved).
// Also reads the old negoptim-exception-requests.md headings ("## <decision id> · <file>") of earlier versions.
export function pendingCases(root) {
    const out = [];
    for (const r of undecidedRows(root).rows) {
        const id = (/[a-z]{2,4}-[\w-]+/.exec(r.rule) || [])[0];
        const file = (/[^\s`:]+\.[\w-]+(?:\.xml)?/.exec(r.file.replace(/`/g, '')) || [])[0];
        if (id && file && /cannot|violat/i.test(r.type) && !/banned|alternative/.test(r.status)) out.push({ id, file: file.replace(/\\/g, '/').replace(/^\.?\//, '') });
    }
    const old = path.join(root, 'negoptim-exception-requests.md');
    if (fs.existsSync(old)) {
        for (const m of fs.readFileSync(old, 'utf8').matchAll(/^#{2,3}\s+`?([a-z]{2,4}-[\w-]+)`?\s+(?:·|\||-|—)\s+`?([^\s`]+?)`?(?=\s|$)/gm)) out.push({ id: m[1], file: m[2].replace(/\\/g, '/').replace(/^\.?\//, '') });
    }
    return out;
}
export const isPendingFor = (pending, id, relFile) => pending.some((p) => p.id === id && (relFile === p.file || relFile.endsWith('/' + p.file)));

// New syntax found by the checker or the AI reviewer: one row per construct, its places added to the File cell (up to 10).
// notes: [{ name, kind, file, line, why }]. Rows a person or Claude wrote are kept as they are. Returns the number of new rows.
export function addUndecided(root, notes) {
    if (!notes.length) return 0;
    ensureReviewFiles(root);
    const p = path.join(root, REVIEW_DIR, UNDECIDED);
    const { lines, rows } = undecidedRows(root);
    let next = Math.max(0, ...rows.map((r) => r.n)) + 1, added = 0;
    for (const n of notes) {
        const where = `${rel(root, n.file)}:${n.line}`;
        const row = rows.find((r) => r.name === n.name && /new syntax/i.test(r.type));
        if (row) {
            const places = row.file.split(', ').filter((x) => x && x !== '—');
            if (!places.includes(where) && places.length < 10) {
                row.file = [...places, where].join(', ');
                lines[row.index] = `| ${row.n} | ${esc(row.name)} | ${esc(row.type)} | ${esc(row.rule)} | ${esc(row.file)} | ${esc(row.why)} | ${esc(row.checked)} | ${esc(row.first)} | ${esc(row.status)} |`;
            }
            continue;
        }
        const line = `| ${next} | ${esc(n.name)} | new syntax | — | ${esc(where)} | ${esc(n.why || `${n.kind}; added automatically, no rule mentions it`)} | — | ${day()} | open |`;
        const at = lines.length && lines[lines.length - 1] === '' ? lines.length - 1 : lines.length;
        lines.splice(at, 0, line);
        rows.push({ index: at, n: next, name: n.name, type: 'new syntax', rule: '—', file: where, why: '', checked: '—', first: day(), status: 'open' });
        next++; added++;
    }
    fs.writeFileSync(p, lines.join('\n').replace(/\n*$/, '\n'));
    return added;
}
export const openCases = (root) => undecidedRows(root).rows.filter((r) => /^(open|)$/.test(r.status)).length;

// ---- reports and INDEX.md ----
const stateFile = (root) => path.join(stateDir(root), 'reports.json');
const readState = (root) => { try { return JSON.parse(fs.readFileSync(stateFile(root), 'utf8')); } catch { return []; } };
const countLines = (f) => { try { return fs.readFileSync(f, 'utf8').split('\n').length; } catch { return 0; } };
const TRIGGERS = { manual: 'by hand (/negoptim-standards:check)', fix: 're-check after /negoptim-standards:fix', deploy: 'before a deployment or validation', finish: 'Claude finished (rule scanner only)' };

// r: runChecker result; ai: { status, text, findings: [{ file, line, decisionId, problem, fix, pending? }] }.
// Writes the report, adds the INDEX row and returns { file, relPath, n, line } (line = one-line summary for the developer).
export function writeReport(root, { trigger, sessionId, r, ai, started = new Date().toISOString(), newUndecided = 0, snapshotLine = '' }) {
    const dir = ensureReviewFiles(root);
    const reports = path.join(dir, REPORTS);
    const n = Math.max(0, ...fs.readdirSync(reports).map((f) => Number((/^check-(\d+)/.exec(f) || [])[1] || 0))) + 1;
    const num = String(n).padStart(3, '0');
    const name = `check-${num}-${short(sessionId)}.md`;
    const files = [...(r.scope?.files?.keys() || [])];
    const relOf = (f) => rel(root, f);
    const split = (msg) => { const i = msg.indexOf(': '); return i > 0 ? [msg.slice(0, i), msg.slice(i + 2)] : [msg, '—']; };

    // every finding, with a key to compare with the previous report
    const items = [];
    for (const x of r.findings || []) { const [p, fix] = split(x.msg); items.push({ key: `${x.file}|${x.id}`, file: x.file, line: x.line, id: x.id, source: 'rule scanner', level: /pending Tech Lead/.test(x.msg) ? 'documented' : x.level, problem: p, fix }); }
    for (const x of ai.findings || []) items.push({ key: `${relOf(x.file)}|${x.decisionId}`, file: relOf(x.file), line: x.line, id: x.decisionId, source: 'AI review', level: x.pending ? 'documented' : 'ERROR', problem: x.problem, fix: x.fix });
    const open = items.filter((i) => i.level === 'ERROR'), documented = items.filter((i) => i.level === 'documented'), warnings = items.filter((i) => i.level === 'WARN');
    const state = readState(root);
    const prev = state[state.length - 1];
    const now = new Set(items.filter((i) => i.level !== 'documented').map((i) => i.key));
    const fixed = prev ? (prev.open || []).filter((k) => !now.has(k)) : [];
    const changedLines = files.reduce((k, f) => k + (r.scope.files.get(f) === 'all' ? countLines(f) : r.scope.files.get(f).size), 0);
    const time = started.replace('T', ' ').slice(0, 16);

    const md = [
        `# negOptim check ${num}`, '',
        '## Summary', '',
        '| Item | Value |', '|---|---|',
        `| Date (UTC) | ${time} |`,
        `| Session | ${short(sessionId)} |`,
        `| Triggered by | ${TRIGGERS[trigger] || trigger} |`,
        `| Code checked | ${r.status === 3 ? `could not be identified: ${esc(r.text)}` : files.length ? `${files.length} file(s), ${changedLines} line(s) changed since the snapshot` : 'nothing changed since the snapshot'} |`,
        `| Rule scanner | ${r.status === 3 ? 'could not run' : `${(r.findings || []).filter((x) => x.level === 'ERROR').length} error(s), ${warnings.length} warning(s)`} |`,
        `| AI review | ${esc(ai.text)} |`,
        `| Fixed since the previous report | ${prev ? fixed.length : '— (first report)'} |`,
        `| Still open (must be fixed before deploying) | ${open.length} |`,
        `| Documented cases (no approved option fits) | ${documented.length} |`,
        `| New undecided syntax | ${newUndecided} (see ../undecided.md) |`,
        ...(snapshotLine ? [`| Snapshot | ${esc(snapshotLine)} |`] : []),
        '',
        '## Findings', '',
        ...(items.length ? ['| File | Line | Rule | Found by | Status | Problem | Approved replacement |', '|---|---|---|---|---|---|---|',
            ...items.map((i) => `| ${esc(path.basename(i.file))} | ${i.line ?? '—'} | ${esc(i.id)} | ${i.source} | ${i.level === 'ERROR' ? 'open' : i.level === 'WARN' ? 'warning' : 'documented, see ../undecided.md'} | ${esc(i.problem)} | ${esc(i.fix)} |`)]
            : ['| Result |', '|---|', '| No findings on the changed lines. |']),
        '',
        '## Fixed since the previous report', '',
        ...(fixed.length ? ['| File | Rule |', '|---|---|', ...fixed.map((k) => `| ${esc(k.split('|')[0])} | ${esc(k.split('|')[1])} |`)] : ['| Result |', '|---|', `| ${prev ? 'Nothing fixed since the previous report.' : 'This is the first report.'} |`]),
        '',
        '## Changed code checked', '',
        ...(files.length ? ['| File | Lines |', '|---|---|', ...files.map((f) => `| ${esc(relOf(f))} | ${esc(changedRanges(r.scope.files.get(f)))} |`)] : ['| Result |', '|---|', '| Nothing changed since the snapshot. |']),
        '',
        '## Deployment or validation result', '',
        '| Result |', '|---|', '| Not run yet after this check. |', ''
    ].join('\n');
    fs.writeFileSync(path.join(reports, name), md);

    const indexPath = path.join(dir, INDEX);
    const indexRow = `| ${n} | ${time} | ${short(sessionId)} | ${TRIGGERS[trigger] || trigger} | ${files.length} | ${r.status === 3 ? 'could not run' : (r.findings || []).filter((x) => x.level === 'ERROR').length} | ${esc(ai.short || ai.text)} | ${prev ? fixed.length : '—'} | ${open.length} | ${documented.length} | ${newUndecided} | not run | [${name}](reports/${name}) |`;
    fs.writeFileSync(indexPath, readLines(indexPath).join('\n').replace(/\n*$/, '\n') + indexRow + '\n');
    state.push({ n, name, at: started, sessionId, trigger, open: open.map((i) => i.key) });
    fs.writeFileSync(stateFile(root), JSON.stringify(state.slice(-200), null, 1));
    const relPath = `${REVIEW_DIR}/${REPORTS}/${name}`;
    const line = `report ${relPath}: ${open.length} open, ${prev ? fixed.length : 0} fixed since the previous report, ${documented.length} documented, ${newUndecided} new undecided. Index: ${REVIEW_DIR}/${INDEX}.`;
    return { file: path.join(reports, name), relPath, n, line, open: open.length };
}

// After a deploy or validation command: its result goes into the session's latest report and its INDEX row.
export function recordDeployResult(root, sessionId, result) {
    const state = readState(root);
    const last = [...state].reverse().find((s) => s.sessionId === (sessionId || s.sessionId) && s.trigger === 'deploy');
    if (!last) return null;
    const p = path.join(root, REVIEW_DIR, REPORTS, last.name);
    if (fs.existsSync(p)) {
        const text = fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
        const table = ['| Command | Kind | Result | Component errors | Test failures | Recorded (UTC) |', '|---|---|---|---|---|---|',
            `| ${esc(result.command)} | ${result.kind} | ${result.status} | ${result.componentErrors ?? '—'} | ${result.testFailures ?? '—'} | ${new Date().toISOString().replace('T', ' ').slice(0, 16)} |`].join('\n');
        const updated = text.includes('| Not run yet after this check. |')
            ? text.replace('| Result |\n|---|\n| Not run yet after this check. |', table)
            : text.replace(/\n*$/, '\n') + table.split('\n').slice(2).join('\n') + '\n';
        fs.writeFileSync(p, updated);
    }
    const indexPath = path.join(root, REVIEW_DIR, INDEX);
    const lines = readLines(indexPath);
    const i = lines.findIndex((l) => l.includes(`](reports/${last.name})`));
    if (i >= 0) {
        const c = cells(lines[i]);
        c[11] = `${result.kind}: ${result.status}`;
        lines[i] = `| ${c.join(' | ')} |`;
        fs.writeFileSync(indexPath, lines.join('\n').replace(/\n*$/, '\n'));
    }
    return last.name;
}

// Reads the AI review's entry in findings.log (written after `started`) into the shape writeReport takes.
export function aiResult(root, a, started, cfg = {}) {
    const res = aiResultInner(root, a, started, cfg);
    return res;
}
function aiResultInner(root, a, started, cfg) {
    if (a === 'skipped') return { status: 'skipped', text: 'not run yet: the rule scanner findings come first', short: 'not run yet', findings: [], newUndecided: 0 };
    if (cfg.aiReview === 'off') return { status: 'off', text: 'switched off in .negoptim-standards.json', short: 'off', findings: [] };
    if (!a) return { status: 'off', text: 'not run (the rule scanner could not identify the changed code)', short: 'not run', findings: [] };
    const logP = path.join(root, '.negoptim', 'findings.log');
    const entry = fs.existsSync(logP) ? fs.readFileSync(logP, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } })
        .filter((e) => e && e.source === 'ai-review' && e.at >= started).pop() : null;
    const out = a.stdout || '';
    const cost = entry ? ` (${entry.seconds} s, $${Number(entry.costUsd || 0).toFixed(2)})` : '';
    const nu = entry?.newUndecided || 0;
    const advisory = (entry?.advisory || []).map((f) => ({ ...f, pending: /pending Tech Lead decision/.test(f.fix || '') }));
    if (a.status === 0 && /already approved/.test(out)) return { status: 'pass', text: 'passed earlier for exactly this code', short: 'passed', findings: [], newUndecided: nu };
    if (a.status === 0 && /no code was changed/.test(out)) return { status: 'none', text: 'nothing to review', short: 'nothing to review', findings: [], newUndecided: nu };
    if (a.status === 0) return { status: 'pass', text: `passed${cost}`, short: 'passed', findings: advisory, newUndecided: nu };
    if (a.status === 1 && /AI review found/.test(out)) return { status: 'fail', text: `found ${entry?.findings?.length || 0} problem(s)${cost}`, short: `${entry?.findings?.length || 0} problem(s)`, findings: [...(entry?.findings || []), ...advisory], newUndecided: nu };
    return { status: 'error', text: `could not run: ${(out || a.stderr || a.error?.message || 'no output').trim().split('\n').pop().slice(0, 200)}`, short: 'could not run', findings: [] };
}
