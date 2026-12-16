// Apex structure rules checked on the syntax tree, so letter case, spacing, comments and strings do not matter:
//   apx-dec    the Double type (not the DisplayType.Double value)
//   apx-batch  Database.executeBatch outside test classes and NegoptimBatch
//   apx-limits SOQL or DML in a loop body (error), or a call there to a method of the same file that runs one (warning:
//              the method may only do it under a condition)
//   sq-sec     a USER_MODE query outside a try block that catches QueryException (not in test classes)
//   apx-crud   Database.insert/update/upsert without NegoptimHelper.checkFLS earlier in the method (not in test classes,
//              not for AccessLevel.SYSTEM_MODE)
//   apx-ctor   constructors not written one after another, before the other methods of their class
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
// checkFls: NegoptimHelper.checkFLS exists in this project (not when negOptim is an installed managed package, where it is not global)
export function checkApexTree(raw, file, { checkFls = false } = {}) {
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

    const isTest = /@isTest/i.test(raw);
    const batchExempt = isTest || path.basename(file) === 'NegoptimBatch.cls';
    const flsExempt = path.basename(file) === 'NegoptimHelper.cls';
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
        if (!isTest && isUserModeQuery(n) && !insideQueryTry(n)) {
            add('ERROR', 'sq-sec', n, 'a USER_MODE query goes inside try { … } catch (QueryException qe) { NegoptimHelper.getInaccessibleFields(qe); }');
        }
        if (checkFls && !isTest && !flsExempt && isCheckedDml(n) && !flsCheckedBefore(n)) {
            add('ERROR', 'apx-crud', n, 'check FLS first: if (NegoptimHelper.checkFLS(AccessType.CREATABLE|UPDATABLE|UPSERTABLE, rows)) { Database.… }');
        }
        if (k === 'ClassBody') checkConstructorOrder(n, add);
        const p = parentOf(n);
        return p && LOOPS.has(kind(p)) && k === 'Statement' ? true : undefined; // the loop body, not what is iterated
    }, false);
    return found;
}

