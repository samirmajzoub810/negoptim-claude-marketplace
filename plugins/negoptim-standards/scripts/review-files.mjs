// The files the plugin writes for people, in one visible folder at the project root, committed to git. All tables.
//   negoptim-review/REVIEW.md     the state of the changed code at its last check before a deployment: what is not fixed and
//                                 why, and which rules were checked and passed. Overwritten each time; git keeps the history.
//   negoptim-review/undecided.md  cases the standard does not settle yet, one row each, for the Tech Lead.
//   negoptim-review/AUDIT.md      only when a person runs /negoptim-standards:audit (existing code included). Overwritten.
// Nothing here is written by Claude or costs tokens: the files are built from the results the checks already produce.
import fs from 'node:fs';
import path from 'node:path';

export const REVIEW_DIR = 'negoptim-review';
const UNDECIDED = 'undecided.md';
const day = () => new Date().toISOString().slice(0, 10);
const stamp = (iso = new Date().toISOString()) => iso.replace('T', ' ').slice(0, 16) + ' UTC';
const esc = (t) => String(t ?? '').replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim() || '—';
const rel = (root, f) => path.relative(root, path.resolve(root, String(f))).replace(/\\/g, '/');
const readLines = (p) => (fs.existsSync(p) ? fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n').split('\n') : []);
const cells = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));

// The rules the pattern checker applies, by kind of file (for "checked and passed").
const AREAS = [
    { name: 'Apex', match: /\.(cls|trigger)$/, rules: ['apx-ann', 'apx-async', 'apx-batch', 'apx-callout', 'apx-cname', 'apx-crud', 'apx-cstyle', 'apx-ctor', 'apx-dec', 'apx-doc',
        'apx-inner', 'apx-itype', 'apx-json', 'apx-label', 'apx-limits', 'apx-loop', 'apx-mbool', 'apx-mname', 'apx-names', 'apx-null', 'apx-oop', 'apx-perm', 'apx-restin',
        'apx-session', 'apx-share', 'apx-static', 'apx-tcls', 'apx-testm', 'apx-tguard', 'apx-trigger', 'as-batchops', 'as-cdc', 'as-queue', 'as-sched', 'dml-partial',
        'dml-style', 'int-files', 'int-retry', 'int-xml', 'sq-config', 'sq-fields', 'sq-order', 'sq-result', 'sq-search', 'sq-sec', 'trg-args', 'trg-ctx', 'trg-hname'] },
    { name: 'LWC JavaScript', match: /[\\/]lwc[\\/].*\.js$/, rules: ['lwc-getters', 'lwc-loading', 'lwc-properties', 'lwh-dyn', 'lwh-modal', 'lwj-adapters', 'lwj-async',
        'lwj-decl', 'lwj-err', 'lwj-event', 'lwj-fmt', 'lwj-func', 'lwj-global', 'lwj-i18n', 'lwj-modules', 'lwj-name'] },
    { name: 'LWC templates', match: /[\\/]lwc[\\/].*\.html$/, rules: ['lwc-loading', 'lwh-base', 'lwh-cond', 'lwh-dyn', 'lwh-loop', 'lwh-text'] },
    { name: 'Metadata', match: /-meta\.xml$/, rules: ['cfg-api', 'cfg-cmdt', 'cfg-label', 'cfg-names', 'cfg-ps', 'dml-share', 'fld-calc', 'fld-doc', 'fld-label', 'fld-name',
        'fld-rel', 'fld-reltype', 'flw-doc', 'flw-fault', 'flw-mode', 'flw-name', 'flw-type', 'obj-misc', 'obj-name'] }
];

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

