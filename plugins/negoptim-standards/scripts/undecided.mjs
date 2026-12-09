// Undecided syntax: constructs that Claude's code uses and that no decision, skill or existing code of the project mentions.
// They are never blocked. check-standards.mjs reports them as INFO lines; gate.mjs collects the ones on changed lines and
// keeps them in negoptim-undecided-syntax.md (project root), one entry per construct, for the developer to hand to the Tech Lead.
// Active only in repositories that have .negoptim-known-syntax.json (made by init-project.mjs), and not with "undecidedSyntax": "off".
import fs from 'node:fs';
import path from 'node:path';
import { listConstructs, declaredNames, BASICS } from './apex-ast.mjs';

export const KNOWN_FILE = '.negoptim-known-syntax.json';
export const LOG_FILE = 'negoptim-undecided-syntax.md';

const walk = (dir, visit) => {
    if (!fs.existsSync(dir)) return;
    for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, f.name);
        if (f.isDirectory()) { if (!f.name.startsWith('.') && f.name !== 'node_modules' && f.name !== 'staticresources') walk(p, visit); } else visit(p, f.name);
    }
};

// Names of the project's own classes, triggers and custom or standard object folders (lower case).
export function projectNames(root, dirs) {
    const names = new Set();
    for (const d of dirs) walk(path.resolve(root, d), (p, name) => { if (/\.(cls|trigger)$/.test(name)) names.add(name.replace(/\.(cls|trigger)$/, '').toLowerCase()); });
    for (const d of dirs) (function objects(dir) {
        if (!fs.existsSync(dir)) return;
        for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
            if (!f.isDirectory() || f.name.startsWith('.')) continue;
            if (path.basename(dir) === 'objects') names.add(f.name.toLowerCase()); else objects(path.join(dir, f.name));
        }
    })(path.resolve(root, d));
    return names;
}

// Words used anywhere in the skills (approved and banned options alike): a construct a skill mentions is decided.
function skillWords(skillsDir) {
    const words = new Set();
    if (skillsDir && fs.existsSync(skillsDir)) walk(skillsDir, (p) => { for (const w of fs.readFileSync(p, 'utf8').match(/@?[A-Za-z_]\w*/g) || []) words.add(w.toLowerCase()); });
    return words;
}

export function loadKnown(root, skillsDir) {
    const known = new Set([...BASICS, ...skillWords(skillsDir)]);
    const p = path.join(root, KNOWN_FILE);
    if (fs.existsSync(p)) for (const n of JSON.parse(fs.readFileSync(p, 'utf8')).known || []) known.add(String(n).toLowerCase());
    return known;
}

// What the project already uses: every construct in every Apex file. Written once by init-project.mjs.
export function learn(root, dirs) {
    const names = projectNames(root, dirs), seen = new Set();
    for (const d of dirs) walk(path.resolve(root, d), (p, name) => {
        if (!/\.(cls|trigger)$/.test(name)) return;
        const raw = fs.readFileSync(p, 'utf8');
        for (const c of listConstructs(raw, p, names) || []) seen.add(c.name.toLowerCase());
        for (const d of declaredNames(raw, p)) seen.add(d); // inner classes other files may use
    });
    return [...seen].sort();
}

// INFO line text for the checker: "<name> (<kind>): ..."
export const describe = (c) => `${c.name} (${c.kind}): no decision, skill or existing code of this project mentions it`;

// Adds entries to negoptim-undecided-syntax.md without touching what a person wrote there. notes: [{ name, kind, file, line }]
export function logUndecided(root, notes) {
    if (!notes.length) return 0;
    const p = path.join(root, LOG_FILE);
    const head = '# negOptim undecided syntax\n\nConstructs Claude used that no decision covers yet. This file is written by the plugin; the Tech Lead decides each entry.\n'
        + 'To approve one, add its name to `.negoptim-known-syntax.json` (and a row to the skill). To ban it, add a rule. Then delete the entry.\n';
    let text = fs.existsSync(p) ? fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n') : head;
    const day = new Date().toISOString().slice(0, 10);
    let added = 0;
    for (const n of notes) {
        const where = `${n.file.replace(/\\/g, '/')}:${n.line}`;
        const heading = `\n## ${n.name}\n`;
        const at = text.indexOf(heading);
        if (at < 0) {
            text = text.replace(/\n*$/, '\n') + `${heading}- Kind: ${n.kind}\n- First seen: ${day}\n- Seen at: ${where}\n- Standard says: nothing (no decision, skill or existing code mentions it)\n- Claude's choice: kept, no approved equivalent known\n- Tech Lead: [ ] approve   [ ] ban   [ ] needs an alternative\n`;
            added++;
        } else {
            const end = text.indexOf('\n## ', at + heading.length);
            const block = text.slice(at, end < 0 ? text.length : end);
            const m = /^- Seen at: (.*)$/m.exec(block);
            if (m && !m[1].split(', ').includes(where) && m[1].split(', ').length < 10) {
                const nb = block.replace(m[0], `- Seen at: ${m[1]}, ${where}`);
                text = text.slice(0, at) + nb + (end < 0 ? '' : text.slice(end));
            }
        }
    }
    fs.writeFileSync(p, text);
    return added;
}
