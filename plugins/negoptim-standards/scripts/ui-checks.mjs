// Screen design checks (section 10 of negoptim-lwc) for components that import the UI kit: what a script can decide.
// Meaning (is this the right status color, is this the reference value) is left to the AI review.
// All are warnings; "rules": { "ui-*": "error" } in .negoptim-standards.json makes every one of them an error.
import fs from 'node:fs';
import path from 'node:path';
import { PARTS, LEGACY, kitDir, partCss, importsOf } from './kit-css.mjs';

export const KIT_MODULES = [...PARTS, 'negoptimUiHelper'];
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
        if (n.tag === 'lightning-button' && inside(n, (p) => has(p, /\bui-filter-actions\b/)) && !has(n, /icon-name=/)) report('ui-filter', n.line, 'Reset has icon-name="utility:refresh", Apply has icon-name="utility:check"');
        if (n.tag === 'lightning-button' && inside(n, (p) => p.tag === 'td') && has(n, /label=\{[\w.]*LBL_(?:\w+_)?(?:View|Edit|Delete|Remove|Clone)(?:_\w+)?\}/)) report('ui-row', n.line, 'an action of a row is a small icon: <lightning-button-icon variant="bare" size="small" alternative-text={…} title={…}>');
        if (n.tag === 'lightning-button' && has(n, /label=\{[\w.]*LBL_(?:\w+_)?New(?:_\w+)?\}/) && !inside(n, (p) => has(p, /\bui-header-actions\b/))) report('ui-header', n.line, 'New is with the other actions, in ui-header-actions at the top right');
        if (n.tag === 'lightning-button' && has(n, /label=\{[\w.]*LBL_(?:\w+_)?(?:Edit|Delete|Deactivate|Activate|Make_Active|Back)(?:_\w+)?\}/) && !inside(n, (p) => p.tag === 'td' || has(p, /\bui-(?:header-actions|form|modal-actions|panel)\b|\bslds-modal/))) report('ui-header', n.line, 'the actions of an opened record are in ui-header-actions at the top right');
        if (n.tag === 'lightning-button' && has(n, /variant="brand"/) && has(n, /label=\{[\w.]*LBL_(?:\w+_)?Discard(?:_\w+)?\}/)) report('ui-modal', n.line, 'Keep editing is the brand button, Discard is neutral: work is not lost by reflex');
        if (has(n, /\bui-tab\b(?!-)/) && has(n, /onclick=\{\w*(?:filter|status)\w*\}/i)) report('ui-filter', n.line, 'tabs are views: a status filter is a dropdown in ui-filters, applied with Apply; counts go in its options');
        if (has(n, /\bui-filter-search\b/)) report('ui-filter', n.line, 'the search is at the top right: class ui-header-search in ui-header-actions');
        if (n.tag === 'button' && has(n, /\bui-(?:card|level)-toggle\b/) && !contains(n, (c) => c.tag === 'lightning-icon')) report('ui-level', n.line, 'the arrow is a chevron: <lightning-icon icon-name={item.icon} size="xx-small">');
        if (has(n, /\brole="dialog"/) && !contains(n, (c) => has(c, /\bui-focus-guard\b/))) report('ui-modal', n.line, 'keep the keyboard focus inside the pop-up: a ui-focus-guard as its first and last element');
        if (n.tag === 'lightning-button' && has(n, /label=\{[\w.]*LBL_(?:\w+_)?Close\}/) && inside(n, (p) => has(p, /\bslds-modal__footer\b/) && contains(p, (c) => has(c, /variant="brand"/)))) report('ui-modal', n.line, 'the button next to the main action is Cancel');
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
    need(/\bui-header-name\b/, /\bui-header-object\b/, 'ui-header', 'the small title (object or context) is above the page name: ui-header-object');
    for (const m of raw.matchAll(/<button\b[^>]*\bui-action-main\b[^>]*>[^<]*\{[\w.]*LBL_(?:\w+_)?New(?:_\w+)?\}/g)) report('ui-header', lineAt(raw, m.index), 'New is a plain neutral lightning-button: ui-action-main is for the main business action');
    need(/\bui-filters\b/, /\bui-result-count\b/, 'ui-filter', 'the filter bar shows how many results are displayed: ui-result-count');
    need(/\bui-filters\b/, /\bui-filter-actions\b/, 'ui-filter', 'the filter bar ends with ui-filter-actions: Reset, then Apply. The list changes only on Apply or Reset');
    need(/\bui-(table|filters)\b/, /\bui-empty(?![\w-])/, 'ui-msg', 'show a ui-empty message when there is nothing to display');
    const field = nodes.find((n) => /^lightning-/.test(n.tag) && (has(n, /\brequired\b/) || has(n, /label=\{[\w.]*Required\}/)));
    if (field && !/\bui-field-warn\b/.test(raw + js)) report('ui-field', field.line, 'a required empty field gets the class ui-field-warn');
    // highlighted only after a refused save: every condition in front of ui-field-warn is an error
    const warned = [...js.matchAll(/([^\n?:;=(){}]+)\?\s*['"][^'"\n]*\bui-field-warn\b/g)].map((m) => m[1].trim());
    if (field && warned.length && warned.every((c) => /^(return\s+)?!*[\w.]*(error|problem|invalid|issue)\w*$/i.test(c)))
        report('ui-field', field.line, 'a required empty field has ui-field-warn as soon as the form opens, not only after a refused save');
    for (const n of nodes) {
        if (/^(div|section|article|li|span)$/.test(n.tag) && !/\bui-kpi/.test(n.attrs) && has(n, /class="[^"]*(?<![\w-])(?!ui-)[\w-]*(?:kpi|indicator)[\w-]*/i) && !inside(n, (p) => has(p, /\bui-kpi\b(?!-)/))) report('ui-kpi', n.line, 'a box with a figure has the standard layout: ui-kpis > ui-kpi with ui-kpi-icon, ui-kpi-label and ui-kpi-value (negoptim-toolkit, section 4)');
        if (has(n, /\bui-kpi\b(?!-)/)) {
            if (!inside(n, (p) => has(p, /\bui-kpis\b/))) report('ui-kpi', n.line, 'boxes are inside <div class="ui-kpis">');
            for (const part of ['ui-kpi-label', 'ui-kpi-value']) if (!contains(n, (c) => has(c, new RegExp(`\\b${part}\\b`)))) report('ui-kpi', n.line, `the box has no ${part}`);
        }
        if (n.tag === 'lightning-icon' && inside(n, (p) => has(p, /\bui-kpi-icon\b/)) && !has(n, /size="large"/)) report('ui-kpi', n.line, 'the icon of a box has size="large"');
        if (n.tag.startsWith('ntoolkit-') && (has(n, /\bui-kpi/) || inside(n, (p) => has(p, /\bui-kpi/)))) report('ui-kpi', n.line, 'a Toolkit box has its own layout: no ui-kpi class on or around it');
    }
    need(/\bui-kpi-(label|value)\b/, /\bui-kpi-icon\b/, 'ui-kpi', 'a KPI box has its icon: <span class="ui-kpi-icon"><lightning-icon …></span>');
    // a cell whose whole content is conditional, without lwc:else
    const cells = nodes.filter((n) => n.tag === 'td');
    [...raw.replace(/<!--[\s\S]*?-->/g, blank).matchAll(/<td\b(?:"[^"]*"|\{[^}]*\}|[^>"{])*>([\s\S]*?)<\/td>/g)].forEach((m, i) => {
        const n = cells[i], body = m[1].trim();
        if (n && n.children.length && /^</.test(body) && />$/.test(body) && n.children.every((c) => has(c, /\blwc:if=/))) report('ui-format', n.line, 'this cell is blank when its condition is false: add <span lwc:else class="ui-empty-value">—</span>');
    });
    // a cell that shows only {row.x}, where the code gives x an empty text when there is no value
    for (const m of raw.replace(/<!--[\s\S]*?-->/g, blank).matchAll(/<td\b(?![^>]*lwc:)[^>]*>\s*(?:<span\b(?![^>]*lwc:)[^>]*>\s*)?\{\w+(?:\.\w+)*\.(\w+)\}\s*(?:<\/span>\s*)?<\/td>/g))
        if (new RegExp('\\b' + m[1] + String.raw`\s*:[^\n]*(\?\?|\|\||:)\s*([\'"])\s*\2\s*,?\s*(\n|$)`).test(js)) report('ui-format', lineAt(raw, m.index), 'this cell is blank when ' + m[1] + ' is empty: show — or N/A in <span class="ui-empty-value">');
    for (const m of raw.replace(/<!--[\s\S]*?-->/g, blank).matchAll(/<summary\b[^>]*>([\s\S]*?)<\/summary>/g))
        if (!/lightning-icon/i.test(m[1])) report('ui-a11y', lineAt(raw, m.index), 'nothing shows that this opens (Salesforce hides the arrow of <summary>): add a lightning-icon utility:chevronright / utility:chevrondown');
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
    const each = (re, id, msg) => { for (const m of src.matchAll(re)) { const text = typeof msg === 'function' ? msg(m) : msg; if (text) report(id, lineAt(src, m.index + m[0].search(/\S/)), text); } };
    each(/\.toLocale(Date|Time)?String\s*\(|\bIntl\.(Number|DateTime)Format\b/g, 'ui-format', 'use the formats of c/negoptimUiHelper (formatQuantity, formatPrice, formatLineDate, formatDeadline)');
    each(/(\w+)\s*[:=]\s*formatDeadline\(([^()\n]*)/g, 'ui-format', (m) => (/deadline|due|limit|expir|before|echeance/i.test(m[1] + m[2]) ? null : 'a date in a list is short: formatLineDate, or formatLineDateTime with the time; formatDeadline is for a deadline'));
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
    for (const m of src.matchAll(/\b(?:overflow-wrap|word-wrap)\s*:\s*(?:anywhere|break-word)|\bword-break\s*:\s*(?:break-all|break-word)/g)) report('ui-table', lineAt(src, m.index), `${m[0]}: a word is never broken; put long code in ui-scroll`);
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
    if (name === LEGACY) return; // the one-file kit of older projects
    if (KIT_MODULES.includes(name)) {
        const asset = kitDir && read(path.join(kitDir, name, path.basename(file)));
        if (asset && asset !== text) {
            const a = asset.split('\n'), b = text.split('\n'), i = b.findIndex((l, k) => l !== a[k]);
            report('ui-kit', i < 0 ? b.length : i + 1, 'the shared UI kit is changed here: every screen of the project changes with it. Keep the version of the plugin and put own styles in the component');
        }
        return;
    }
    const css = read(path.join(dir, `${name}.css`));
    const imports = importsOf(css);
    if (!imports.length) {
        // line 1, so it is reported for new screens only
        if (path.basename(file) === `${name}.html` && /<(table|input|select|textarea|button|lightning-(?!formatted-)[\w-]+)\b/.test(text))
            report('ui-kit', 1, `new screen without the negOptim design: put @import 'c/negoptimUiBase'; at the top of ${name}.css and use the ui-* classes (negoptim-lwc, section 10)`);
        return;
    }
    const parts = PARTS.map((p) => read(path.join(dir, '..', p, `${p}.css`)) || partCss(p)).join('\n');
    const kitCss = (imports.includes(LEGACY) && read(path.join(dir, '..', LEGACY, `${LEGACY}.css`))) || parts;
    const classes = (s) => new Set([...s.matchAll(/\.(ui-[a-z0-9-]+)/g)].map((m) => m[1]));
    const kitClasses = classes(kitCss), known = new Set([...kitClasses, ...classes(css)]);
    if (file.endsWith('.css')) { checkCss(text, kitClasses, report); return; }
    const js = fs.readdirSync(dir).filter((f) => f.endsWith('.js') && !f.endsWith('.test.js')).map((f) => read(path.join(dir, f))).join('\n');
    if (file.endsWith('.html')) checkHtml(text, js, report); else checkJs(text, report);
    if (kitClasses.size) for (const m of text.replace(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g, blank).matchAll(/(?<![\w/-])ui-[a-z0-9]+(?:-[a-z0-9]+)*(?![\w-])/g))
        if (!known.has(m[0])) report('ui-class', lineAt(text, m.index), `${m[0]} is not a class of the UI kit or of this component`);
}