// The folder and undecided.md, created if missing. Never rewrites what is there.
export function ensureReviewFiles(root) {
    const dir = path.join(root, REVIEW_DIR);
    fs.mkdirSync(dir, { recursive: true });
    if (!fs.existsSync(path.join(dir, UNDECIDED))) fs.writeFileSync(path.join(dir, UNDECIDED), UNDECIDED_HEAD.join('\n') + '\n');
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
export const undecidedNames = (root) => undecidedRows(root).rows.filter((r) => /new syntax/i.test(r.type)).map((r) => r.name);

// Cases Claude documented as "rule cannot be followed" that still let the code through (status open or approved), with the
// reason. Also reads the old negoptim-exception-requests.md headings ("## <decision id> · <file>") of versions before 1.15.
export function pendingCases(root) {
    const out = [];
    for (const r of undecidedRows(root).rows) {
        const id = (/[a-z]{2,4}-[\w-]+/.exec(r.rule) || [])[0];
        const file = (/[^\s`:]+\.[\w-]+(?:\.xml)?/.exec(r.file.replace(/`/g, '')) || [])[0];
        if (id && file && /cannot|violat/i.test(r.type) && !/banned|alternative/.test(r.status)) out.push({ id, file: file.replace(/\\/g, '/').replace(/^\.?\//, ''), why: r.why });
    }
    const old = path.join(root, 'negoptim-exception-requests.md');
    if (fs.existsSync(old)) {
        for (const m of fs.readFileSync(old, 'utf8').matchAll(/^#{2,3}\s+`?([a-z]{2,4}-[\w-]+)`?\s+(?:·|\||-|—)\s+`?([^\s`]+?)`?(?=\s|$)/gm)) out.push({ id: m[1], file: m[2].replace(/\\/g, '/').replace(/^\.?\//, ''), why: 'see negoptim-exception-requests.md' });
    }
    return out;
}
export const isPendingFor = (pending, id, relFile) => pending.some((p) => p.id === id && (relFile === p.file || relFile.endsWith('/' + p.file)));

// one name for near-identical spellings: case, backticks, punctuation and spacing do not count
const key = (name) => String(name).toLowerCase().replace(/`/g, '').replace(/[^a-z0-9@.<>]+/g, ' ').trim();
const writeRow = (r) => `| ${r.n} | ${esc(r.name)} | ${esc(r.type)} | ${esc(r.rule)} | ${esc(r.file)} | ${esc(r.why)} | ${esc(r.checked)} | ${esc(r.first)} | ${esc(r.status)} |`;

// New syntax found by the checker or the AI reviewer: one row per construct, its places added to the File cell (up to 10).
// notes: [{ name, kind, file, line, why }]. Rows a person or Claude wrote keep their content. Rows whose files no longer exist
// get "(file no longer exists)", so a renamed component does not leave a stale case. Returns the number of new rows.
export function addUndecided(root, notes) {
    ensureReviewFiles(root);
    const p = path.join(root, REVIEW_DIR, UNDECIDED);
    const { lines, rows } = undecidedRows(root);
    let next = Math.max(0, ...rows.map((r) => r.n)) + 1, added = 0, changed = false;
    for (const n of notes) {
        const where = `${rel(root, n.file)}:${n.line}`;
        const row = rows.find((r) => key(r.name) === key(n.name) && /new syntax/i.test(r.type));
        if (row) {
            const places = row.file.split(', ').filter((x) => x && x !== '—' && !/no longer exists/.test(x));
            if (!places.includes(where) && places.length < 10) { row.file = [...places, where].join(', '); lines[row.index] = writeRow(row); changed = true; }
            continue;
        }
        const r = { n: next, name: n.name, type: 'new syntax', rule: '—', file: where, why: n.why || `${n.kind}; added automatically, no rule mentions it`, checked: '—', first: day(), status: 'open' };
        const at = lines.length && lines[lines.length - 1] === '' ? lines.length - 1 : lines.length;
        lines.splice(at, 0, writeRow(r));
        rows.forEach((x) => { if (x.index >= at) x.index++; });
        rows.push({ ...r, index: at });
        next++; added++; changed = true;
    }
    for (const r of rows) {
        if (!/new syntax/i.test(r.type) || /no longer exists/.test(r.file)) continue;
        const paths = r.file.split(', ').map((x) => x.replace(/:\d+$/, '')).filter((x) => x && x !== '—');
        if (paths.length && paths.every((f) => !fs.existsSync(path.join(root, f)))) { r.file = `${r.file} (file no longer exists)`; lines[r.index] = writeRow(r); changed = true; }
    }
    if (changed) fs.writeFileSync(p, lines.join('\n').replace(/\n*$/, '\n'));
    return added;
}
export const openCases = (root) => undecidedRows(root).rows.filter((r) => /^(open|)$/.test(r.status) && !/no longer exists/.test(r.file)).length;

// ---- REVIEW.md and AUDIT.md ----
// r: runChecker result; ai: aiResult(). Facts from this check only: nothing is inferred from earlier checks.
function reviewTable(root, { title, intro, r, ai }) {
    const files = [...(r.scope?.files?.keys() || [])].map((f) => rel(root, f));
    const pending = pendingCases(root);
    const split = (msg) => { const i = msg.indexOf(': '); return i > 0 ? [msg.slice(0, i), msg.slice(i + 2)] : [msg, '—']; };
    const notFixed = [];
    for (const x of r.findings || []) {
        const [problem, fix] = split(x.msg.replace(/ \[pending Tech Lead decision[^\]]*\]/, ''));
        const doc = pending.find((p) => p.id === x.id && (x.file === p.file || x.file.endsWith('/' + p.file)));
        notFixed.push({ id: x.id, problem, why: doc ? `No approved option fits: ${doc.why} (undecided.md)` : x.level === 'WARN' ? 'Warning only, does not block' : fix === '—' ? 'Open: not fixed yet' : `Open: fix with ${fix}`, file: x.file, by: 'rule scanner' });
    }
    for (const x of ai.findings || []) {
        const doc = pending.find((p) => p.id === x.decisionId && (rel(root, x.file) === p.file || rel(root, x.file).endsWith('/' + p.file)));
        notFixed.push({ id: x.decisionId, problem: x.problem, why: doc ? `No approved option fits: ${doc.why} (undecided.md)` : `Open: ${x.fix}`, file: rel(root, x.file), by: 'AI review' });
    }
    const found = new Set(notFixed.map((n) => n.id));
    const passed = AREAS.map((a) => ({ name: a.name, rules: !r.off && files.some((f) => a.match.test(f)) ? a.rules.filter((id) => !found.has(id)) : [] })).filter((a) => a.rules.length);
    const scanner = r.off ? 'not run: the developer switched it off' : r.status === 3 ? `could not run (${esc(r.text)})` : (r.findings || []).some((x) => x.level === 'ERROR') ? 'findings' : 'passed';
    return [
        `# ${title}`, '',
        `${intro} · ${files.length} file(s) · rule scanner: ${scanner} · AI review: ${esc(ai.text)}`, '',
        '## Not fixed', '',
        ...(notFixed.length ? ['| Rule | Issue | Why it is not fixed | File | Found by |', '|---|---|---|---|---|',
            ...notFixed.map((n) => `| ${esc(n.id)} | ${esc(n.problem)} | ${esc(n.why)} | ${esc(path.basename(n.file))} | ${n.by} |`)]
            : ['| Result |', '|---|', r.off ? '| Nothing found, but the rule scanner did not run. |' : '| Nothing: every finding was fixed. |']),
        '',
        '## Checked and passed', '',
        ...(passed.length ? ['| Area | Rules checked and passed |', '|---|---|', ...passed.map((a) => `| ${a.name} | ${a.rules.join(', ')} (${a.rules.length}) |`),
            ...(ai.status === 'pass' ? [`| AI review | every decision of the skills for these files |`] : [])]
            : r.off && ai.status === 'pass' ? ['| Area | Rules checked and passed |', '|---|---|', '| AI review | every decision of the skills for these files |']
            : ['| Result |', '|---|', r.off ? '| No rule was checked: the developer switched the rule scanner off. |' : '| No file the rule scanner checks was changed. |']),
        '',
        `Cases for the Tech Lead: [undecided.md](undecided.md). The code changes themselves are in git.`, ''
    ].join('\n');
}

// Before a deployment or validation: REVIEW.md, overwritten. Returns { relPath, line, open }.
export function writeReview(root, { r, ai, started }) {
    ensureReviewFiles(root);
    const md = reviewTable(root, { title: 'negOptim review: code changed since the last deployment', intro: `Checked before a deployment on ${stamp(started)}`, r, ai });
    fs.writeFileSync(path.join(root, REVIEW_DIR, 'REVIEW.md'), md);
    const open = (r.findings || []).filter((x) => x.level === 'ERROR').length + (ai.findings || []).filter((x) => !x.pending).length;
    return { relPath: `${REVIEW_DIR}/REVIEW.md`, open, line: `review written to ${REVIEW_DIR}/REVIEW.md (${open} open, ${pendingCases(root).length} documented case(s)).` };
}

// /negoptim-standards:audit: AUDIT.md, overwritten.
export function writeAudit(root, { r, ai, started, targets }) {
    ensureReviewFiles(root);
    const md = reviewTable(root, { title: 'negOptim audit: existing code included', intro: `Run by hand on ${stamp(started)} for ${targets.join(', ')}`, r, ai });
    fs.writeFileSync(path.join(root, REVIEW_DIR, 'AUDIT.md'), md);
    return { relPath: `${REVIEW_DIR}/AUDIT.md` };
}

// After a deploy or validation command: its result is added to REVIEW.md's first line.
export function recordDeployResult(root, result) {
    const p = path.join(root, REVIEW_DIR, 'REVIEW.md');
    if (!fs.existsSync(p)) return null;
    const lines = readLines(p);
    const i = lines.findIndex((l) => l.startsWith('Checked before a deployment'));
    if (i < 0) return null;
    lines[i] = lines[i].replace(/ · (deployment|validation): .*$/, '') + ` · ${result.kind}: ${result.status}${result.componentErrors ? `, ${result.componentErrors} component error(s)` : ''}${result.testFailures ? `, ${result.testFailures} test failure(s)` : ''}`;
    fs.writeFileSync(p, lines.join('\n'));
    return 'REVIEW.md';
}

// Reads the AI review's entry in findings.log (written after `started`).
export function aiResult(root, a, started, cfg = {}) {
    if (a === 'skipped') return { status: 'skipped', text: 'not run yet: the rule scanner findings come first', findings: [], newUndecided: 0 };
    if (cfg.aiReview === 'off') return { status: 'off', text: 'switched off in .negoptim-standards.json', findings: [], newUndecided: 0 };
    if (a === 'auto-off') return { status: 'off', text: 'not run: the developer switched the automatic review off', findings: [], newUndecided: 0 };
    if (!a) return { status: 'off', text: 'not run', findings: [], newUndecided: 0 };
    const logP = path.join(root, '.negoptim', 'findings.log');
    const entry = fs.existsSync(logP) ? fs.readFileSync(logP, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } })
        .filter((e) => e && e.source === 'ai-review' && e.at >= started).pop() : null;
    const out = a.stdout || '';
    const cost = entry ? ` (${entry.seconds} s, $${Number(entry.costUsd || 0).toFixed(2)})` : '';
    const nu = entry?.newUndecided || 0;
    const advisory = (entry?.advisory || []).map((f) => ({ ...f, pending: /pending Tech Lead decision/.test(f.fix || '') }));
    if (a.status === 0 && /already approved/.test(out)) return { status: 'pass', text: 'passed earlier for exactly this code', findings: [], newUndecided: 0 };
    if (a.status === 0 && /no code was changed/.test(out)) return { status: 'none', text: 'nothing to review', findings: [], newUndecided: 0 };
    if (a.status === 0) return { status: 'pass', text: `passed${cost}`, findings: advisory, newUndecided: nu };
    if (a.status === 1 && /AI review found/.test(out)) return { status: 'fail', text: `found ${entry?.findings?.length || 0} problem(s)${cost}`, findings: [...(entry?.findings || []), ...advisory], newUndecided: nu };
    return { status: 'error', text: `could not run: ${(out || a.stderr || a.error?.message || 'no output').trim().split('\n').pop().slice(0, 200)}`, findings: [], newUndecided: 0 };
}
