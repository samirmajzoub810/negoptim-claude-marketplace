// Apex structure rules checked on the syntax tree, so letter case, spacing, comments and strings do not matter:
//   apx-dec    the Double type (not the DisplayType.Double value)
//   apx-batch  Database.executeBatch outside test classes and NegoptimBatch
//   apx-limits SOQL or DML in a loop body (error), or a call there to a method of the same file that runs one (warning:
//              the method may only do it under a condition)
// check-standards.mjs falls back to its text patterns when this module is not there or a file cannot be parsed.
import path from 'node:path';
import { ApexParserFactory } from './apex-parser.bundle.mjs';

const kind = (n) => n.constructor.name.replace(/Context\d*$/, '').replace(/^_/, '');
const kids = (n) => n.children || [];
const parentOf = (n) => n.parentCtx ?? n.parent;
function visit(n, fn, state) {
    const next = fn(n, state) ?? state;
    for (const c of kids(n)) visit(c, fn, next);
}

const DATA = new Set(['SoqlLiteral', 'SoslLiteral', 'InsertStatement', 'UpdateStatement', 'DeleteStatement', 'UpsertStatement', 'UndeleteStatement', 'MergeStatement']);
const LOOPS = new Set(['ForStatement', 'WhileStatement', 'DoWhileStatement']);
const isDataOp = (n) => DATA.has(kind(n))
    || (kind(n) === 'DotExpression' && /^(system\.)?database\.(query|querywithbinds|countquery|getquerylocator|insert|update|upsert|delete)\(/i.test(n.getText()));
const calledName = (n) => {
    if (kind(n) === 'MethodCall') return kids(n)[0].getText().toLowerCase();
    // this.helper(...)
    if (kind(n) === 'DotExpression' && /^this\./i.test(n.getText())) return n.getText().slice(5).split('(')[0].toLowerCase();
    return null;
};

const shownName = (n) => (kind(n) === 'MethodCall' ? kids(n)[0].getText() : n.getText().slice(5).split('(')[0]);

// Returns [{ level, id, line, msg }], or null when the file cannot be parsed.
export function checkApexTree(raw, file) {
    let tree;
    let failed = false;
    try {
        const parser = ApexParserFactory.createParser(raw);
        parser.removeErrorListeners();
        parser.addErrorListener({ syntaxError: () => { failed = true; }, reportAmbiguity() {}, reportAttemptingFullContext() {}, reportContextSensitivity() {} });
        tree = file.endsWith('.trigger') ? parser.triggerUnit() : parser.compilationUnit();
    } catch { return null; }
    if (failed) return null;

    const methods = [];
    visit(tree, (n) => {
        if (kind(n) !== 'MethodDeclaration') return;
        const id = kids(n).find((c) => kind(c) === 'Id');
        if (id) methods.push([id.getText().toLowerCase(), n]);
    });
    const withData = new Set();
    for (let changed = true; changed;) {
        changed = false;
        for (const [name, node] of methods) {
            if (withData.has(name)) continue;
            let hit = false;
            visit(node, (n) => { if (isDataOp(n) || withData.has(calledName(n))) hit = true; });
            if (hit) { withData.add(name); changed = true; }
        }
    }

    const batchExempt = /@isTest/i.test(raw) || path.basename(file) === 'NegoptimBatch.cls';
    const found = [];
    const seen = new Set();
    const add = (level, id, node, msg) => {
        const line = node.start?.line || 1;
        if (!seen.has(`${id}:${line}`)) { seen.add(`${id}:${line}`); found.push({ level, id, line, msg }); }
    };
    visit(tree, (n, inLoop) => {
        const k = kind(n);
        if (k === 'TypeName' && kids(n)[0].getText().toLowerCase() === 'double') {
            add('ERROR', 'apx-dec', n, 'Double is not approved: Decimal with setScale(n, RoundingMode) or Math.round()');
        }
        if (!batchExempt && k === 'DotExpression' && /^(system\.)?database\.executebatch\(/i.test(n.getText())) {
            add('ERROR', 'apx-batch', n, 'launch batches with NegoptimBatch.executeBatch(name, params, size)');
        }
        if (inLoop) {
            if (isDataOp(n)) add('ERROR', 'apx-limits', n, 'SOQL or DML inside a loop: collect ids, query or write once outside the loop');
            else if (withData.has(calledName(n))) add('WARN', 'apx-limits', n, `${shownName(n)}() runs SOQL or DML and is called inside a loop: check that it does not do so for every item`);
        }
        const p = parentOf(n);
        return p && LOOPS.has(kind(p)) && k === 'Statement' ? true : undefined; // the loop body, not what is iterated
    }, false);
    return found;
}
