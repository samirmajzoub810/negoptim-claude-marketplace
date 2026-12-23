#!/usr/bin/env node
// Run by a person (not the agent) once per shared repository: node <plugin>/scripts/init-project.mjs [repo root] [--marketplace owner/repo]
// The gate already works without this. It adds what the team shares through git: the Tech Lead's settings, the baseline,
// the CI workflow, and the Claude Code project settings that offer the plugin to every teammate who opens the repository.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const DEFAULT_MARKETPLACE = 'samirmajzoub810/negoptim-claude-marketplace';
const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const mIndex = argv.indexOf('--marketplace');
const marketplace = mIndex >= 0 ? argv.splice(mIndex, 2)[1] : DEFAULT_MARKETPLACE;
const root = path.resolve(argv[0] || '.');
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
write('.negoptim-standards.json', JSON.stringify({ standard: 'negOptim decision snapshot 2026-12-17', owner: 'Senior Tech Lead', aiReview: 'required', rules: {} }, null, 2) + '\n');
write('.negoptim-exceptions.json', '[]\n');
for (const f of ['check-standards.mjs', 'ui-checks.mjs', 'apex-ast.mjs', 'undecided.mjs', 'apex-parser.bundle.mjs', 'apex-parser.LICENSE.txt']) write(`standards/${f}`, fs.readFileSync(path.join(here, f), 'utf8'));
write('.github/workflows/negoptim-standards.yml', fs.readFileSync(path.join(here, '..', 'templates', 'negoptim-standards.yml'), 'utf8').replaceAll('__DIRS__', dirs.join(' ')));

// What the project already uses counts as known, so only genuinely new constructs are ever logged as undecided.
const { learn, KNOWN_FILE } = await import(new URL('./undecided.mjs', import.meta.url));
write(KNOWN_FILE, JSON.stringify({ note: 'Constructs the standard or this project already uses. The Tech Lead adds a name here to approve it.', known: learn(root, dirs) }, null, 1) + '\n');

// Team settings for Claude Code (merged into an existing file, nothing removed): every teammate who trusts the folder is
// offered the negoptim marketplace and plugin, and Claude may read the plugin's skill templates without asking each time.
const settingsPath = path.join(root, '.claude', 'settings.json');
let settings = {};
if (fs.existsSync(settingsPath)) {
    try { settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8')); } catch { console.error('.claude/settings.json is not valid JSON: fix it and run this again.'); process.exit(1); }
}
settings.extraKnownMarketplaces = { ...(settings.extraKnownMarketplaces || {}), negoptim: { source: { source: 'github', repo: marketplace } } };
settings.enabledPlugins = { ...(settings.enabledPlugins || {}), 'negoptim-standards@negoptim': true };
settings.permissions = settings.permissions || {};
const allow = new Set(settings.permissions.allow || []);
for (const rule of ['Read(~/.claude/plugins/**)', 'Bash(node standards/check-standards.mjs:*)']) allow.add(rule);
settings.permissions.allow = [...allow];
fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + '\n');
console.log('updated .claude/settings.json (negoptim marketplace and plugin, read access to the plugin\'s templates)');

// The gate's local state ignores itself (.negoptim/.gitignore); this line also covers older plugin versions.
const gitignore = path.join(root, '.gitignore');
const ignored = fs.existsSync(gitignore) ? fs.readFileSync(gitignore, 'utf8') : '';
if (!/^\.negoptim\/?$/m.test(ignored)) { fs.appendFileSync(gitignore, `${ignored && !ignored.endsWith('\n') ? '\n' : ''}.negoptim/\n`); console.log('added .negoptim/ to .gitignore'); }

const r = spawnSync(process.execPath, [path.join(here, 'check-standards.mjs'), '--root', root, '--update-baseline', ...dirs.map((d) => path.join(root, d))], { encoding: 'utf8' });
console.log(r.stdout.trim());
console.log('\nNext: commit these files. Ask the Tech Lead to own .negoptim-*.json, standards/, .claude/settings.json and the workflow');
console.log('in CODEOWNERS, and make the "negOptim standards" check required in branch protection.');
