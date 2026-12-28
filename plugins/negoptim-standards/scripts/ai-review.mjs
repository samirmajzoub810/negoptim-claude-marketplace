#!/usr/bin/env node
// negOptim AI review: a separate Claude request with no tools (the matching skills and the code are in the request) reviews the code changed in this session against the
// whole negOptim standard, including ways of writing a rule that the pattern checker misses.
// Scope: only the lines added or modified in this session (see scope.mjs). Existing code is never reported.
// Problems the checker already reports, baseline entries and approved exceptions are not reported again.
// Used by gate.mjs before deployments when .negoptim-standards.json has "aiReview": "required" (default).
// Exit 0 = pass, 1 = violations, 3 = review could not run.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { computeScope, inScope, changedRanges } from './scope.mjs';
import { stateDir } from './project.mjs';
import { REVIEW_DIR, pendingCases, isPendingFor, addUndecided, undecidedNames } from './review-files.mjs';
import { expandPaths } from './checks.mjs';
import { isKitFile } from './ui-kit.mjs';
import { signatureOf, markSeen } from './review-state.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
// built plugin: ../skills; source tree: ../.claude/skills
const skillsDir = [path.resolve(here, '..', 'skills'), path.resolve(here, '..', '.claude', 'skills')].find((d) => fs.existsSync(d)) || path.resolve(here, '..', 'skills');
const root = path.resolve(process.argv[2] || '.');
const stateFile = path.join(root, '.negoptim', 'reviewed.json');
const rel = (p) => path.relative(root, p).replace(/\\/g, '/');
const readJson = (name, fallback) => (fs.existsSync(path.join(root, name)) ? JSON.parse(fs.readFileSync(path.join(root, name), 'utf8')) : fallback);
// the Tech Lead's per-rule switches (see check-standards.mjs): "off" decisions are not reported, "warn" ones never block
const ruleSwitches = readJson('.negoptim-standards.json', {}).rules || {};
const offRules = Object.keys(ruleSwitches).filter((id) => ruleSwitches[id] === 'off');
// "ui-*" switches a whole family. Screen design findings are advice unless the Tech Lead makes them errors, as in the checker.
const switchOf = (id) => ruleSwitches[id] ?? ruleSwitches[`${String(id).split('-')[0]}-*`] ?? (/^ui-/.test(id) ? 'warn' : undefined);

const project = path.join(root, 'sfdx-project.json');
const dirs = fs.existsSync(project) ? JSON.parse(fs.readFileSync(project, 'utf8')).packageDirectories.map((p) => p.path) : ['force-app'];
// NEGOPTIM_AUDIT_PATHS (set by /negoptim-standards:audit only): whole files under these paths, existing code included
const auditPaths = (() => { try { return JSON.parse(process.env.NEGOPTIM_AUDIT_PATHS || 'null'); } catch { return null; } })();
const scope = Array.isArray(auditPaths) ? { mode: 'audit', files: new Map(expandPaths(root, auditPaths).map((f) => [f, 'all'])), note: '' } : computeScope(root, dirs);
if (scope.mode === 'none') { console.log(`negOptim AI review could not run: ${scope.note}`); process.exit(3); }
const targets = [...scope.files.keys()].filter((f) => fs.existsSync(f) && !isKitFile(f)); // the plugin's own UI kit is not reviewed
if (!targets.length) { console.log('negOptim AI review: no code was changed in this session.'); process.exit(0); }

// skip files already approved for these exact changed lines
const reviewed = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : {};
const signature = (f) => signatureOf(f, scope.files.get(f));
const pending = targets.filter((f) => reviewed[rel(f)] !== signature(f));
if (!pending.length) { console.log('negOptim AI review: this session\'s changes were already approved.'); process.exit(0); }

// the pattern checker's findings on the same lines: passed to the reviewer and removed from its result
const checkerRun = spawnSync(process.execPath, [path.join(here, 'check-standards.mjs'), '--root', root, ...pending], { encoding: 'utf8', maxBuffer: 50e6 });
const checkerFindings = [];
for (const line of (checkerRun.stdout || '').split('\n')) {
    const m = /^(ERROR|WARN) \[([\w-]+)\] (.+?):(\d+) (.*)$/.exec(line.trim());
    if (m && inScope(scope.files, m[3], Number(m[4]))) checkerFindings.push({ level: m[1], id: m[2], file: path.resolve(m[3]), line: Number(m[4]), msg: m[5] });
}

