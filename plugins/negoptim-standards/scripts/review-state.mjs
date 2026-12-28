// What the AI review has already seen, and the developer's own switches for the automatic checks (rule checker, AI review).
// They live in .negoptim/ (not in git), so they count for one developer in one project.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { changedRanges } from './scope.mjs';
import { stateDir } from './project.mjs';
import { isKitFile } from './ui-kit.mjs';

const read = (root, name) => { try { return JSON.parse(fs.readFileSync(path.join(root, '.negoptim', name), 'utf8')); } catch { return {}; } };
const write = (root, name, value) => fs.writeFileSync(path.join(stateDir(root), name), JSON.stringify(value, null, 1));
const rel = (root, f) => path.relative(root, f).replace(/\\/g, '/');

export const signatureOf = (file, lines) => crypto.createHash('sha256').update(fs.readFileSync(file)).update(changedRanges(lines)).digest('hex');

// { checker, ai }: true = switched off by the developer. Strict mode ignores it (see gate.mjs).
export function switchedOff(root) {
    const s = read(root, 'validation.json');
    return { checker: s.checker === 'off', ai: s.ai === 'off' };
}
export function setSwitches(root, change) {
    const off = { ...switchedOff(root), ...change };
    write(root, 'validation.json', { checker: off.checker ? 'off' : 'on', ai: off.ai ? 'off' : 'on', at: new Date().toISOString() });
}

// Files whose content differs from the last finish (or session start), and remembers their present state. A question or a
// command that changes no file must never send Claude back to code it did not touch.
export function changedSinceFinish(root, scopeFiles) {
    const before = read(root, 'at-finish.json'), now = {}, changed = new Set();
    for (const f of (scopeFiles || new Map()).keys()) {
        if (!fs.existsSync(f)) continue;
        const p = rel(root, f);
        now[p] = crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
        if (before[p] !== now[p]) changed.add(p);
    }
    write(root, 'at-finish.json', now);
    return changed;
}

// a finished review, whatever it found: this exact code was read
export function markSeen(root, files, scopeFiles) {
    const seen = read(root, 'ai-seen.json');
    for (const f of files) seen[rel(root, f)] = signatureOf(f, scopeFiles.get(f));
    write(root, 'ai-seen.json', seen);
}
// changed files the AI review has not read in their present state, as { path: signature }
export function unreviewed(root, scopeFiles) {
    const seen = read(root, 'ai-seen.json'), approved = read(root, 'reviewed.json'), out = {};
    for (const [f, lines] of scopeFiles || []) {
        if (!fs.existsSync(f) || isKitFile(f)) continue;
        const s = signatureOf(f, lines), p = rel(root, f);
        if (seen[p] !== s && approved[p] !== s) out[p] = s;
    }
    return out;
}
// all changed files in their present state, as { path: signature }
export function changedState(root, scopeFiles) {
    const out = {};
    for (const [f, lines] of scopeFiles || []) if (fs.existsSync(f)) out[rel(root, f)] = signatureOf(f, lines);
    return out;
}
// true once for each state of the pending code, so the reminder does not come back while nothing changes
export function remindOnce(root, pending, name = 'review-reminder.json') {
    const now = JSON.stringify(pending);
    if (now === '{}' || read(root, name).pending === now) return false;
    write(root, name, { pending: now });
    return true;
}
