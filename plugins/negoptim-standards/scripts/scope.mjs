// Which code did this session change? Only those lines are validated.
//
// The SessionStart hook (on startup and /clear only, not on compaction or resume) records a baseline: a snapshot of
// the whole working tree (committed, staged, unstaged and untracked-but-not-ignored files), written as a git tree
// object through a temporary index outside the repository. The developer's files, real index, branches and stash are
// not changed. Everything that was already there is then excluded, so existing code is never reported. At check time,
// only lines added or modified since the baseline are in scope. Files created in the session are in scope as a whole.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { stateDir } from './project.mjs';

const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
const HUNK = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/;
const sessionFile = (root) => path.join(root, '.negoptim', 'session.json');
const git = (root, args, extra = {}) => spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 200e6, ...extra });
const inRepo = (root) => git(root, ['rev-parse', '--is-inside-work-tree']).stdout.trim() === 'true';
const headOrEmpty = (root) => git(root, ['rev-parse', '--verify', '-q', 'HEAD']).stdout.trim() || EMPTY_TREE;
const hunkLines = (diff) => {
    const lines = [];
    for (const l of diff.split('\n')) {
        const m = HUNK.exec(l);
        if (m) { const start = Number(m[1]), count = m[2] === undefined ? 1 : Number(m[2]); for (let i = 0; i < count; i++) lines.push(start + i); }
    }
    return lines;
};

export function readSession(root) {
    return fs.existsSync(sessionFile(root)) ? JSON.parse(fs.readFileSync(sessionFile(root), 'utf8')) : null;
}
const readSessionSafe = (root) => { try { return readSession(root); } catch { return null; } };

// Tree object of the whole working tree. The temporary index starts as a copy of the real one, so git only re-hashes
// files whose stat data changed (fast on large repositories). Returns '' when git fails.
function snapshotTree(root) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'negoptim-snap-'));
    try {
        const indexFile = path.join(tmp, 'index');
        const realIndex = git(root, ['rev-parse', '--git-path', 'index']).stdout.trim();
        if (realIndex && fs.existsSync(path.resolve(root, realIndex))) fs.copyFileSync(path.resolve(root, realIndex), indexFile);
        const env = { ...process.env, GIT_INDEX_FILE: indexFile };
        if (git(root, ['add', '-A'], { env }).status !== 0) return '';
        const tree = git(root, ['write-tree'], { env });
        return tree.status === 0 ? tree.stdout.trim() : '';
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
}

// True when every HEAD move since `from` was an ordinary commit made here (reflog). A pull, merge, checkout, reset or
// rebase brings in code that is not the developer's pending work, so it returns false.
// A snapshot taken before the repository's first commit has no HEAD (EMPTY_TREE): then the whole reflog, down to the
// initial commit, must be ordinary commits.
function onlyCommittedSince(root, from) {
    const entries = git(root, ['log', '-g', '--format=%H%x09%gs', 'HEAD', '--']).stdout.split('\n').filter(Boolean);
    for (const entry of entries) {
        const [hash, subject = ''] = entry.split('\t');
        if (hash === from) return true;
        if (!/^commit( \((amend|initial)\))?:/.test(subject)) return false;
    }
    return from === EMPTY_TREE && entries.length > 0;
}

// Called by the SessionStart hook: records what was already there when the session started.
// An earlier baseline is kept while nothing but local commits happened since, so uncommitted AND committed work from an
// earlier session is still checked: neither reopening Claude Code nor committing exempts it.
// force (after a successful deployment) always records a new baseline.
// sessionId and reason are recorded in "events" (the last 20), so /negoptim-standards:snapshot can tell whether the current
// session took a new snapshot ("new"), kept an earlier one ("kept") or was reset by a deployment ("deploy").
export function startSession(root, { force = false, sessionId = null, reason = null } = {}) {
    const isGit = inRepo(root);
    const head = isGit ? headOrEmpty(root) : null;
    const prev = readSessionSafe(root);
    const event = (action) => ({ at: new Date().toISOString(), sessionId, action });
    const events = (prev && Array.isArray(prev.events) ? prev.events : []).slice(-19);
    if (!force && prev && prev.git === isGit && (!isGit || (prev.head && prev.baseline && (prev.head === head || onlyCommittedSince(root, prev.head))))) {
        const kept = { ...prev, events: [...events, event('kept')] };
        stateDir(root);
        fs.writeFileSync(sessionFile(root), JSON.stringify(kept, null, 1));
        return { ...kept, kept: true };
    }
    const info = { startedAt: new Date().toISOString(), git: isGit, head, events: [...events, event(reason || 'new')] };
    if (info.git) {
        const tree = snapshotTree(root);
        info.baseline = tree || headOrEmpty(root);
        if (!tree) info.warning = 'Snapshot failed: the baseline is HEAD, so uncommitted work from before the session may be checked.';
        info.untracked = git(root, ['ls-files', '--others', '--exclude-standard']).stdout.split('\n').filter(Boolean);
    }
    stateDir(root);
    fs.writeFileSync(sessionFile(root), JSON.stringify(info, null, 1));
    return info;
}

// Lines of an untracked file that differ from its content in the baseline tree ([] = unchanged, 'all' = not in baseline).
function changedSinceBaseline(root, base, rel) {
    const blob = git(root, ['rev-parse', '-q', '--verify', `${base}:${rel}`]).stdout.trim();
    if (!blob) return 'all';
    if (git(root, ['hash-object', rel]).stdout.trim() === blob) return [];
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'negoptim-old-'));
    try {
        const old = path.join(tmp, 'old');
        fs.writeFileSync(old, spawnSync('git', ['cat-file', 'blob', blob], { cwd: root, maxBuffer: 200e6 }).stdout);
        const diff = git(root, ['diff', '--no-index', '-U0', '--no-color', '--ignore-cr-at-eol', old, path.resolve(root, rel)]).stdout;
        return hunkLines(diff);
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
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

    // tracked files: lines added or modified since the baseline (or since HEAD when no session was recorded)
    const base = session?.baseline || headOrEmpty(root);
    const diff = git(root, ['diff', '-U0', '--no-color', '--no-ext-diff', '--relative', base]).stdout;
    let current = null;
    for (const line of diff.split('\n')) {
        if (line.startsWith('+++ ')) current = line === '+++ /dev/null' ? null : path.resolve(root, line.slice(6));
        const m = HUNK.exec(line);
        if (m && current) {
            const start = Number(m[1]);
            const count = m[2] === undefined ? 1 : Number(m[2]);
            if (count > 0) add(current, Array.from({ length: count }, (_, i) => start + i));
        }
    }
    // untracked files: new ones are checked whole; ones that already existed are checked on their changed lines only
    const before = new Set(session?.untracked || []);
    for (const rel of git(root, ['ls-files', '--others', '--exclude-standard']).stdout.split('\n').filter(Boolean)) {
        const abs = path.resolve(root, rel);
        if (!underDirs(abs)) continue;
        if (!before.has(rel)) { add(abs, 'all'); continue; }
        const changed = changedSinceBaseline(root, base, rel);
        if (changed === 'all' || changed.length) add(abs, changed);
    }
    for (const f of [...files.keys()]) if (!underDirs(f) || !fs.existsSync(f)) files.delete(f);
    const notes = [];
    if (!session) notes.push('No session start was recorded: checking uncommitted changes against HEAD.');
    if (session?.warning) notes.push(session.warning);
    return { mode: session ? 'session' : 'uncommitted', files, note: notes.join(' ') };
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
