// Screen design checks (section 10 of negoptim-lwc) for components that import the UI kit: what a script can decide.
// Meaning (is this the right status color, is this the reference value) is left to the AI review.
// All are warnings; "rules": { "ui-*": "error" } in .negoptim-standards.json makes every one of them an error.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const KIT_MODULES = ['negoptimUi', 'negoptimUiHelper'];
export const kitDir = [path.join(here, '..', 'skills'), path.join(here, '..', '.claude', 'skills')]
    .map((d) => path.join(d, 'negoptim-lwc', 'assets', 'uiKit')).find((d) => fs.existsSync(d)) || null;
const read = (p) => { try { return fs.readFileSync(p, 'utf8').replace(/\r/g, ''); } catch { return ''; } };
const blank = (s) => s.replace(/[^\n]/g, ' ');
const lineAt = (s, i) => s.slice(0, i).split('\n').length;
const VOID = new Set(['br', 'col', 'hr', 'img', 'input']);

// a small tree of the template: { tag, attrs, line, parent, children }
export function parseTemplate(raw) {
    const src = raw.replace(/<!--[\s\S]*?-->/g, blank), all = [];
    let cur = { tag: '', attrs: '', line: 1, parent: null, children: [] };
    for (const m of src.matchAll(/<(\/?)([a-z][\w-]*)((?:"[^"]*"|\{[^}]*\}|[^>"{])*)>/gi)) {
        const tag = m[2].toLowerCase();
        if (m[1]) { let n = cur; while (n.parent && n.tag !== tag) n = n.parent; if (n.parent) cur = n.parent; continue; }
        const node = { tag, attrs: m[3], line: lineAt(src, m.index), parent: cur, children: [] };
        cur.children.push(node); all.push(node);
        if (!VOID.has(tag) && !/\/\s*$/.test(m[3])) cur = node;
    }
    return all;
}
const has = (n, re) => re.test(n.attrs);
const inside = (n, test) => { for (let p = n.parent; p; p = p.parent) if (test(p)) return p; return null; };
const contains = (n, test) => n.children.some((c) => test(c) || contains(c, test));

