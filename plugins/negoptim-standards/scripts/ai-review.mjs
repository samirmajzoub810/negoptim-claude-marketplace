#!/usr/bin/env node
// negOptim AI review: a separate, read-only Claude session reviews the code changed in this session against the
// whole negOptim standard, including ways of writing a rule that the pattern checker misses.
// Scope: only the lines added or modified in this session (see scope.mjs). Existing code is never reported.
// Problems the checker already reports, baseline entries and approved exceptions are not reported again.
// Used by gate.mjs before deployments when .negoptim-standards.json has "aiReview": "required" (default).
// Exit 0 = pass, 1 = violations, 3 = review could not run.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { computeScope, inScope, changedRanges } from './scope.mjs';
import { stateDir } from './project.mjs';
import { REVIEW_DIR, pendingCases, isPendingFor, addUndecided, undecidedNames } from './review-files.mjs';
import { expandPaths } from './checks.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const skillsDir = path.resolve(here, '..', 'skills');
const root = path.resolve(process.argv[2] || '.');
const stateFile = path.join(root, '.negoptim', 'reviewed.json');
const rel = (p) => path.relative(root, p).replace(/\\/g, '/');
const readJson = (name, fallback) => (fs.existsSync(path.join(root, name)) ? JSON.parse(fs.readFileSync(path.join(root, name), 'utf8')) : fallback);
// the Tech Lead's per-rule switches (see check-standards.mjs): "off" decisions are not reported, "warn" ones never block
const ruleSwitches = readJson('.negoptim-standards.json', {}).rules || {};
const offRules = Object.keys(ruleSwitches).filter((id) => ruleSwitches[id] === 'off');

const project = path.join(root, 'sfdx-project.json');
const dirs = fs.existsSync(project) ? JSON.parse(fs.readFileSync(project, 'utf8')).packageDirectories.map((p) => p.path) : ['force-app'];
// NEGOPTIM_AUDIT_PATHS (set by /negoptim-standards:audit only): whole files under these paths, existing code included
const auditPaths = (() => { try { return JSON.parse(process.env.NEGOPTIM_AUDIT_PATHS || 'null'); } catch { return null; } })();
const scope = Array.isArray(auditPaths) ? { mode: 'audit', files: new Map(expandPaths(root, auditPaths).map((f) => [f, 'all'])), note: '' } : computeScope(root, dirs);
if (scope.mode === 'none') { console.log(`negOptim AI review could not run: ${scope.note}`); process.exit(3); }
const targets = [...scope.files.keys()].filter((f) => fs.existsSync(f));
if (!targets.length) { console.log('negOptim AI review: no code was changed in this session.'); process.exit(0); }

