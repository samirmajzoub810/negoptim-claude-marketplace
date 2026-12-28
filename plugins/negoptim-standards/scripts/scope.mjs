// Which code did this session change? Only those lines are validated.
//
// The SessionStart hook (on startup and /clear only, not on compaction or resume) records the starting point: the latest
// commit. Everything changed since that commit is in scope, committed or not. Uncommitted work that was already there is
// in scope too: the developer is told at the start, and committing it takes it out (ownWorkSince). After a successful
// deployment the deployed files are committed (deploy-commit.mjs) and that commit is the new starting point.
import fs from 'node:fs';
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

const isCommit = (root, id) => Boolean(id) && (id === EMPTY_TREE || git(root, ['cat-file', '-t', id]).stdout.trim() === 'commit');
const zlist = (out) => out.split('\0').filter(Boolean);

// Files under dirs that differ from the latest commit (staged, unstaged or untracked, not ignored), relative to root.
export function uncommitted(root, dirs) {
    const tracked = zlist(git(root, ['diff', '--name-only', '--no-renames', '-z', '--relative', headOrEmpty(root), '--', ...dirs]).stdout);
    const untracked = zlist(git(root, ['ls-files', '--others', '--exclude-standard', '-z', '--', ...dirs]).stdout);
    return [...new Set([...tracked, ...untracked])].filter((f) => fs.existsSync(path.join(root, f)));
}
// their content ids, computed only: nothing is written to the repository
function contentIds(root, files) {
    if (!files.length) return {};
    const ids = git(root, ['hash-object', '--stdin-paths'], { input: files.join('\n') + '\n' }).stdout.split('\n').filter(Boolean);
    return ids.length === files.length ? Object.fromEntries(files.map((f, i) => [f, ids[i]])) : {};
}
// The developer commits the work that was there before the session: the starting point moves past every such commit, as
// long as it holds nothing but that work, unchanged.
function ownWorkSince(root, base, own) {
    if (!own || !Object.keys(own).length) return base;
    const range = base === EMPTY_TREE ? ['HEAD'] : [`${base}..HEAD`];
    let at = base;
    for (const c of git(root, ['rev-list', '--reverse', ...range]).stdout.split('\n').filter(Boolean)) {
        if (git(root, ['rev-parse', '-q', '--verify', `${c}^2`]).status === 0) break; // a merge
        const rows = zlist(git(root, ['diff-tree', '-r', '-z', '--no-renames', '--relative', at, c]).stdout);
        let only = true;
        for (let i = 0; i + 1 < rows.length; i += 2) {
            const [, , , id, status] = rows[i].split(' ');
            if (/\.(cls|trigger|js|html|css|cmp|page|component|xml)$/i.test(rows[i + 1]) && status !== 'D' && own[rows[i + 1]] !== id) { only = false; break; }
        }
        if (!only) break;
        at = c;
    }
    return at;
}
// The commit the working tree is compared with.
function startingPoint(root, session) {
    let base = session?.baseline || headOrEmpty(root), note = '';
    if (!isCommit(root, base)) {
        // versions before 1.20.0 recorded a snapshot; or the commit is gone (amended, then cleaned up by git after a month).
        // Then an older commit is used, so that more is checked rather than nothing.
        base = isCommit(root, session.head) ? session.head : git(root, ['rev-list', '-1', `--before=${session.startedAt}`, 'HEAD']).stdout.trim() || EMPTY_TREE;
        note = 'The recorded starting point no longer exists: an earlier commit is used.';
    }
    return { base: ownWorkSince(root, base, session?.own), note };
}

// True when every HEAD move since `from` was an ordinary commit made here (reflog). A pull, merge, checkout, reset or
// rebase brings in code that is not the developer's pending work, so it returns false.
// A session started before the repository's first commit has no HEAD (EMPTY_TREE): then the whole reflog, down to the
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

// Called by the SessionStart hook: records the latest commit as the starting point.
// An earlier starting point is kept while nothing but local commits happened since, so uncommitted AND committed work from
// an earlier session is still checked: neither reopening Claude Code nor committing exempts it.
// force (after a successful deployment) always records a new one.
// sessionId and reason are recorded in "events" (the last 20) for /negoptim-standards:changes: "new", "kept" or "deploy".
// own: the uncommitted work that was there before, as { path: content id }.
export function startSession(root, { force = false, sessionId = null, reason = null, dirs = ['.'] } = {}) {
    const isGit = inRepo(root);
    const head = isGit ? headOrEmpty(root) : null;
    const prev = readSessionSafe(root);
    const event = (action) => ({ at: new Date().toISOString(), sessionId, action });
    const events = (prev && Array.isArray(prev.events) ? prev.events : []).slice(-19);
    if (!force && prev && prev.git === isGit && (!isGit || (prev.head && prev.baseline && (prev.head === head || onlyCommittedSince(root, prev.head))))) {
        const { untracked, warning, ...rest } = prev; // fields of versions before 1.20.0
        const kept = { ...rest, ...(isGit ? { baseline: startingPoint(root, prev).base } : {}), events: [...events, event('kept')] };
        stateDir(root);
        fs.writeFileSync(sessionFile(root), JSON.stringify(kept, null, 1));
        return { ...kept, kept: true };
    }
    const info = { startedAt: new Date().toISOString(), git: isGit, head, events: [...events, event(reason || 'new')] };
    if (isGit) {
        info.baseline = head;
        if (!force) info.own = contentIds(root, uncommitted(root, dirs));
    }
    stateDir(root);
    fs.writeFileSync(sessionFile(root), JSON.stringify(info, null, 1));
    return info;
}
export const NO_COMMIT = EMPTY_TREE;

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

    // tracked files: lines added or modified since the starting point (or since HEAD when no session was recorded)
    const { base, note } = startingPoint(root, session);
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
    // untracked files are checked whole
    for (const rel of zlist(git(root, ['ls-files', '--others', '--exclude-standard', '-z']).stdout)) {
        const abs = path.resolve(root, rel);
        if (underDirs(abs)) add(abs, 'all');
    }
    for (const f of [...files.keys()]) if (!underDirs(f) || !fs.existsSync(f)) files.delete(f);
    const notes = [];
    if (!session) notes.push('No session start was recorded: checking uncommitted changes against HEAD.');
    if (note) notes.push(note);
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