// ---- data access security (sq-sec, apx-crud) ----
// getText() joins the tokens without spaces: "[SELECTIdFROMAccountWITHUSER_MODE]"
const isUserModeQuery = (n) => (kind(n) === 'SoqlLiteral' && /WITHUSER_MODE/i.test(n.getText()))
    || (kind(n) === 'DotExpression' && /^(system\.)?database\.(query|querywithbinds|countquery)\(/i.test(n.getText()) && /accesslevel\.user_mode/i.test(n.getText()));
// The query sits in the try block (not a catch or finally block) of a try statement that catches QueryException.
function insideQueryTry(n) {
    for (let child = n, a = parentOf(n); a; child = a, a = parentOf(a)) {
        if (kind(a) !== 'TryStatement' || kids(a)[1] !== child) continue;
        if (kids(a).some((c) => kind(c) === 'CatchClause' && kids(c).some((q) => kind(q) === 'QualifiedName' && /^(system\.)?queryexception$/i.test(q.getText())))) return true;
    }
    return false;
}
const isCheckedDml = (n) => kind(n) === 'DotExpression' && /^(system\.)?database\.(insert|update|upsert)\(/i.test(n.getText()) && !/accesslevel\.system_mode/i.test(n.getText());
// NegoptimHelper.checkFLS is called in the same method (or constructor) before the DML: in the if condition around it, or earlier.
function flsCheckedBefore(n) {
    let m = parentOf(n);
    while (m && !['MethodDeclaration', 'ConstructorDeclaration'].includes(kind(m))) m = parentOf(m);
    if (!m) return false;
    let seen = false;
    visit(m, (x) => {
        if (!seen && kind(x) === 'DotExpression' && /^negoptimhelper\.checkfls\(/i.test(x.getText()) && (x.start?.start ?? 0) < (n.start?.start ?? 0)) seen = true;
    });
    return seen;
}

// ---- class layout (apx-ctor): properties and variables, then every constructor one after another, then the rest ----
function checkConstructorOrder(body, add) {
    const members = kids(body).filter((c) => kind(c) === 'ClassBodyDeclaration').map((c) => {
        const decl = kids(c).find((d) => kind(d) === 'MemberDeclaration');
        const inner = decl ? kids(decl)[0] : null;
        return { node: c, k: inner ? kind(inner) : 'Other' };
    });
    const ctors = members.map((m, i) => (m.k === 'ConstructorDeclaration' ? i : -1)).filter((i) => i >= 0);
    if (!ctors.length) return;
    const firstMethod = members.findIndex((m) => m.k === 'MethodDeclaration');
    for (const i of ctors) {
        if (firstMethod >= 0 && firstMethod < i) { add('ERROR', 'apx-ctor', members[i].node, 'constructors come first, one after another, right after the properties and variables, before any method'); return; }
    }
    for (let i = ctors[0]; i <= ctors[ctors.length - 1]; i++) {
        if (members[i].k !== 'ConstructorDeclaration') { add('ERROR', 'apx-ctor', members[ctors.find((c) => c > i)].node, 'write the constructors one after another, with nothing in between'); return; }
    }
}

// ---- constructs a file uses (for the undecided-syntax log, see undecided.mjs) ----
// Names that every Apex file uses and that never need a decision.
export const BASICS = ['string', 'integer', 'long', 'decimal', 'boolean', 'date', 'datetime', 'time', 'id', 'blob', 'object', 'sobject', 'void',
    'list', 'set', 'map', 'math', 'system', 'database', 'json', 'test', 'exception', 'type', 'schema', 'userinfo', 'label', 'trigger', 'apexpages',
    'aurahandledexception', 'queryexception', 'dmlexception', 'aggregateresult', 'auraenabled', 'istest', 'testvisible', 'invocablemethod', 'invocablevariable'];
const RARE_STATEMENTS = new Set(['RunAsStatement', 'DoWhileStatement', 'MergeStatement', 'UndeleteStatement']);

// Annotations, platform types and platform classes used in the file, as [{ kind, name, line }]; null when the file cannot be parsed.
// A name declared in the file, a project class (projectNames, lower case) and custom objects or fields (__c) are not platform names.
export function listConstructs(raw, file, projectNames = new Set()) {
    let tree;
    let failed = false;
    try {
        const parser = ApexParserFactory.createParser(raw);
        parser.removeErrorListeners();
        parser.addErrorListener({ syntaxError: () => { failed = true; }, reportAmbiguity() {}, reportAttemptingFullContext() {}, reportContextSensitivity() {} });
        tree = file.endsWith('.trigger') ? parser.triggerUnit() : parser.compilationUnit();
    } catch { return null; }
    if (failed) return null;
    const local = new Set();
    visit(tree, (n) => {
        const k = kind(n);
        if (['VariableDeclarator', 'FormalParameter', 'ClassDeclaration', 'InterfaceDeclaration', 'EnumDeclaration', 'PropertyDeclaration', 'EnhancedForControl', 'CatchClause'].includes(k)) {
            for (const c of kids(n)) if (kind(c) === 'Id') local.add(c.getText().toLowerCase());
        }
    });
    const isPlatform = (name) => !local.has(name.toLowerCase()) && !projectNames.has(name.toLowerCase()) && !/__\w+$/.test(name) && /^[A-Z]/.test(name);
    const out = [];
    visit(tree, (n) => {
        const k = kind(n), line = n.start?.line || 1;
        if (k === 'Annotation') out.push({ kind: 'annotation', name: '@' + kids(n)[1].getText(), line });
        else if (k === 'TypeName') { const name = kids(n)[0].getText(); if (isPlatform(name)) out.push({ kind: 'type', name, line }); }
        else if (k === 'DotExpression') { const r = kids(n)[0]; const name = r.getText().replace(/\.class$/i, ''); if (kind(r) === 'PrimaryExpression' && isPlatform(name)) out.push({ kind: 'class', name, line }); }
        else if (RARE_STATEMENTS.has(k)) out.push({ kind: 'statement', name: k.replace('Statement', '').replace(/^RunAs$/, 'System.runAs'), line });
    });
    return out;
}

// Class, interface and enum names a file declares (lower case), including inner ones. Other files may use them by name.
export function declaredNames(raw, file) {
    let tree;
    let failed = false;
    try {
        const parser = ApexParserFactory.createParser(raw);
        parser.removeErrorListeners();
        parser.addErrorListener({ syntaxError: () => { failed = true; }, reportAmbiguity() {}, reportAttemptingFullContext() {}, reportContextSensitivity() {} });
        tree = file.endsWith('.trigger') ? parser.triggerUnit() : parser.compilationUnit();
    } catch { return []; }
    if (failed) return [];
    const out = [];
    visit(tree, (n) => { if (['ClassDeclaration', 'InterfaceDeclaration', 'EnumDeclaration'].includes(kind(n))) for (const c of kids(n)) if (kind(c) === 'Id') out.push(c.getText().toLowerCase()); });
    return out;
}
