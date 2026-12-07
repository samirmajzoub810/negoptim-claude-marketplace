#!/usr/bin/env node
// negOptim AI review: a separate, read-only Claude session reviews the files changed since the last
// approved review against the negOptim skills and returns structured findings.
// Used by gate.mjs before deployments when .negoptim-standards.json has "aiReview": "required" (default).
// Exit 0 = pass, 1 = violations, 3 = review could not run.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const skillsDir = path.resolve(here, '..', 'skills');
const root = path.resolve(process.argv[2] || '.');
const stateFile = path.join(root, '.negoptim', 'reviewed.json');
const EXT = /\.(cls|trigger|js|html|page|component|cmp)$|\.(flow|field|object|labels|permissionset)-meta\.xml$/;

const project = path.join(root, 'sfdx-project.json');
const dirs = fs.existsSync(project) ? JSON.parse(fs.readFileSync(project, 'utf8')).packageDirectories.map((p) => p.path) : ['force-app'];
const files = [];
const walk = (d) => {
    if (!fs.existsSync(d)) return;
    for (const f of fs.readdirSync(d)) {
        const p = path.join(d, f);
        if (fs.statSync(p).isDirectory()) { if (f !== 'staticresources' && !f.startsWith('.')) walk(p); } else if (EXT.test(f)) files.push(p);
    }
};
dirs.forEach((d) => walk(path.join(root, d)));
const hash = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const reviewed = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : {};
const rel = (p) => path.relative(root, p).replace(/\\/g, '/');
const changed = files.filter((p) => reviewed[rel(p)] !== hash(p));
if (!changed.length) { console.log('negOptim AI review: no changed files since the last approved review.'); process.exit(0); }

const schema = {
    type: 'object', required: ['verdict', 'findings'],
    properties: {
        verdict: { type: 'string', enum: ['pass', 'fail'] },
        findings: { type: 'array', items: { type: 'object', required: ['file', 'decisionId', 'problem', 'fix'],
            properties: { file: { type: 'string' }, line: { type: 'integer' }, decisionId: { type: 'string' }, problem: { type: 'string' }, fix: { type: 'string' } } } }
    }
};
// decisions the script checker already enforces (with baseline and exceptions): the reviewer must not repeat them
const scripted = [...new Set([...fs.readFileSync(path.join(here, 'check-standards.mjs'), 'utf8').matchAll(/'((?:apx|trg|as|sq|dml|int|lwj|lwh|lwc|vfa|flw|fld|obj|cfg)-[a-z-]+)'/g)].map((m) => m[1]))]
    .filter((id) => id !== 'apx-doc');
const prompt = [
    'You are the negOptim code reviewer. Review ONLY these changed files against the negOptim coding standard:',
    ...changed.map((p) => `- ${p}`),
    '',
    `The standard is in the SKILL.md files under ${skillsDir} (one folder per area). Read the skills that match each file's type before judging it.`,
    'Report a finding only for a clear violation of an approved decision or MUST rule that a reviewer could defend from the skill text, for example:',
    'a non-approved option, a parallel helper instead of NegoptimHelper/c/appHelper, a summed value computed in Apex instead of an aggregate query, a query+insert/update instead of upsert by external id, ',
    'a library imported as an ES module instead of loadScript, a misleading name, a missing ApexDoc on a public method, or an approved option used in a case its "use when" text excludes.',
    'Do NOT report style preferences, choices between options that are all approved, or anything the skills do not decide. Do not report issues in unchanged files.',
    `Do NOT report these decision ids: a script checker already enforces them, including the approved baseline and exceptions: ${scripted.join(', ')}.`,
    'ApexDoc (apx-doc) applies to the class header and to public/global methods of top-level classes; methods of inner wrapper classes do not need it.',
    'verdict = "fail" if there is at least one finding, otherwise "pass". Use the decision id in brackets from the skill (e.g. apx-helper).'
].join('\n');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'negoptim-review-'));
const r = spawnSync('claude', ['-p', JSON.stringify(prompt), '--model', 'sonnet', '--permission-mode', 'dontAsk',
    '--allowedTools', 'Read', 'Glob', 'Grep', '--add-dir', JSON.stringify(root), JSON.stringify(skillsDir),
    '--no-session-persistence', '--output-format', 'json', '--json-schema', JSON.stringify(JSON.stringify(schema)), '--max-budget-usd', '3'],
    { cwd: tmp, encoding: 'utf8', shell: true, timeout: 480000, maxBuffer: 50e6, env: { ...process.env, NEGOPTIM_REVIEWER: '1' } });

let review;
try {
    const out = JSON.parse(r.stdout.slice(r.stdout.indexOf('{')));
    review = out.structured_output || JSON.parse(out.result);
} catch {
    console.log(`negOptim AI review could not run: ${(r.stderr || r.stdout || r.error?.message || 'no output').slice(0, 500)}`);
    process.exit(3);
}
const log = path.join(root, '.negoptim', 'findings.log');
fs.mkdirSync(path.dirname(log), { recursive: true });
fs.appendFileSync(log, JSON.stringify({ at: new Date().toISOString(), source: 'ai-review', files: changed.map(rel), ...review }) + '\n');
if (review.verdict === 'pass' && !review.findings.length) {
    for (const p of files) reviewed[rel(p)] = hash(p);
    fs.writeFileSync(stateFile, JSON.stringify(reviewed, null, 1));
    console.log(`negOptim AI review passed (${changed.length} changed files).`);
    process.exit(0);
}
console.log(`negOptim AI review found ${review.findings.length} violation(s):`);
for (const f of review.findings) console.log(`ERROR [${f.decisionId}] ${f.file}${f.line ? ':' + f.line : ''} ${f.problem} -> ${f.fix}`);
process.exit(1);
