// The pattern and syntax-tree check of the code changed since the starting commit. Used by gate.mjs (Stop and pre-deploy hooks)
// and by report.mjs (the /negoptim-standards:check command), so both run exactly the same check.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { computeScope, inScope } from './scope.mjs';
import { stateDir } from './project.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
import { addUndecided } from './review-files.mjs';
export const FINDING = /^(ERROR|WARN|INFO) \[([\w-]+)\] (.+?):(\d+) (.*)$/;

export function packageDirs(root) {
    const project = path.join(root, 'sfdx-project.json');
    return fs.existsSync(project) ? JSON.parse(fs.readFileSync(project, 'utf8')).packageDirectories.map((p) => p.path) : ['force-app'];
}

// Returns { status: 0 pass | 1 errors | 3 could not check, text, scope, undecided, findings, notes }.
// findings: [{ level, id, file, line, msg }] on changed lines (ERROR and WARN); notes: undecided constructs (INFO).
// Every run is appended to .negoptim/findings.log with the trigger (stop, pre, manual) and the session id.
// Every file under the given files or folders (audit), skipping hidden folders and node_modules.
export function expandPaths(root, paths) {
    const out = [];
    const walk = (p) => {
        if (!fs.existsSync(p)) return;
        if (fs.statSync(p).isDirectory()) { for (const f of fs.readdirSync(p)) if (!f.startsWith('.') && f !== 'node_modules') walk(path.join(p, f)); }
        else out.push(p);
    };
    for (const t of paths) walk(path.resolve(root, t));
    return out;
}

// paths (audit only): check these files or folders whole, instead of the lines changed since the starting commit.
export function runChecker(root, { trigger = 'gate', sessionId = null, paths = null } = {}) {
    const scope = paths ? { mode: 'audit', files: new Map(expandPaths(root, paths).map((f) => [f, 'all'])), note: '' } : computeScope(root, packageDirs(root));
    if (scope.mode === 'none') return { status: 3, text: scope.note, scope, findings: [], notes: [], undecided: 0 };
    const targets = [...scope.files.keys()];
    const log = (errors, kept) => fs.appendFileSync(path.join(stateDir(root), 'findings.log'),
        JSON.stringify({ at: new Date().toISOString(), source: 'checker', trigger, sessionId, scope: scope.mode, errors, findings: kept }) + '\n');
    if (!targets.length) { log(0, []); return { status: 0, text: '', scope, findings: [], notes: [], undecided: 0 }; }
    const r = spawnSync(process.execPath, [path.join(here, 'check-standards.mjs'), '--root', root, ...(paths ? paths.map((t) => path.resolve(root, t)) : targets)], { encoding: 'utf8', maxBuffer: 200e6 });
    if (!(r.stdout || '').includes('files checked')) return { status: 3, text: (r.stderr || r.stdout || 'checker failed').slice(-1500), scope, findings: [], notes: [], undecided: 0 };
    const kept = [], notes = [], findings = [];
    let errors = 0;
    for (const line of r.stdout.split('\n')) {
        const m = FINDING.exec(line.trim());
        if (!m || !inScope(scope.files, m[3], Number(m[4]))) continue;
        const file = path.relative(root, path.resolve(root, m[3])).replace(/\\/g, '/');
        if (m[1] === 'INFO') {
            const d = /^(.+?) \((.+?)\): /.exec(m[5]);
            if (d) notes.push({ name: d[1], kind: d[2], file, line: Number(m[4]) });
            continue;
        }
        if (m[2] === 'ui-kit' && scope.mode === 'audit') continue; // existing screens keep their look
        if (m[1] === 'ERROR') errors++;
        kept.push(line.trim());
        findings.push({ level: m[1], id: m[2], file, line: Number(m[4]), msg: m[5] });
    }
    // constructs no decision covers: a row in negoptim-review/undecided.md, never a reason to block
    let newUndecided = 0;
    try { newUndecided = addUndecided(root, notes); } catch { /* a log problem must not block work */ }
    log(errors, kept);
    return { status: errors ? 1 : 0, text: kept.join('\n'), scope, findings, notes, undecided: new Set(notes.map((n) => n.name)).size,
        pending: findings.filter((f) => f.msg.includes('pending Tech Lead decision')).length, newUndecided };
}
