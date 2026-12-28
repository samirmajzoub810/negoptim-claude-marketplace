// The shared styles are split into parts (negoptimUiBase, Table, Form, Box). This decides which parts a component needs from
// the ui-* classes it uses, and sets its imports. A class belongs to one part, so the same classes always give the same imports.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { packageDirs } from './checks.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
export const PARTS = ['negoptimUiBase', 'negoptimUiTable', 'negoptimUiForm', 'negoptimUiBox'];
export const LEGACY = 'negoptimUi'; // one file with everything, before 1.20.0: projects that have it keep it
export const kitDir = [path.join(here, '..', 'skills'), path.join(here, '..', '.claude', 'skills')]
    .map((d) => path.join(d, 'negoptim-lwc', 'assets', 'uiKit')).find((d) => fs.existsSync(d)) || null;
const read = (p) => { try { return fs.readFileSync(p, 'utf8').replace(/\r/g, ''); } catch { return ''; } };
const noComments = (s) => s.replace(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, ' '));
const IMPORT = /^[ \t]*@import\s+['"]c\/(negoptimUi(?:Base|Table|Form|Box)?)['"]\s*;?[ \t]*\n?/gm;

export const partCss = (part) => (kitDir ? read(path.join(kitDir, part, `${part}.css`)) : '');
export const classesOf = (css) => new Set([...noComments(css).matchAll(/\.(ui-[a-z0-9-]+)/g)].map((m) => m[1]));
let owners = null;
// { class: part }: the part whose rules start with the class; for a class that is only used inside others, the part that has it
export function classOwners() {
    if (owners) return owners;
    owners = new Map(); const inner = new Map();
    for (const part of PARTS) for (const m of noComments(partCss(part)).matchAll(/(^|[}\n{;])([^{}@;]*\.ui-[^{}@;]*)\{/g)) for (const sel of m[2].split(',')) {
        const all = [...sel.matchAll(/\.(ui-[a-z0-9-]+)/g)].map((x) => x[1]);
        if (all[0] && !owners.has(all[0])) owners.set(all[0], part);
        for (const c of all) if (!inner.has(c)) inner.set(c, part);
    }
    for (const [c, part] of inner) if (!owners.has(c)) owners.set(c, part);
    return owners;
}
// the kit classes in a text, with their position; "ui-badge-" + x and `ui-badge-${x}` stand for every class with that start
export function usedClasses(text) {
    const out = [], known = classOwners();
    for (const m of noComments(text).matchAll(/(?<![\w/.-])ui-[a-z0-9-]*/g)) {
        if (known.has(m[0])) out.push({ cls: m[0], part: known.get(m[0]), index: m.index });
        else if (m[0].endsWith('-')) for (const [c, part] of known) if (c.startsWith(m[0])) out.push({ cls: c, part, index: m.index });
    }
    // these functions of the helper module return the classes of a table
    for (const m of noComments(text).matchAll(/\bbuild(?:Columns|GroupRows)\s*\(/g)) out.push({ cls: m[0].slice(0, -1), part: 'negoptimUiTable', index: m.index });
    return out;
}
export const importsOf = (css) => [...noComments(css).matchAll(IMPORT)].map((m) => m[1]);
const sources = (dir) => { try { return fs.readdirSync(dir).filter((f) => /\.(html|js)$/.test(f) && !/\.test\.js$/.test(f)); } catch { return []; } };
// what the component needs: [] when it does not use the kit
export function neededParts(dir) {
    const css = read(path.join(dir, `${path.basename(dir)}.css`)), imported = importsOf(css).length > 0;
    const own = imported ? new Set() : classesOf(css); // without the kit, an own class with the same name is not the kit's
    const parts = new Set(sources(dir).flatMap((f) => usedClasses(read(path.join(dir, f)))).filter((u) => !own.has(u.cls)).map((u) => u.part));
    if (!parts.size && !imported) return [];
    parts.add('negoptimUiBase');
    return PARTS.filter((p) => parts.has(p));
}
function hasModule(dir, name) {
    if (!fs.existsSync(dir)) return false;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!e.isDirectory() || e.name.startsWith('.') || e.name === 'node_modules') continue;
        if (e.name === 'lwc') { if (fs.existsSync(path.join(dir, e.name, name))) return true; } else if (hasModule(path.join(dir, e.name), name)) return true;
    }
    return false;
}
export const inProject = (root, name) => packageDirs(root).some((d) => hasModule(path.join(root, d), name));
export function addModule(root, lwcDir, name) {
    if (!kitDir || !fs.existsSync(path.join(kitDir, name)) || inProject(root, name)) return null;
    fs.cpSync(path.join(kitDir, name), path.join(lwcDir, name), { recursive: true, force: false });
    return path.relative(root, path.join(lwcDir, name)).replace(/\\/g, '/');
}
// a screen that already had the one-file kit in the last commit keeps it: its look must not change by itself
function keepsLegacy(root, cssFile, imports) {
    if (!imports.includes(LEGACY)) return false;
    const r = spawnSync('git', ['show', `HEAD:./${path.relative(root, cssFile).replace(/\\/g, '/')}`], { cwd: root, encoding: 'utf8' });
    if (r.status === 0) return importsOf(r.stdout.replace(/\r/g, '')).includes(LEGACY);
    const git = spawnSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd: root, encoding: 'utf8' }).status === 0;
    return !git && inProject(root, LEGACY);
}
// Sets the imports of the changed components. Returns { set: [{ name, added, removed }], modules: [paths added to the project] }.
export function syncImports(root, files) {
    const set = [], modules = [], dirs = new Set();
    for (const f of files || []) { const m = /^(.*[\\/]lwc[\\/][^\\/]+)[\\/][^\\/]+\.(html|js|css)$/.exec(f); if (m) dirs.add(m[1]); }
    for (const dir of dirs) {
        const name = path.basename(dir), file = path.join(dir, `${name}.css`);
        if (name === LEGACY || PARTS.includes(name) || name === 'negoptimUiHelper' || !fs.existsSync(dir)) continue;
        const raw = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '', eol = raw.includes('\r\n') ? '\r\n' : '\n', css = raw.replace(/\r/g, '');
        const have = importsOf(css);
        if (keepsLegacy(root, file, have)) continue;
        const want = neededParts(dir);
        if (!want.length) continue;
        for (const p of want) { const a = addModule(root, path.dirname(dir), p); if (a) modules.push(a); }
        if (have.join() === want.join()) continue;
        const next = want.map((p) => `@import 'c/${p}';\n`).join('') + css.replace(IMPORT, '').replace(/^\n+/, (s) => (have.length ? s.slice(0, 1) : '\n'));
        fs.writeFileSync(file, next.replace(/\n/g, eol));
        set.push({ name, added: want.filter((p) => !have.includes(p)), removed: have.filter((p) => !want.includes(p)) });
    }
    return { set, modules };
}
// for the checker: the first use of a class whose part is not imported (error), and imports that nothing uses (warning)
export function checkImports(root, file, raw, error, warn) {
    const dir = path.dirname(file), name = path.basename(dir), text = raw.replace(/\r/g, ''), line = (i) => text.slice(0, i).split('\n').length;
    if (name === LEGACY || PARTS.includes(name) || name === 'negoptimUiHelper') return;
    const css = read(path.join(dir, `${name}.css`)), have = importsOf(css);
    if (!have.length) return; // "new screen without the design" is reported by ui-checks.mjs
    if (have.includes(LEGACY)) {
        if (file.endsWith('.css') && !inProject(root, LEGACY)) error(line(text.search(/@import\s+['"]c\/negoptimUi['"]/)), `c/${LEGACY} is not in this project: import the parts the screen uses: ${neededParts(dir).map((p) => `c/${p}`).join(', ')}`);
        return;
    }
    if (file.endsWith('.css')) {
        const need = neededParts(dir);
        if (!have.includes('negoptimUiBase')) error(1, "@import 'c/negoptimUiBase'; is missing: it holds the colors and sizes of the other parts");
        for (const p of have) if (!need.includes(p)) warn(line(text.search(new RegExp(`@import\\s+['"]c/${p}['"]`))), `c/${p} is imported, but no class of it is used`);
        return;
    }
    const told = new Set();
    for (const u of usedClasses(text)) if (!have.includes(u.part) && !told.has(u.part)) { told.add(u.part); error(line(u.index), `${u.cls} has no style here: add @import 'c/${u.part}'; to ${name}.css`); }
}
