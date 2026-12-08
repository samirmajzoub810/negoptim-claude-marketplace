// Which code did this session change? Only those lines are validated.
//
// The SessionStart hook records a baseline with `git stash create`, which snapshots the working tree (committed
// and uncommitted work) without changing it. Everything that was already there is then excluded, so existing code
// is never reported. At check time, the lines added or modified since the baseline are the scope. Files that are
// new (untracked since the session started) are in scope as a whole.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
const sessionFile = (root) => path.join(root, '.negoptim', 'session.json');
const git = (root, args) => spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 200e6 });
const inRepo = (root) => git(root, ['rev-parse', '--is-inside-work-tree']).stdout.trim() === 'true';
const headOrEmpty = (root) => git(root, ['rev-parse', '--verify', '-q', 'HEAD']).stdout.trim() || EMPTY_TREE;

export function readSession(root) {
    return fs.existsSync(sessionFile(root)) ? JSON.parse(fs.readFileSync(sessionFile(root), 'utf8')) : null;
}

// Snapshot of the whole working tree (committed, staged, unstaged and untracked-but-not-ignored files), written as a
// tree object through a temporary index file, so the developer's real index and files are not changed.
// Works in repositories with or without commits.
function snapshotTree(root) {
    const indexFile = path.join(root, '.negoptim', 'snapshot.index');
    fs.mkdirSync(path.dirname(indexFile), { recursive: true });
    const env = { ...process.env, GIT_INDEX_FILE: indexFile };
    spawnSync('git', ['add', '-A'], { cwd: root, env, encoding: 'utf8', maxBuffer: 200e6 });
    const tree = spawnSync('git', ['write-tree'], { cwd: root, env, encoding: 'utf8' }).stdout.trim();
    fs.rmSync(indexFile, { force: true });
    return tree || EMPTY_TREE;
}

// Called by the SessionStart hook: records what was already there when the session started.
export function startSession(root) {
    const info = { startedAt: new Date().toISOString(), git: inRepo(root) };
    if (info.git) {
        info.baseline = snapshotTree(root);
        info.untracked = git(root, ['ls-files', '--others', '--exclude-standard']).stdout.split('\n').filter(Boolean);
    }
    fs.mkdirSync(path.dirname(sessionFile(root)), { recursive: true });
    fs.writeFileSync(sessionFile(root), JSON.stringify(info, null, 1));
    return info;
}

const walk = (dir, visit) => {
    if (!fs.existsSync(dir)) return;
    for (const f of fs.readdirSync(dir)) {
        const p = path.join(dir, f);
        if (fs.statSync(p).isDirectory()) { if (!f.startsWith('.') && f !== 'staticresources') walk(p, visit); } else visit(p);
    }
};

// Returns { mode, files: Map(absolute path -> Set of changed line numbers | 'all'), note }
export function computeScope(root, dirs) {
    const session = readSession(root);
    const files = new Map();
    const add = (file, lines) => {
        const cur = files.get(file);
        if (lines === 'all' || cur === 'all') files.set(file, 'all');
        else files.set(file, new Set([...(cur || []), ...lines]));
    };
    const absDirs = dirs.map((d) => path.resolve(root, d));
    const underDirs = (file) => absDirs.some((d) => { const r = path.relative(d, file); return !r.startsWith('..') && !path.isAbsolute(r); });

    if (!inRepo(root)) {
        if (!session) return { mode: 'none', files, note: 'Not a git repository and no session start was recorded, so the changes cannot be identified.' };
        const started = Date.parse(session.startedAt);
        for (const d of absDirs) walk(d, (f) => { if (fs.statSync(f).mtimeMs >= started) add(f, 'all'); });
        return { mode: 'modified-files', files, note: 'Not a git repository: whole files modified in this session are checked.' };
    }

    // tracked changes: lines added or modified since the baseline (or since HEAD when no session was recorded)
    const base = session?.baseline || headOrEmpty(root);
    const diff = git(root, ['diff', '-U0', '--no-color', '--no-ext-diff', '--relative', base]).stdout;
    let current = null;
    for (const line of diff.split('\n')) {
        if (line.startsWith('+++ ')) current = line === '+++ /dev/null' ? null : path.resolve(root, line.slice(6));
        const m = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
        if (m && current) {
            const start = Number(m[1]);
            const count = m[2] === undefined ? 1 : Number(m[2]);
            if (count > 0) add(current, Array.from({ length: count }, (_, i) => start + i));
        }
    }
    // new files: untracked now, and not untracked when the session started
    const before = new Set(session?.untracked || []);
    for (const p of git(root, ['ls-files', '--others', '--exclude-standard']).stdout.split('\n').filter(Boolean)) {
        if (!before.has(p)) add(path.resolve(root, p), 'all');
    }
    for (const f of [...files.keys()]) if (!underDirs(f) || !fs.existsSync(f)) files.delete(f);
    return {
        mode: session ? 'session' : 'uncommitted',
        files,
        note: session ? '' : 'No session start was recorded: checking uncommitted changes against HEAD.'
    };
}

// A finding is in scope when its line was added or modified in this session (file-level findings need the line too).
export function inScope(files, file, line) {
    const v = files.get(path.resolve(file));
    if (!v) return false;
    if (v === 'all') return true;
    return Boolean(line) && v.has(line);
}

// "12-15, 40" for the reviewer and for messages
export function changedRanges(lines) {
    if (lines === 'all') return 'whole file (new or modified in this session)';
    const nums = [...lines].sort((a, b) => a - b);
    const out = [];
    let start = nums[0], prev = nums[0];
    for (const n of nums.slice(1)) {
        if (n === prev + 1) prev = n;
        else { out.push(start === prev ? `${start}` : `${start}-${prev}`); start = prev = n; }
    }
    if (nums.length) out.push(start === prev ? `${start}` : `${start}-${prev}`);
    return out.join(', ');
}