const schema = {
    type: 'object', required: ['verdict', 'findings'],
    properties: {
        verdict: { type: 'string', enum: ['pass', 'fail'] },
        undecided: { type: 'array', items: { type: 'object', required: ['file', 'line', 'name'],
            properties: { file: { type: 'string' }, line: { type: 'integer' }, name: { type: 'string' }, why: { type: 'string' } } } },
        findings: { type: 'array', items: { type: 'object', required: ['file', 'line', 'quote', 'decisionId', 'problem', 'fix'],
            properties: { file: { type: 'string' }, line: { type: 'integer' }, quote: { type: 'string' }, decisionId: { type: 'string' }, problem: { type: 'string' }, fix: { type: 'string' },
                alternativeExists: { type: 'boolean' } } } }
    }
};
// cases Claude documented in negoptim-review/undecided.md as "rule cannot be followed" (no approved option fits)
const requestsFile = path.join(root, REVIEW_DIR, 'undecided.md');
const requested = pendingCases(root);
const known = checkerFindings.map((f) => `- ${rel(f.file)}:${f.line} [${f.id}] ${f.msg}`);
const prompt = [
    'You are the negOptim code reviewer. Review ONLY the code changed in this session, listed below. Everything else in these files is existing code: do not report it, even if it breaks the standard.',
    ...pending.map((f) => `- ${f}: changed lines ${changedRanges(scope.files.get(f))}`),
    'Report a finding only for a changed line (give that line number and the file path exactly as written in the code section). In "quote", copy the text of that one line exactly, without the line number. When something is missing, quote the line where it belongs. A script compares the quote with the file.',
    '',
    'The standard (the skills that match these files) and the code are at the end of this message. In the code, lines that start with + are the changed lines; the others are context. You have no tools and no other files: never report something that only another file could confirm.',
    'Check every decision in those skills, including the ones a pattern checker also covers: look for different ways of writing the same problem, for example a query inside a helper method that a loop calls.',
    'Report a finding only for a clear violation of an approved decision or MUST rule that a reviewer could defend from the skill text, for example:',
    'a non-approved option, a parallel helper instead of NegoptimHelper/c/appHelper, a summed value computed in Apex instead of an aggregate query, a query+insert/update instead of upsert by external id,',
    'a library imported as an ES module instead of loadScript, a misleading name, a missing ApexDoc on a changed public method, or an approved option used in a case its "use when" text excludes.',
    'Do NOT report style preferences, choices between options that are all approved, or anything the skills do not decide.',
    'Existing violations in the project baseline and approved exceptions are removed from your answer automatically: do not look for them.',
    known.length
        ? 'The pattern checker already reported these problems on the changed lines. Do not repeat them:\n' + known.join('\n')
        : 'The pattern checker reported no problems on the changed lines.',
    ...(offRules.length ? [`The Tech Lead switched these decisions off for this project: do not report them: ${offRules.join(', ')}.`] : []),
    ...(requested.length ? [`The developer's AI documented these deviations in ${requestsFile}, saying no approved alternative fits: ${requested.map((r) => `${r.id} in ${r.file}`).join('; ')}. `
        + 'Its text is at the end of this message. For each one on a changed line, check the skills: if an approved alternative does fit this code, report it as a finding with alternativeExists = true and name that alternative in fix. '
        + 'If none fits, report nothing for it. For every other finding, set alternativeExists = true when the skills name an approved replacement that fits.'] : []),
    'Separately, list in "undecided" (not in findings) any platform feature, annotation, base component, module, metadata element or pattern on a changed line that no skill mentions at all, '
        + 'in any file type, so the Tech Lead can decide it. Ordinary language (variables, loops, strings, standard types) is not undecided. These never fail the review.'
        + (undecidedNames(root).length ? ` Already listed (reuse the exact name when it is the same construct, do not invent a new name for it): ${undecidedNames(root).slice(0, 80).join('; ')}.` : ''),
    'ApexDoc (apx-doc) applies to the class header and to public/global methods of top-level classes; methods of inner wrapper classes do not need it.',
    'verdict = "fail" if there is at least one finding, otherwise "pass". Use the decision id in brackets from the skill (e.g. apx-helper).'
].join('\n');