// skip files already approved for these exact changed lines
const reviewed = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : {};
const signature = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).update(changedRanges(scope.files.get(f))).digest('hex');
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
        findings: { type: 'array', items: { type: 'object', required: ['file', 'line', 'decisionId', 'problem', 'fix'],
            properties: { file: { type: 'string' }, line: { type: 'integer' }, decisionId: { type: 'string' }, problem: { type: 'string' }, fix: { type: 'string' },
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
    'You may read the rest of each file for context, but report a finding only for a changed line (give that line number).',
    '',
    `The standard is in the SKILL.md files under ${skillsDir} (one folder per area). Read the skills that match each file's type before judging it.`,
    'Check every decision in those skills, including the ones a pattern checker also covers: look for different ways of writing the same problem, for example a query inside a helper method that a loop calls.',
    'Report a finding only for a clear violation of an approved decision or MUST rule that a reviewer could defend from the skill text, for example:',
    'a non-approved option, a parallel helper instead of NegoptimHelper/c/appHelper, a summed value computed in Apex instead of an aggregate query, a query+insert/update instead of upsert by external id,',
    'a library imported as an ES module instead of loadScript, a misleading name, a missing ApexDoc on a changed public method, or an approved option used in a case its "use when" text excludes.',
    'Do NOT report style preferences, choices between options that are all approved, or anything the skills do not decide.',
    'Existing violations listed in .negoptim-baseline.json and approved exceptions in .negoptim-exceptions.json are accepted: do not report them. Read those files if you need them.',
    known.length
        ? 'The pattern checker already reported these problems on the changed lines. Do not repeat them:\n' + known.join('\n')
        : 'The pattern checker reported no problems on the changed lines.',
    ...(offRules.length ? [`The Tech Lead switched these decisions off for this project: do not report them: ${offRules.join(', ')}.`] : []),
    ...(requested.length ? [`The developer's AI documented these deviations in ${requestsFile}, saying no approved alternative fits: ${requested.map((r) => `${r.id} in ${r.file}`).join('; ')}. `
        + 'Read that file. For each one on a changed line, check the skills: if an approved alternative does fit this code, report it as a finding with alternativeExists = true and name that alternative in fix. '
        + 'If none fits, report nothing for it. For every other finding, set alternativeExists = true when the skills name an approved replacement that fits.'] : []),
    'Separately, list in "undecided" (not in findings) any platform feature, annotation, base component, module, metadata element or pattern on a changed line that no skill mentions at all, '
        + 'in any file type, so the Tech Lead can decide it. Ordinary language (variables, loops, strings, standard types) is not undecided. These never fail the review.'
        + (undecidedNames(root).length ? ` Already listed (reuse the exact name when it is the same construct, do not invent a new name for it): ${undecidedNames(root).slice(0, 80).join('; ')}.` : ''),
    'ApexDoc (apx-doc) applies to the class header and to public/global methods of top-level classes; methods of inner wrapper classes do not need it.',
    'verdict = "fail" if there is at least one finding, otherwise "pass". Use the decision id in brackets from the skill (e.g. apx-helper).'
].join('\n');

// The prompt goes in on stdin and the arguments are passed without a shell, so quotes, <, >, & and line breaks in the
// prompt reach the reviewer unchanged. A shell is used only when claude is a .cmd shim (npm install on Windows).
const MODEL = 'sonnet';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'negoptim-review-'));
const args = ['-p', '--model', MODEL, '--permission-mode', 'dontAsk', '--allowedTools', 'Read', 'Glob', 'Grep', '--add-dir', root, skillsDir,
    '--no-session-persistence', '--output-format', 'json', '--json-schema', JSON.stringify(schema), '--max-budget-usd', '3'];
const opts = { cwd: tmp, input: prompt, encoding: 'utf8', timeout: 480000, maxBuffer: 50e6, env: { ...process.env, NEGOPTIM_REVIEWER: '1' } };
// NEGOPTIM_CLAUDE_BIN: another claude executable (not on PATH), or a .mjs/.js stand-in used by the tests.
const bin = process.env.NEGOPTIM_CLAUDE_BIN || 'claude';
const started = Date.now();
let r = /\.(mjs|js)$/.test(bin) ? spawnSync(process.execPath, [bin, ...args], opts) : spawnSync(bin, args, opts);
if (r.error?.code === 'ENOENT' && process.platform === 'win32') {
    const quote = (a) => `"${String(a).replace(/"/g, '""')}"`;
    r = spawnSync(`${quote(bin)} ${args.map(quote).join(' ')}`, { ...opts, shell: true });
}
const seconds = Math.round((Date.now() - started) / 1000);