function checkHtml(raw, js, report) {
    const nodes = parseTemplate(raw), first = (re) => nodes.find((n) => has(n, re));
    // a class={getter} counts as the kit class when the component's code builds that class
    const wraps = (n, cls) => has(n, new RegExp(`\\b${cls}\\b`)) || (/class=\{/.test(n.attrs) && new RegExp(`\\b${cls}\\b`).test(js));
    const coded = /\bkind:\s*'(edit|ref)'/.test(js);
    for (const n of nodes) {
        if (n.tag === 'table' && !has(n, /\bui-table\b/)) report('ui-table', n.line, 'tables use class="slds-table slds-no-row-hover ui-table"');
        if (n.tag === 'table' && has(n, /\bui-table\b/)) {
            const rows = nodes.filter((r) => r.tag === 'tr' && inside(r, (p) => p.tag === 'thead') && inside(r, (p) => p === n));
            if (rows.length < 2) report('ui-table', n.line, 'two header rows are needed: groups (groupCells of buildColumns), then columns');
            if (!contains(n, (c) => c.tag === 'td' && (has(c, /\bui-sticky\b/) || (/class=\{/.test(c.attrs) && /\bsticky\b/.test(js))) && !inside(c, (p) => has(p, /\bui-total\b/)))) report('ui-table', n.line, 'the first column has class ui-sticky');
            if (!inside(n, (p) => has(p, /\bui-scroll\b/))) report('ui-table', n.line, 'put the table in <div class="ui-scroll">: it scrolls only when the columns do not fit at 70px');
            const card = inside(n, (p) => has(p, /\bui-card\b(?!-)/));
            if (card && inside(card, (p) => p.tag === 'template' && has(p, /for:each/))) report('ui-level', n.line, 'one table for all groups, not one table per parent record: group rows from buildGroupRows (ui-level)');
            const body = nodes.find((x) => x.tag === 'tbody' && inside(x, (p) => p === n)), total = body && nodes.find((r) => r.tag === 'tr' && has(r, /\bui-total\b/) && inside(r, (p) => p === body));
            if (total && body.children[0] !== total) report('ui-table', total.line, 'the total row is the first row of the <tbody>, above the rows it sums');
        }
        // the column code (read-only, to fill in, reference) comes with negoptim-line-validation
        if (coded && n.tag === 'td' && inside(n, (p) => p.tag === 'table' && has(p, /\bui-table\b/)) && !has(n, /\bui-col-|class=\{|colspan/)
            && !inside(n, (p) => p.tag === 'tr' && (has(p, /\bui-(total|level)\b/) || has(p, /isGroup/)))) report('ui-table', n.line, 'every <td> has the ui-col-readonly, ui-col-edit or ui-col-ref class of its column');
        if (n.tag === 'lightning-button' && !inside(n, (p) => wraps(p, 'ui-button'))) report('ui-button', n.line, 'put the button in <div class="ui-button">');
        if (/\bstyle="[^"]*(#[0-9a-f]{3,8}\b|rgba?\(|\bcolor\s*:|background)/i.test(n.attrs)) report('ui-color', n.line, 'no color in an inline style: use a ui-* class');
        if (n.tag === 'lightning-badge' || has(n, /\bslds-(badge|theme_)/)) report('ui-badge', n.line, 'a status is <span class="ui-badge ui-badge-…">');
        if (/^(div|span|td|tr|li|p)$/.test(n.tag) && has(n, /\bonclick=/) && !contains(n, (c) => /^(button|a|input)$/.test(c.tag) || c.tag.startsWith('lightning-')))
            report('ui-a11y', n.line, `<${n.tag} onclick> cannot be used with the keyboard: use a <button>`);
        if (n.tag === 'button' && has(n, /\bui-(card-toggle|level-toggle|multi-button)\b/) && !has(n, /aria-expanded/)) report('ui-a11y', n.line, 'the button needs aria-expanded');
        if (n.tag === 'button' && has(n, /\bui-tab\b/) && !has(n, /aria-selected/)) report('ui-a11y', n.line, 'the tab needs aria-selected');
    }
    const need = (when, what, id, msg) => { const n = first(when); if (n && !first(what)) report(id, n.line, msg); };
    need(/\bui-card-header\b/, /\bui-card-toggle\b/, 'ui-card', 'a header that opens and closes has its arrow: <button class="ui-card-toggle" aria-expanded={…}>');
    const grid = first(/\bui-table\b/);
    if (grid && /\bbuildGroupRows\b/.test(js) && !first(/\bui-level-toggle\b/)) report('ui-level', grid.line, 'a group row has its arrow: <button class="ui-level-toggle" aria-expanded={…}>');
    need(/\bui-col-edit\b/, /\bui-legend\b/, 'ui-legend', 'an editable table has the ui-legend above it (hidden when read-only)');
    need(/\bui-filters\b/, /\bui-result-count\b/, 'ui-filter', 'the filter bar shows how many results are displayed: ui-result-count');
    need(/\bui-filters\b/, /\bui-filter-actions\b/, 'ui-filter', 'the filter bar ends with ui-filter-actions: Reset, then Apply. The list changes only on Apply or Reset');
    need(/\bui-(table|filters)\b/, /\bui-empty(?![\w-])/, 'ui-msg', 'show a ui-empty message when there is nothing to display');
    const field = nodes.find((n) => /^lightning-/.test(n.tag) && has(n, /\brequired\b/));
    if (field && !/\bui-field-warn\b/.test(raw + js)) report('ui-field', field.line, 'a required empty field gets the class ui-field-warn');
    if (/\bbuildColumns\b/.test(js) && /\bkind:\s*'/.test(js)) for (const kind of ['edit', 'ref']) {
        const td = nodes.find((n) => n.tag === 'td' && has(n, new RegExp(`\\bui-col-${kind}\\b`)));
        if (td && !new RegExp(`kind:\\s*'${kind}'`).test(js)) report('ui-table', td.line, `the cells are ui-col-${kind}, but no column has kind: '${kind}', so the header has another color`);
    }
    const table = first(/\bui-table\b/);
    if (table && /\bui-badge-red\b/.test(js + raw) && !/\bui-row-cancelled\b/.test(js + raw)) report('ui-row', table.line, 'a cancelled record also gets the row class ui-row-cancelled');
    if (table && /'(—|N\/A)'/.test(js + raw) && !/\bui-empty-value\b/.test(js + raw)) report('ui-format', table.line, 'an empty value (—, N/A) is shown in <span class="ui-empty-value">');
}

function checkJs(raw, report) {
    const src = raw.replace(/\/\*[\s\S]*?\*\//g, blank).replace(/(^|\s)\/\/[^\n]*/g, blank);
    const each = (re, id, msg) => { for (const m of src.matchAll(re)) report(id, lineAt(src, m.index + m[0].search(/\S/)), typeof msg === 'function' ? msg(m) : msg); };
    each(/\.toLocale(Date|Time)?String\s*\(|\bIntl\.(Number|DateTime)Format\b/g, 'ui-format', 'use the formats of c/negoptimUiHelper (formatQuantity, formatPrice, formatLineDate, formatDeadline)');
    each(/\.to(Locale)?LowerCase\(\)\s*\.(includes|indexOf)\(/g, 'ui-filter', 'use matchesSearch(row.searchText, query) of c/negoptimUiHelper: it ignores accents and combines words');
    each(/['"`\s]slds-(?:badge|theme_(?:success|error|warning))\b/g, 'ui-badge', 'a status is ui-badge ui-badge-…');
    each(/\b\w*(?:cancel|annul)\w*\b[^\n{}]*\{[^\n}]*\bui-badge-(?!red\b)(\w+)/gi, 'ui-badge', (m) => `a cancelled status is ui-badge-red, not ui-badge-${m[1]}`);
}

function checkCss(raw, kitClasses, report) {
    // the approved loader keeps its own colors and sizes
    const src = raw.replace(/\/\*[\s\S]*?\*\/|\.loader[^{}]*\{[^}]*\}/g, blank);
    for (const m of src.matchAll(/:[^;{}]*?(#[0-9a-f]{3,8}\b|\brgba?\()/gi)) report('ui-color', lineAt(src, m.index + m[0].length - 1), `${m[1]}: use a kit variable, for example var(--ui-text)`);
    for (const m of src.matchAll(/\bfont-(size|family)\s*:\s*(?!var\(|inherit)([^;}]+)/g)) report('ui-size', lineAt(src, m.index), `font-${m[1]}: ${m[2].trim()}: use a kit variable, for example var(--ui-size-base)`);
    for (const m of src.matchAll(/\boverflow(-x)?\s*:\s*(auto|scroll)/g)) report('ui-table', lineAt(src, m.index), 'scrolling comes from ui-scroll around the table, not from the component');
    for (const m of src.matchAll(/(^|[}\n;])([^{}@;]+)\{/g)) {
        // what the rule changes is the last part of the selector: ".ui-table td.own-cell" styles an own class
        const cls = m[2].split(',').map((s) => s.trim().split(/[\s>+~]+/).pop()).map((last) => [...last.matchAll(/\.([\w-]+)/g)].map((x) => x[1]))
            .filter((c) => c.length && c.every((x) => kitClasses.has(x))).flat()[0];
        if (cls) report('ui-override', lineAt(src, m.index + m[1].length + m[2].search(/\S/)), `.${cls} belongs to the UI kit: do not change it in a component, add an own class`);
    }
}

// report(id, line, message)
export function checkScreen(file, raw, report) {
    const dir = path.dirname(file), name = path.basename(dir), text = raw.replace(/\r/g, '');
    if (KIT_MODULES.includes(name)) {
        const asset = kitDir && read(path.join(kitDir, name, path.basename(file)));
        if (asset && asset !== text) {
            const a = asset.split('\n'), b = text.split('\n'), i = b.findIndex((l, k) => l !== a[k]);
            report('ui-kit', i < 0 ? b.length : i + 1, 'the shared UI kit is changed here: every screen of the project changes with it. Keep the version of the plugin and put own styles in the component');
        }
        return;
    }
    const css = read(path.join(dir, `${name}.css`));
    // a table managed by the grid settings brings its own template and styles (negoptim-lwc, section 10)
    if (/from\s+['"](?:c|Negoptim)\/gridSettingsPlugin['"]/.test(fs.readdirSync(dir).filter((f) => f.endsWith('.js')).map((f) => read(path.join(dir, f))).join('\n'))) return;
    const hasKit = /@import\s+['"]c\/negoptimUi['"]/.test(css);
    if (!hasKit) {
        // line 1, so it is reported for new screens only
        if (path.basename(file) === `${name}.html` && /<(table|input|select|textarea|button|lightning-(?!formatted-)[\w-]+)\b/.test(text))
            report('ui-kit', 1, `new screen without the negOptim design: put @import 'c/negoptimUi'; at the top of ${name}.css and use the ui-* classes (negoptim-lwc, section 10)`);
        return;
    }
    const kitCss = read(path.join(dir, '..', 'negoptimUi', 'negoptimUi.css')) || (kitDir ? read(path.join(kitDir, 'negoptimUi', 'negoptimUi.css')) : '');
    const classes = (s) => new Set([...s.matchAll(/\.(ui-[a-z0-9-]+)/g)].map((m) => m[1]));
    const kitClasses = classes(kitCss), known = new Set([...kitClasses, ...classes(css)]);
    if (file.endsWith('.css')) { checkCss(text, kitClasses, report); return; }
    const js = fs.readdirSync(dir).filter((f) => f.endsWith('.js') && !f.endsWith('.test.js')).map((f) => read(path.join(dir, f))).join('\n');
    if (file.endsWith('.html')) checkHtml(text, js, report); else checkJs(text, report);
    if (kitClasses.size) for (const m of text.replace(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g, blank).matchAll(/(?<![\w/-])ui-[a-z0-9]+(?:-[a-z0-9]+)*(?![\w-])/g))
        if (!known.has(m[0])) report('ui-class', lineAt(text, m.index), `${m[0]} is not a class of the UI kit or of this component`);
}