// ---- what the reviewer gets: the matching skills (with the references that hold their detail) and the numbered code ----
const readText = (p) => { try { return fs.readFileSync(p, 'utf8').replace(/\r/g, ''); } catch { return ''; } };
const skillText = (n) => readText(path.join(skillsDir, n, 'SKILL.md')).replace(/^---\n[\s\S]*?\n---\n/, '');
function skillsFor(files) {
    const want = new Map(); // skill -> extra files of that skill
    const add = (n, ...extra) => { if (!want.has(n)) want.set(n, new Set()); for (const e of extra) want.get(n).add(e); };
    for (const f of files) {
        const p = f.replace(/\\/g, '/'), t = readText(f);
        if (/\.(cls|trigger)$/.test(p)) {
            add('negoptim-apex', 'references/examples.md'); add('negoptim-data-access');
            if (/@isTest|testMethod/i.test(t)) add('negoptim-apex', 'references/testing.md');
            if (/\.trigger$/.test(p) || /Trg_\w+_Handler/.test(t)) add('negoptim-apex', 'references/triggers.md');
            if (/Batchable|Queueable|Schedulable|@future|EventBus|enqueueJob/i.test(t)) add('negoptim-async');
            if (/HttpRequest|new Http\(|Messaging\.|ContentVersion|Dom\.Document|Metadata\.Operations/i.test(t)) add('negoptim-integration');
        } else if (/\/lwc\//.test(p)) {
            add('negoptim-lwc', 'assets/negoptimLoader.html', 'assets/negoptimLoader.css');
            if (/\bui-(action-bar|legend|col-edit|col-ref|row-ok|row-error|level-late)\b|kind:\s*'(edit|ref)'/.test(t)) add('negoptim-line-validation');
            if (/gridSettingsPlugin|grid-settings-plugin/i.test(t)) add('negoptim-grid-settings');
            if (/<ntoolkit-|\bui-kpi\b/i.test(t)) add('negoptim-toolkit');
        }
        else if (/\/aura\/|\.(page|component)$/.test(p)) add('negoptim-legacy-ui');
        else add('negoptim-metadata');
    }
    return [...want].map(([n, extra]) => `## Skill ${n}\n${skillText(n)}` + [...extra].map((e) => { const x = readText(path.join(skillsDir, n, e)); return x ? `\n### ${n}/${e}\n${x}` : ''; }).join('')).join('\n\n');
}
// changed lines marked +; long files keep 25 lines around each change
function numbered(f) {
    const v = scope.files.get(f), L = readText(f).split('\n');
    const on = (n) => v === 'all' || v.has(n);
    const near = (n) => { if (L.length <= 400) return true; for (let k = n - 25; k <= n + 25; k++) if (on(k)) return true; return false; };
    const out = []; let gap = false;
    L.forEach((t, i) => { if (near(i + 1)) { out.push(`${on(i + 1) ? '+' : ' '}${i + 1}| ${t}`); gap = false; } else if (!gap) { out.push('  ...'); gap = true; } });
    return `## ${rel(f)}\n${out.join('\n')}`;
}
// files in groups of at most about 120,000 characters of code, one request each (an audit can cover many files)
const groups = [];
for (const f of pending) { const n = numbered(f), g = groups[groups.length - 1]; if (g && g.size + n.length <= 120000) { g.files.push(f); g.code.push(n); g.size += n.length; } else groups.push({ files: [f], code: [n], size: n.length }); }
const promptFor = (g) => prompt
    + (requested.length ? `\n\n# ${rel(requestsFile)}\n${readText(requestsFile)}` : '')
    + '\n\n# THE STANDARD\n' + skillsFor(g.files) + '\n\n# THE CODE\n' + g.code.join('\n\n');

// The prompt goes in on stdin and the arguments are passed without a shell, so quotes, <, >, & and line breaks in the
// prompt reach the reviewer unchanged. A shell is used only when claude is a .cmd shim (npm install on Windows).
const MODEL = 'claude-sonnet-5-6'; // the exact model, so a review does not change when the "sonnet" alias moves on
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'negoptim-review-'));
// no tools, no settings, hooks, plugins or MCP servers: the reviewer can only read what is in the request
const args = ['-p', '--model', MODEL, '--tools', '', '--setting-sources', '', '--strict-mcp-config',
    '--system-prompt', 'You review Salesforce code against a written company standard. Answer only with the requested structure.',
    '--no-session-persistence', '--output-format', 'json', '--json-schema', JSON.stringify(schema), '--max-budget-usd', '3'];
