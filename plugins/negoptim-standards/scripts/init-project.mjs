#!/usr/bin/env node
// Run by a person (not the agent) once per repository: node <plugin>/scripts/init-project.mjs [repo root]
// Turns the negOptim gate on, records today's violations as the baseline, adds the CI workflow.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(process.argv[2] || '.');
const project = path.join(root, 'sfdx-project.json');
if (!fs.existsSync(project)) { console.error('No sfdx-project.json here. Run this in the repository root.'); process.exit(1); }
const isGit = spawnSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd: root, encoding: 'utf8' }).stdout.trim() === 'true';
if (!isGit) { console.error('This must be a git repository: the gate checks only the changes made in each Claude Code session, and git identifies them.'); process.exit(1); }
const dirs = JSON.parse(fs.readFileSync(project, 'utf8')).packageDirectories.map((p) => p.path);
const write = (rel, text) => {
    const p = path.join(root, rel);
    if (fs.existsSync(p)) { console.log(`kept existing ${rel}`); return; }
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, text);
    console.log(`created ${rel}`);
};
write('.negoptim-standards.json', JSON.stringify({ standard: 'negOptim decision snapshot 2026-12-07', owner: 'Senior Tech Lead', aiReview: 'required', rules: {} }, null, 2) + '\n');
write('.negoptim-exceptions.json', '[]\n');
write('standards/check-standards.mjs', fs.readFileSync(path.join(here, 'check-standards.mjs'), 'utf8'));
write('.github/workflows/negoptim-standards.yml', fs.readFileSync(path.join(here, '..', 'templates', 'negoptim-standards.yml'), 'utf8').replaceAll('__DIRS__', dirs.join(' ')));
const r = spawnSync(process.execPath, [path.join(here, 'check-standards.mjs'), '--root', root, '--update-baseline', ...dirs.map((d) => path.join(root, d))], { encoding: 'utf8' });
console.log(r.stdout.trim());
console.log('\nNext: commit these files. Ask the Tech Lead to own .negoptim-*.json and standards/ in CODEOWNERS,');
console.log('and make the "negOptim standards" check required in branch protection. Add .negoptim/ to .gitignore.');