// Audit record of every review (prompt, raw answer, cost, time) in .negoptim/reviews/, so a reviewer's decision can be checked later.
const reviewsDir = path.join(stateDir(root), 'reviews');
fs.mkdirSync(reviewsDir, { recursive: true });
const auditFile = path.join(reviewsDir, `${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
const audit = { at: new Date().toISOString(), model: MODEL, seconds, files: pending.map((f) => ({ file: rel(f), changedLines: changedRanges(scope.files.get(f)) })),
    checkerFindings: checkerFindings.length, prompt, exitCode: r.status, stdout: (r.stdout || '').slice(0, 200000), stderr: (r.stderr || '').slice(0, 20000) };
fs.writeFileSync(auditFile, JSON.stringify(audit, null, 1));

let review, cost;
try {
    const out = JSON.parse(r.stdout.slice(r.stdout.indexOf('{')));
    cost = out.total_cost_usd;
    review = out.structured_output || JSON.parse(out.result);
    if (!review || !Array.isArray(review.findings)) throw new Error('no findings list');
} catch {
    console.log(`negOptim AI review could not run: ${(r.stderr || r.stdout || r.error?.message || 'no output').slice(0, 500)}`);
    process.exit(3);
}

// filter in code, not by trusting the prompt
const baseline = new Set(readJson('.negoptim-baseline.json', []));
const approved = readJson('.negoptim-exceptions.json', []).filter((e) => e.approvedBy && e.reason);
const lineText = (file, n) => { try { return fs.readFileSync(file, 'utf8').split('\n')[n - 1]?.trim() || ''; } catch { return ''; } };
const isPending = (f, file) => isPendingFor(requested, f.decisionId, rel(file));
const kept = [], suppressed = [], advisory = [];
for (const f of review.findings || []) {
    const file = path.resolve(root, f.file);
    const challenged = f.alternativeExists === true && isPending(f, file); // documented as "no alternative", but one fits
    const reason = !inScope(scope.files, file, f.line) ? 'not a line changed in this session'
        : ruleSwitches[f.decisionId] === 'off' ? 'rule switched off by the Tech Lead'
            : !challenged && checkerFindings.some((s) => s.file === file && s.id === f.decisionId) ? 'the pattern checker already reports this decision in this file'
                : baseline.has(`${rel(file)}|${f.decisionId}|${lineText(file, f.line)}`) ? 'recorded in the baseline'
                    : approved.some((e) => e.id === f.decisionId && e.file === rel(file)) ? 'approved exception' : null;
    if (reason) suppressed.push({ ...f, suppressedBy: reason });
    else if (challenged) kept.push({ ...f, problem: `${f.problem} (documented in negoptim-review/undecided.md as having no approved alternative, but one fits)` });
    else if (isPending(f, file)) advisory.push({ ...f, fix: `${f.fix} [pending Tech Lead decision, see negoptim-review/undecided.md: does not block]` });
    else (ruleSwitches[f.decisionId] === 'warn' ? advisory : kept).push(f);
}
// constructs no skill mentions, in any file type: rows in negoptim-review/undecided.md (never a reason to fail)
let newUndecided = 0;
try {
    newUndecided = addUndecided(root, (review.undecided || []).filter((u) => u && u.name && inScope(scope.files, path.resolve(root, u.file), u.line))
        .map((u) => ({ name: u.name, kind: 'found by the AI review', file: path.resolve(root, u.file), line: u.line, why: u.why ? `${u.why} (found by the AI review)` : '' })));
} catch { /* a log problem must not fail the review */ }
const verdict = kept.length ? 'fail' : 'pass';
for (const f of advisory) console.log(`WARN [${f.decisionId}] ${f.file}:${f.line} ${f.problem} -> ${f.fix}${/pending Tech Lead decision/.test(f.fix) ? '' : ' (rule set to "warn": does not block)'}`);

const log = path.join(stateDir(root), 'findings.log');
fs.appendFileSync(log, JSON.stringify({ at: new Date().toISOString(), source: 'ai-review', trigger: process.env.NEGOPTIM_TRIGGER || 'pre', sessionId: process.env.NEGOPTIM_SESSION_ID || null, scope: scope.mode, model: MODEL, seconds, costUsd: cost,
    audit: rel(auditFile), files: pending.map(rel), verdict, findings: kept, advisory, suppressed, newUndecided, checkerFindings: checkerFindings.length }) + '\n');
if (verdict === 'pass') {
    for (const f of targets) reviewed[rel(f)] = signature(f);
    fs.writeFileSync(stateFile, JSON.stringify(reviewed, null, 1));
    console.log(`negOptim AI review passed (${pending.length} changed files; ${suppressed.length} findings ignored as duplicates, existing or out of scope).`);
    process.exit(0);
}
console.log(`negOptim AI review found ${kept.length} violation(s) in this session's changes:`);
for (const f of kept) console.log(`ERROR [${f.decisionId}] ${f.file}:${f.line} ${f.problem} -> ${f.fix}`);
process.exit(1);