const opts = { cwd: tmp, encoding: 'utf8', timeout: 480000, maxBuffer: 50e6, env: { ...process.env, NEGOPTIM_REVIEWER: '1' } };
// NEGOPTIM_CLAUDE_BIN: another claude executable (not on PATH), or a .mjs/.js stand-in used by the tests.
const bin = process.env.NEGOPTIM_CLAUDE_BIN || 'claude';
const started = Date.now();
const call = (input) => {
    const o = { ...opts, input };
    let r = /\.(mjs|js)$/.test(bin) ? spawnSync(process.execPath, [bin, ...args], o) : spawnSync(bin, args, o);
    if (r.error?.code === 'ENOENT' && process.platform === 'win32') {
        const quote = (a) => `"${String(a).replace(/"/g, '""')}"`;
        r = spawnSync(`${quote(bin)} ${args.map(quote).join(' ')}`, { ...o, shell: true });
    }
    return r;
};
const prompts = groups.map(promptFor), runs = prompts.map(call), r = runs.find((x) => x.status !== 0) || runs[runs.length - 1];
const seconds = Math.round((Date.now() - started) / 1000);

// Audit record of every review (prompt, raw answer, cost, time) in .negoptim/reviews/, so a reviewer's decision can be checked later.
const reviewsDir = path.join(stateDir(root), 'reviews');
fs.mkdirSync(reviewsDir, { recursive: true });
const auditFile = path.join(reviewsDir, `${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
const audit = { at: new Date().toISOString(), model: MODEL, seconds, files: pending.map((f) => ({ file: rel(f), changedLines: changedRanges(scope.files.get(f)) })),
    checkerFindings: checkerFindings.length, prompt: prompts.join('\n\n=== next request ===\n\n'), exitCode: r.status, stdout: runs.map((x) => x.stdout || '').join('\n').slice(0, 200000), stderr: (r.stderr || '').slice(0, 20000) };
fs.writeFileSync(auditFile, JSON.stringify(audit, null, 1));

let review = { findings: [], undecided: [] }, cost = 0;
try {
    for (const x of runs) {
        const out = JSON.parse(x.stdout.slice(x.stdout.indexOf('{')));
        cost += out.total_cost_usd || 0;
        const one = out.structured_output || JSON.parse(out.result);
        if (!one || !Array.isArray(one.findings)) throw new Error('no findings list');
        review.findings.push(...one.findings); review.undecided.push(...(one.undecided || []));
    }
} catch {
    console.log(`negOptim AI review could not run: ${(r.stderr || r.stdout || r.error?.message || 'no output').slice(0, 500)}`);
    process.exit(3);
}

// filter in code, not by trusting the prompt
const baseline = new Set(readJson('.negoptim-baseline.json', []));
const approved = readJson('.negoptim-exceptions.json', []).filter((e) => e.approvedBy && e.reason);
const lineText = (file, n) => { try { return fs.readFileSync(file, 'utf8').split('\n')[n - 1]?.trim() || ''; } catch { return ''; } };
const isPending = (f, file) => isPendingFor(requested, f.decisionId, rel(file));
// The reviewer may write a path shorter than the one it was given (InvoiceServices.cls): match it to the one reviewed file
// whose path ends with it, so a real finding is not dropped as "not a changed line".
const resolveFile = (p) => {
    const abs = path.resolve(root, p || '');
    if (scope.files.has(abs)) return abs;
    const tail = String(p || '').replace(/\\/g, '/').replace(/^\.?\//, '').toLowerCase();
    const hits = pending.filter((x) => { const r2 = x.replace(/\\/g, '/').toLowerCase(); return tail && (r2 === tail || r2.endsWith('/' + tail)); });
    return hits.length === 1 ? hits[0] : abs;
};
// A finding must be provable: its quote is a changed line of the file, and its rule is in the standard the reviewer received.
// This proves that the finding is about real code and a real rule, not that the judgment is right. What cannot be proven is
// shown to the developer but never holds a deployment. A wrong line number is corrected when the quote is found elsewhere.
const squash = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const standardText = skillsFor(pending);
const standardIds = new Set([...standardText.matchAll(/\[([^\]\n]+)\]/g)].flatMap((m) => m[1].match(/\b[a-z]{2,4}-[a-z0-9]+\b/g) || []));
function prove(f, file) {
    let id = String(f.decisionId || '').trim(), line = f.line, unproven = null;
    if (!standardIds.has(id)) {
        const inner = (id.match(/\b[a-z]{2,4}-[a-z0-9]+\b/g) || []).find((x) => standardIds.has(x));
        if (inner) id = inner; // "lwj-state / Loading state (rule 3)"
        else if (!id || !squash(standardText).toLowerCase().includes(squash(id.replace(/\(.*$/, '')).toLowerCase())) unproven = `the standard has no rule "${id}"`;
    }
    const quote = squash(f.quote);
    if (quote && scope.files.has(file)) {
        const lines = readText(file).split('\n').map(squash), match = (t) => t && (t === quote || (quote.length >= 8 && (t.includes(quote) || (t.length >= 8 && quote.includes(t)))));
        if (!match(lines[line - 1])) {
            const found = lines.map((t, i) => (match(t) ? i + 1 : 0)).filter((n) => n && inScope(scope.files, file, n)).sort((a, b) => Math.abs(a - line) - Math.abs(b - line));
            if (found.length) line = found[0]; else unproven = unproven || 'the quoted line is not in the changed code';
        }
    }
    return { ...f, decisionId: id, line, ...(unproven ? { unproven } : {}) };
}
const seenFinding = new Set();
const kept = [], suppressed = [], advisory = [];
for (const raw of review.findings || []) {
    const file = resolveFile(raw.file), f = prove(raw, file);
    const key = `${rel(file)}|${f.line}|${f.decisionId}`;
    if (seenFinding.has(key)) continue; // the same finding from two requests
    seenFinding.add(key);
    const challenged = f.alternativeExists === true && isPending(f, file); // documented as "no alternative", but one fits
    const reason = !inScope(scope.files, file, f.line) ? 'not a line changed in this session'
        : switchOf(f.decisionId) === 'off' ? 'rule switched off by the Tech Lead'
            : !challenged && checkerFindings.some((s) => s.file === file && s.id === f.decisionId) ? 'the pattern checker already reports this decision in this file'
                : baseline.has(`${rel(file)}|${f.decisionId}|${lineText(file, f.line)}`) ? 'recorded in the baseline'
                    : approved.some((e) => e.id === f.decisionId && e.file === rel(file)) ? 'approved exception' : null;
    if (reason) suppressed.push({ ...f, suppressedBy: reason });
    else if (f.unproven) advisory.push({ ...f, fix: `${f.fix} [not proven: ${f.unproven}, so it does not block; check it yourself]` });
    else if (challenged) kept.push({ ...f, problem: `${f.problem} (documented in negoptim-review/undecided.md as having no approved alternative, but one fits)` });
    else if (isPending(f, file)) advisory.push({ ...f, fix: `${f.fix} [pending Tech Lead decision, see negoptim-review/undecided.md: does not block]` });
    else (switchOf(f.decisionId) === 'warn' ? advisory : kept).push(f);
}
// constructs no skill mentions, in any file type: rows in negoptim-review/undecided.md (never a reason to fail)
let newUndecided = 0;
try {
    newUndecided = addUndecided(root, (review.undecided || []).filter((u) => u && u.name && inScope(scope.files, resolveFile(u.file), u.line))
        .map((u) => ({ name: u.name, kind: 'found by the AI review', file: resolveFile(u.file), line: u.line, why: u.why ? `${u.why} (found by the AI review)` : '' })));
} catch { /* a log problem must not fail the review */ }
const verdict = kept.length ? 'fail' : 'pass';
for (const f of advisory) console.log(`WARN [${f.decisionId}] ${f.file}:${f.line} ${f.problem} -> ${f.fix}${/pending Tech Lead decision|not proven/.test(f.fix) ? '' : /^ui-/.test(f.decisionId) && !ruleSwitches[f.decisionId] ? ' (screen design: does not block)' : ' (rule set to "warn": does not block)'}`);

const log = path.join(stateDir(root), 'findings.log');
fs.appendFileSync(log, JSON.stringify({ at: new Date().toISOString(), source: 'ai-review', trigger: process.env.NEGOPTIM_TRIGGER || 'pre', sessionId: process.env.NEGOPTIM_SESSION_ID || null, scope: scope.mode, model: MODEL, seconds, costUsd: cost,
    audit: rel(auditFile), files: pending.map(rel), verdict, findings: kept, advisory, suppressed, newUndecided, checkerFindings: checkerFindings.length }) + '\n');
if (scope.mode !== 'audit') markSeen(root, pending, scope.files);
if (verdict === 'pass') {
    for (const f of targets) reviewed[rel(f)] = signature(f);
    fs.writeFileSync(stateFile, JSON.stringify(reviewed, null, 1));
    console.log(`negOptim AI review passed (${pending.length} changed files; ${suppressed.length} findings ignored as duplicates, existing or out of scope).`);
    process.exit(0);
}
console.log(`negOptim AI review found ${kept.length} violation(s) in this session's changes:`);
for (const f of kept) console.log(`ERROR [${f.decisionId}] ${f.file}:${f.line} ${f.problem} -> ${f.fix}`);
process.exit(1);
