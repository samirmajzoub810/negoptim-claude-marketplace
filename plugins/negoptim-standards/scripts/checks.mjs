// The pattern and syntax-tree check of the code changed since the snapshot. Used by gate.mjs (Stop and pre-deploy hooks)
// and by report.mjs (the /negoptim-standards:check command), so both run exactly the same check.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { computeScope, inScope } from './scope.mjs';
import { stateDir } from './project.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const undecidedMod = await import(new URL('./undecided.mjs', import.meta.url)).catch(() => null);
export const FINDING = /^(ERROR|WARN|INFO) \[([\w-]+)\] (.+?):(\d+) (.*)$/;

export function packageDirs(root) {
    const project = path.join(root, 'sfdx-project.json');
    return fs.existsSync(project) ? JSON.parse(fs.readFileSync(project, 'utf8')).packageDirectories.map((p) => p.path) : ['force-app'];
}

// Returns { status: 0 pass | 1 errors | 3 could not check, text, scope, undecided, findings, notes }.
// findings: [{ level, id, file, line, msg }] on changed lines (ERROR and WARN); notes: undecided constructs (INFO).
// Every run is appended to .negoptim/findings.log with the trigger (stop, pre, manual) and the session id.
export function runChecker(root, { trigger = 'gate', sessionId = null } = {}) {
    const scope = computeScope(root, packageDirs(root));
    if (scope.mode === 'none') return { status: 3, text: scope.note, scope, findings: [], notes: [], undecided: 0 };
    const targets = [...scope.files.keys()];
    const log = (errors, kept) => fs.appendFileSync(path.join(stateDir(root), 'findings.log'),
        JSON.stringify({ at: new Date().toISOString(), source: 'checker', trigger, sessionId, scope: scope.mode, errors, findings: kept }) + '\n');
    if (!targets.length) { log(0, []); return { status: 0, text: '', scope, findings: [], notes: [], undecided: 0 }; }
    const r = spawnSync(process.execPath, [path.join(here, 'check-standards.mjs'), '--root', root, ...targets], { encoding: 'utf8', maxBuffer: 20e6 });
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
        if (m[1] === 'ERROR') errors++;
        kept.push(line.trim());
        findings.push({ level: m[1], id: m[2], file, line: Number(m[4]), msg: m[5] });
    }
    // constructs no decision covers: written to negoptim-undecided-syntax.md, never a reason to block
    try { if (undecidedMod) undecidedMod.logUndecided(root, notes); } catch { /* a log problem must not block work */ }
    log(errors, kept);
    return { status: errors ? 1 : 0, text: kept.join('\n'), scope, findings, notes, undecided: new Set(notes.map((n) => n.name)).size,
        pending: findings.filter((f) => f.msg.includes('pending Tech Lead decision')).length };
}
