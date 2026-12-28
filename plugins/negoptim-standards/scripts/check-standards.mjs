#!/usr/bin/env node
/**
 * negOptim standards checker (decision snapshot 2026-12-17).
 * Usage: node standards/check-standards.mjs [--root dir] [--config file] [--diff base-ref] [--log file] <file or folder> [...]
 * Prints ERROR / WARN lines with the decision id and the approved alternative. Exit code 1 when an ERROR is found.
 * --diff origin/main: report only lines added or modified since the merge base with that ref (pull request checks).
 * --changed: report only the lines the gate checks (changed since the session's starting commit, or since HEAD).
 * Per-rule switches: "rules": { "<decision id>": "off" | "warn" | "error" } in .negoptim-standards.json (or --config).
 * Lexical checks only: they find common violations fast; they do not prove compliance.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const findings = [];
const add = (level, id, file, line, msg) => findings.push({ level, id, file, line, msg });

function walk(p, out) {
    const st = fs.statSync(p);
    if (st.isDirectory()) {
        for (const f of fs.readdirSync(p)) {
            if (f === 'node_modules' || f.startsWith('.')) continue;
            walk(path.join(p, f), out);
        }
    } else out.push(p);
}

const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/\/\/[^\n]*/g, (m) => ' '.repeat(m.length));
const lineOf = (src, idx) => src.slice(0, idx).split('\n').length;
function each(re, src, fn) {
    const r = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
    let m;
    while ((m = r.exec(src))) { fn(m); if (m[0] === '') r.lastIndex++; }
}


// ---- extra rules: [level, decision id, regex, message] ----
const APEX_RULES = [
    ['ERROR', 'apx-ann', /@(NamespaceAccessible|Deprecated)\b/, '@NamespaceAccessible / @Deprecated are not approved'],
    ['ERROR', 'apx-oop', /\bimplements\b[^{]*\b(System\.)?Callable\b/, 'System.Callable is not approved'],
    ['ERROR', 'apx-inner', /\bclass\s+\w+DTO\b/, 'DTO classes are not approved: inner <Purpose>Wrapper class'],
    ['ERROR', 'apx-async', /\bDatabase\.(getCursor|Cursor)\b/, 'Apex Cursor is not approved'],
    ['ERROR', 'apx-batch', /\bDatabase\.executeBatch\s*\(/, 'launch batches with NegoptimBatch.executeBatch(name, params, size)'],
    ['ERROR', 'as-batchops', /\bDatabase\.RaisesPlatformEvents\b/, 'Database.RaisesPlatformEvents is not approved'],
    ['ERROR', 'int-retry', /\bEventBus\.RetryableException\b/, 'retry patterns are not approved'],
    ['ERROR', 'apx-restin', /@RestResource\b/, 'Apex REST is not approved: Invocable Apex or platform events'],
    ['ERROR', 'int-xml', /\bXmlStream(Writer|Reader)\b|\bwebservice\s+static\b/, 'XmlStream / SOAP web services are not approved: Dom.Document'],
    ['ERROR', 'int-files', /multipart\/form-data/, 'multipart form-data is not approved: ContentVersion'],
    ['ERROR', 'sq-config', /\b\w+__mdt\.getInstance\s*\(/, '__mdt.getInstance() is not approved: getAll() or SOQL'],
    ['ERROR', 'sq-search', /\[\s*FIND\b|\bSearch\.(query|find)\b/, 'SOSL is not approved: SOQL LIKE'],
    ['ERROR', 'sq-order', /\bFOR\s+UPDATE\b/, 'FOR UPDATE is not approved'],
    ['ERROR', 'apx-trigger', /\bTriggerHandler\b|\bTriggerAction\b/, 'trigger frameworks are not approved: Trg_<Object>_Handler'],
    ['ERROR', 'apx-callout', /\bExternalService\./, 'External Services are not approved: Http/HttpRequest or a callout service class'],
    ['ERROR', 'apx-dec', /\bDouble\b/, 'Double is not approved: Decimal with setScale(n, RoundingMode) or Math.round()'],
    ['ERROR', 'apx-limits', /\bLimits\.get\w+\s*\(/, 'Limits.get* checks are not approved: design for bulk (Set<Id> + Map)'],
    ['ERROR', 'apx-names', /for\s*\(\s*[\w.<>, ]+\s+(rec|obj)\s*:/, 'loop variable: item for the outer loop, the object name for inner loops (not rec/obj)'],
    ['ERROR', 'as-sched', /System\.schedule\s*\([^,]+,\s*'/, 'keep the cron expression in a named constant'],
    ['ERROR', 'dml-partial', /^\s*Database\.(insert|update|upsert|delete)\s*\([^;]*\bfalse\b[^;]*\)\s*;/m, 'partial-success results are ignored: loop over the SaveResult list'],
    ['ERROR', 'trg-hname', /\bvoid\s+On(Before|After)(Insert|Update|Delete|Undelete)\w*\s*\(/, 'handler methods are onBeforeInsert / onAfterUpdate (lowerCamel)'],
    ['ERROR', 'apx-crud', /Security\.stripInaccessible/, 'stripInaccessible is not approved: WITH USER_MODE / AccessLevel.USER_MODE'],
    ['ERROR', 'sq-sec', /\bFROM\s+\w+__c\b[^\]]*\bWITH\s+SYSTEM_MODE/i, 'WITH SYSTEM_MODE only for system objects that permission sets cannot grant']
];
// the text patterns the syntax tree replaces
const TREE_PATTERNS = ['bDouble', 'Database\\.executeBatch'];
// not there in a repository copy made by an older plugin version: the text patterns are then used
const apexAst = await import(new URL('./apex-ast.mjs', import.meta.url)).catch(() => null);
const JS_RULES = [
    ['ERROR', 'lwj-modules', /CloseActionScreenEvent/, 'CloseActionScreenEvent is not approved'],
    ['ERROR', 'lwj-event', /\b(bubbles|composed)\s*:\s*true/, 'bubbles/composed events are not approved'],
    ['ERROR', 'lwj-adapters', /lightning\/graphql/, 'GraphQL wire is not approved'],
    ['ERROR', 'lwh-dyn', /\.innerHTML\s*=/, 'innerHTML is not approved'],
    ['ERROR', 'lwh-dyn', /static\s+renderMode\s*=/, 'light DOM is not approved']
];
const applyRules = (list, file, src) => { for (const [level, id, re, msg] of list) each(re, src, (m) => add(level, id, file, lineOf(src, m.index), msg)); };

function checkPaths(file, raw) {
    const f = file.replace(/\\/g, '/');
    const base = f.split('/').pop().split('.')[0];
    const custom = base.replace(/__(c|mdt|e)$/, '');
    const isCustom = /__(c|mdt|e)$/.test(base);
    const bad = (id, msg) => add('ERROR', id, file, 1, msg);
    if (/\/aura\//.test(f) && /\.(cmp|app|evt)$/.test(f)) bad('vfa-aura', 'Aura is not approved for new UI: use LWC');
    if (/\/lwc\//.test(f) && f.endsWith('.ts')) bad('lwj-ts', 'TypeScript is not approved: JavaScript');
    if (f.endsWith('.object-meta.xml') && isCustom && custom.includes('_')) bad(base.endsWith('__mdt') ? 'cfg-cmdt' : 'obj-name', `${base}: PascalCase without underscores`);
    if (f.endsWith('.field-meta.xml')) {
        if (isCustom && custom.includes('_')) bad('fld-name', `field ${base}: PascalCase without underscores`);
        if (/<type>MasterDetail<\/type>/.test(raw)) bad('fld-reltype', 'master-detail is not approved: Lookup');
        if (/<type>Summary<\/type>/.test(raw)) bad('fld-calc', 'roll-up summary is not approved: formula or Apex');
        if (/<deleteConstraint>Restrict<\/deleteConstraint>/.test(raw)) bad('fld-rel', 'Restrict is not approved: SetNull');
        if (!/<description>/.test(raw) && isCustom) add('WARN', 'fld-doc', file, 1, `field ${base} has no description`);
    }
    if (f.endsWith('.sharingRules-meta.xml')) add('WARN', 'dml-share', file, 1, 'sharing rules are not the approved option: Apex managed sharing (__Share)');
    if (f.endsWith('.field-meta.xml') && isCustom) {
        const label = (/<label>([^<]+)<\/label>/.exec(raw) || [])[1];
        if (label && label.split(/\s+/).some((w) => /^[a-z]/.test(w) && !['of', 'and', 'or', 'by', 'to', 'in', 'on', 'for', 'the', 'a', 'an', 'per', 'vs', 'with'].includes(w))) add('ERROR', 'fld-label', file, 1, `field label "${label}": Title Case`);
    }
    if (f.endsWith('.permissionset-meta.xml') && !/^[A-Z][A-Za-z0-9]*$/.test(base)) bad('cfg-ps', `permission set ${base}: PascalCase`);
    if (/\.(flexipage|globalValueSet)-meta\.xml$/.test(f) && base.includes('_')) bad('cfg-names', `${base}: PascalCase without underscores`);
    if (f.endsWith('.recordType-meta.xml') && base.includes('_')) bad('obj-misc', `record type ${base}: PascalCase`);
    if (f.endsWith('.fieldSet-meta.xml') && !base.startsWith('FS_')) bad('obj-misc', `field set ${base}: FS_ prefix`);
    if (f.endsWith('.flow-meta.xml')) {
        if (/<actionType>externalService<\/actionType>/.test(raw)) bad('apx-callout', 'Flow HTTP callouts are not approved: Apex callout');
        if (/<recordCreates>[\s\S]*?<object>\w+__e<\/object>/.test(raw)) bad('as-pe-pub', 'publishing platform events from Flow is not approved: EventBus.publish() in Apex');
        if (/<processType>Flow<\/processType>/.test(raw) && !base.startsWith('SCREEN_')) bad('flw-name', 'screen flows start with SCREEN_');
        if (/<processType>Workflow<\/processType>/.test(raw)) bad('flw-type', 'Process Builder is not approved');
        if (/<triggerType>(Scheduled|PlatformEvent)<\/triggerType>/.test(raw)) bad('flw-type', 'scheduled / platform-event flows are not approved');
        if (/<runInMode>SystemModeWithoutSharing<\/runInMode>/.test(raw)) bad('flw-mode', 'system context without sharing is not approved');
    }
}


function checkLoops(file, src) {
    const head = /\b(for|while)\s*\(/g;
    let m;
    while ((m = head.exec(src))) {
        let i = src.indexOf(')', m.index), depth = 0;
        for (let p = m.index + m[0].length - 1; p < src.length; p++) { if (src[p] === '(') depth++; else if (src[p] === ')' && --depth === 0) { i = p; break; } }
        if (/^\s*\[\s*SELECT/i.test(src.slice(m.index, i))) continue; // SOQL-for loop is reported by apx-loop
        const open = src.indexOf('{', i);
        if (open < 0 || src.slice(i + 1, open).trim()) continue;
        let d = 0, close = open;
        for (let p = open; p < src.length; p++) { if (src[p] === '{') d++; else if (src[p] === '}' && --d === 0) { close = p; break; } }
        const body = src.slice(open, close);
        const hit = /\[\s*SELECT\b|\bDatabase\.(query|queryWithBinds|insert|update|upsert|delete)\s*\(|^\s*(insert|update|upsert|delete)\s+\w/im.exec(body);
        if (hit) add('ERROR', 'apx-limits', file, lineOf(src, open + hit.index), 'SOQL or DML inside a loop: collect ids, query or write once outside the loop');
    }
}

// [apx-crud] NegoptimHelper.checkFLS can be required only where the project has it in its own source (negOptim itself).
// Where negOptim is an installed managed package, checkFLS is not global and cannot be called, so the rule does not apply.
let flsHelper = null;
function hasFlsHelper() {
    if (flsHelper === null) {
        const sfdx = path.join(root, 'sfdx-project.json');
        const dirs = fs.existsSync(sfdx) ? JSON.parse(fs.readFileSync(sfdx, 'utf8')).packageDirectories.map((p) => path.join(root, p.path)) : [root];
        const all = [];
        for (const d of dirs) if (fs.existsSync(d)) walk(d, all);
        flsHelper = all.some((f) => path.basename(f) === 'NegoptimHelper.cls' && /\bstatic\s+\w+\s+checkFLS\s*\(/.test(fs.readFileSync(f, 'utf8')));
    }
    return flsHelper;
}

// Requests Claude wrote for the Tech Lead when an approved alternative cannot be used, one per heading
// "## <decision id> · <file>" in negoptim-exception-requests.md. Until the Tech Lead decides, the finding is shown but does not block.
// Since v1.15: rows of negoptim-review/undecided.md with Type "rule cannot be followed", a Rule id, a File and a Status that
// is not banned / alternative added. The headings of the older negoptim-exception-requests.md are still read.
function pendingRequests() {
    const out = [];
    const table = path.join(root, 'negoptim-review', 'undecided.md');
    if (fs.existsSync(table)) {
        for (const line of fs.readFileSync(table, 'utf8').split(/\r?\n/)) {
            if (!/^\s*\|/.test(line)) continue;
            const c = line.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((x) => x.trim());
            if (c.length < 9 || !/cannot|violat/i.test(c[2]) || /banned|alternative/i.test(c[8])) continue;
            const id = (/[a-z]{2,4}-[\w-]+/.exec(c[3]) || [])[0];
            const file = (/[^\s`:]+\.[\w-]+(?:\.xml)?/.exec(c[4].replace(/`/g, '')) || [])[0];
            if (id && file) out.push({ id, file: file.replace(/\\/g, '/') });
        }
    }
    const p = path.join(root, 'negoptim-exception-requests.md');
    if (fs.existsSync(p)) each(/^#{2,3}\s+`?([a-z]{2,4}-[\w-]+)`?\s+(?:·|\||-|—)\s+`?([^\s`]+?)`?(?=\s|$)/m, fs.readFileSync(p, 'utf8'), (m) => out.push({ id: m[1], file: m[2].replace(/\\/g, '/') }));
    return out;
}

function checkApex(file, raw) {
    const name = path.basename(file).replace(/\.(cls|trigger)$/, '');
    const isTrigger = file.endsWith('.trigger');
    const src = stripComments(raw);
    const isTest = /@isTest/i.test(raw);
    if (!/^\s*\/\*\*[\s\S]*?@author[\s\S]*?@description[\s\S]*?\*\//.test(raw)) {
        add('ERROR', 'apx-doc', file, 1, 'file must start with the header /** @author … @date … @description … **/');
    }
    each(/\/\*(?!\*)/, raw, (m) => add('WARN', 'apx-doc', file, lineOf(raw, m.index), '/* */ block comment: use /** */ ApexDoc or //'));
    // structure rules: on the syntax tree when possible (apex-ast.mjs), else with the text patterns
    const tree = apexAst?.checkApexTree(raw, file, { checkFls: hasFlsHelper() }) ?? null;
    if (tree) for (const f of tree) add(f.level, f.id, file, f.line, f.msg);
    else checkLoops(file, src);
    if (undecided) for (const c of apexAst.listConstructs(raw, file, projectSet) || []) {
        if (!knownSyntax.has(c.name.toLowerCase())) add('INFO', 'undecided', file, c.line, undecided.describe(c));
    }
    applyRules(APEX_RULES.filter(([, id, re]) => !(tree && TREE_PATTERNS.some((p) => re.source.includes(p)))).filter(([, id, re]) => !(isTest && id === 'apx-batch') && !(name === 'NegoptimBatch' && id === 'apx-batch') && !(isTest && id === 'dml-partial')), file, src);
    // a method, not a wrapper property (those may be @AuraEnabled without static)
    each(/@AuraEnabled\b(?:\s*\([^)]*\))?\s+(?:public|global)\s+(?!static\b)[\w.<>,\s]+?\s\w+\s*\(/i, src, (m) => add('ERROR', 'apx-aura', file, lineOf(src, m.index), '@AuraEnabled methods are static'));
    if (!isTest && /\bDatabase\.Batchable\b/.test(src) && !/\bBatchFactory\b/.test(src)) add('ERROR', 'apx-batch', file, 1, 'batches also implement BatchFactory');
    if (isTrigger && /\bon\s+\w+ChangeEvent\b/.test(src)) add('ERROR', 'as-cdc', file, 1, 'change event triggers are not approved');
    if (/implements\s+[^{]*\bQueueable\b/.test(src) && /System\.enqueueJob/.test(src)) add('ERROR', 'as-queue', file, 1, 'Queueable chaining is not approved');
    each(/\bSystem\.Label\./, src, (m) => add('ERROR', 'apx-label', file, lineOf(src, m.index), 'System.Label.X is not approved: use Label.X'));
    each(/\binherited\s+sharing\b/, src, (m) => add('ERROR', 'apx-share', file, lineOf(src, m.index), 'inherited sharing is not approved: declare with sharing or without sharing'));
    if (!isTrigger && !isTest) {
        const decl = /^\s*(?:public|global|private)?\s*(?:virtual\s+|abstract\s+)?(with sharing|without sharing)?\s*class\s+(\w+)/m.exec(src);
        if (decl && !decl[1] && !/\b(with|without) sharing\s+class\s+/.test(src.slice(0, decl.index + decl[0].length))) {
            add('ERROR', 'apx-share', file, lineOf(src, decl.index), `class ${decl[2]} must declare with sharing or without sharing`);
        }
    }
    each(/\binterface\s+(I[A-Z]\w*)/, src, (m) => add('ERROR', 'apx-itype', file, lineOf(src, m.index), `interface ${m[1]}: no I prefix`));
    if (/Ctrl$/.test(name) && (name.length - 4 + 'Controller'.length) <= 40) {
        add('ERROR', 'apx-cname', file, 1, `${name}: use the Controller suffix; Ctrl only when <Name>Controller exceeds 40 characters`);
    }
    if (!isTrigger && /^[A-Z][a-zA-Z0-9]*_/.test(name) && !/^Trg_\w+_Handler$/.test(name) && !isTest) {
        add('ERROR', 'apx-cstyle', file, 1, `${name}: class names are PascalCase without underscores (only Trg_<Object>_Handler)`);
    }
    each(/\b(?:public|private|global|protected)\s+(?:static\s+|override\s+|virtual\s+|abstract\s+)*[\w<>,.\s\[\]]+?\s+([A-Za-z_]\w*)\s*\(/, src, (m) => {
        const method = m[1];
        if (method === name || ['if', 'for', 'while', 'switch', 'catch', 'new', 'return'].includes(method)) return;
        if (isTest && TEST_METHOD_NAME.test(method)) return; // case1_validateInvoice is the approved test method name
        if (/^[A-Z]/.test(method) || method.includes('_')) {
            add('ERROR', 'apx-mname', file, lineOf(src, m.index), `method ${method}: lowerCamelCase starting with a verb`);
        }
        if (/\bBoolean\s+\w+\s*\($/.test(m[0]) && !/^(is|has|can)[A-Z]/.test(method)) {
            add('WARN', 'apx-mbool', file, lineOf(src, m.index), `Boolean method ${method}: start with is/has/can`);
        }
    });
    each(/for\s*\([^;:)]*:\s*\[\s*SELECT/i, src, (m) => add('ERROR', 'apx-loop', file, lineOf(src, m.index), 'SOQL-for loop is not approved: query into a list first'));
    each(/\.size\(\)\s*(?:(?:>|!=|==)\s*0|>=\s*1|<\s*1|<=\s*0)(?!\d)/, src, (m) => add('ERROR', 'apx-null', file, lineOf(src, m.index), 'size() comparisons are not approved: isEmpty() / !isEmpty() (after a != null check when the collection can be null)'));
    // an exception of another class (Datatable.WrongSObjectFieldException): throw this class's own <Domain>Exception
    each(/\bthrow\s+new\s+(\w+)\.(\w*Exception)\s*\(/, src, (m) => {
        if (!/^system$/i.test(m[1]) && m[1] !== name) add('ERROR', 'apx-itype', file, lineOf(src, m.index), `${m[1]}.${m[2]} belongs to another class: throw this class's own <Domain>Exception (public class InvoiceServiceException extends Exception {}) or AuraHandledException at an @AuraEnabled boundary`);
    });
    if (isTest) checkTestClass(file, raw, src);
    each(/\bCache\.(Org|Session)\b/, src, (m) => add('ERROR', 'apx-static', file, lineOf(src, m.index), 'Platform Cache is not approved: use a private static map cache'));
    each(/\bFeatureManagement\.checkPermission\b/, src, (m) => add('ERROR', 'apx-perm', file, lineOf(src, m.index), 'FeatureManagement checks are not approved: UserInfo checks or permission-set access'));
    each(/\bUserInfo\.getSessionId\(\)/, src, (m) => add('ERROR', 'apx-session', file, lineOf(src, m.index), 'UserInfo.getSessionId() is not approved: NegoptimHelper.getSessionId()'));
    each(/\bJSON(Generator|Parser)\b/, src, (m) => add('ERROR', 'apx-json', file, lineOf(src, m.index), 'JSONGenerator/JSONParser are not approved'));
    each(/\b(System\.Finalizer|attachFinalizer)\b/, src, (m) => add('ERROR', 'as-queue', file, lineOf(src, m.index), 'Transaction Finalizer is not approved'));
    each(/WITH\s+SECURITY_ENFORCED|Security\.stripInaccessible/i, src, (m) => add('ERROR', 'sq-sec', file, lineOf(src, m.index), 'use WITH USER_MODE / AccessLevel.USER_MODE'));
    each(/FIELDS\s*\(\s*ALL\s*\)/i, src, (m) => add('ERROR', 'sq-fields', file, lineOf(src, m.index), 'FIELDS(ALL) is not approved: list the fields'));
    each(/\]\s*\[\s*0\s*\]/, src, (m) => add('ERROR', 'sq-result', file, lineOf(src, m.index), '[0] on a query is not approved: LIMIT 1 into a list or single SObject'));
    each(/\[\s*SELECT\b/i, src, (m) => {
        let depth = 0, i = m.index;
        for (; i < src.length; i++) { if (src[i] === '[') depth++; else if (src[i] === ']' && --depth === 0) break; }
        const q = src.slice(m.index, i);
        if (!/WITH\s+(USER_MODE|SYSTEM_MODE)/i.test(q)) {
            add('ERROR', 'sq-sec', file, lineOf(src, m.index), 'static SOQL without WITH USER_MODE (WITH SYSTEM_MODE only for system objects)');
        }
    });
    each(/Database\.(query|queryWithBinds|countQuery|getQueryLocator)\s*\(([^;]*)\)\s*;/, src, (m) => {
        if (m[1] !== 'getQueryLocator' && !/AccessLevel\.(USER_MODE|SYSTEM_MODE)/.test(m[2])) {
            add('ERROR', 'sq-sec', file, lineOf(src, m.index), `Database.${m[1]} without AccessLevel.USER_MODE`);
        }
    });
    if (!isTest) {
        each(/^\s*(insert|update|upsert|delete|undelete)\s+[\w.()]+\s*;/m, src, (m) => add('ERROR', 'dml-style', file, lineOf(src, m.index), `${m[1]} statement in a production class: use Database.${m[1]}(rows[, false], AccessLevel.USER_MODE)`));
    }
    if (isTrigger) {
        if (!/^Trg_\w+$/.test(name)) add('ERROR', 'apx-trigger', file, 1, `trigger ${name}: name it Trg_<Object>`);
        if (!/NegoptimHelper\.isTriggerDisabled\(\s*'Trg_/.test(src)) add('ERROR', 'apx-tguard', file, 1, "first statement: if (NegoptimHelper.isTriggerDisabled('Trg_<Object>')) return;");
        each(/switch\s+on\s+Trigger\.operationType/i, src, (m) => add('ERROR', 'trg-ctx', file, lineOf(src, m.index), 'route with Trigger.isBefore / isInsert …'));
    } else if (!/Trg_\w+_Handler$/.test(name)) {
        each(/\bTrigger\.(new|old|newMap|oldMap)\b/, src, (m) => add('WARN', 'trg-args', file, lineOf(src, m.index), 'handlers receive Trigger context as parameters'));
    }
}

// Test classes [apx-tcls, apx-share, apx-testm]: @isTest private class with no sharing keyword; every test method is named
// case<N>_<camelCase> and has a /** description of the case and the expected result */ right above it.
const TEST_METHOD_NAME = /^case\d+_[a-z][A-Za-z0-9]*$/;
function checkTestClass(file, raw, src) {
    each(/\b(with|without)\s+sharing\b/, src, (m) => add('ERROR', 'apx-share', file, lineOf(src, m.index), 'test classes declare no sharing keyword: @isTest private class <Name>Test'));
    const decl = /^\s*(?:(public|global|private)\s+)?(?:(?:with|without)\s+sharing\s+)?(?:virtual\s+|abstract\s+)?class\s+(\w+)/m.exec(src);
    const callable = decl && decl[2] === 'TestDataFactory' && decl[1] === 'public'; // the test classes call it
    if (decl && ((decl[1] !== 'private' && !callable) || !/@isTest\s*(?:\([^)]*\))?\s*$/i.test(src.slice(0, decl.index)))) {
        add('ERROR', 'apx-tcls', file, lineOf(src, decl.index + decl[0].search(/\S/)), 'test classes are declared @isTest private class <Name>Test');
    }
    each(/@isTest\s*(?:\([^)]*\))?\s+(?:(?:public|private)\s+)?static\s+void\s+(\w+)\s*\(|\bstatic\s+testMethod\s+void\s+(\w+)\s*\(/i, src, (m) => {
        const method = m[1] || m[2], line = lineOf(src, m.index);
        if (!TEST_METHOD_NAME.test(method)) add('ERROR', 'apx-testm', file, line, `test method ${method}: name it case<N>_<camelCase> (case1_validateInvoice)`);
        if (!raw.slice(0, m.index).trimEnd().endsWith('*/')) add('ERROR', 'apx-testm', file, line, `test method ${method}: put /** <the case and the expected result> **/ right above it`);
    });
    // Testing decisions of the 2026-12-17 snapshot: the options the Tech Lead did not adopt
    each(/\bSystem\.assert(?:Equals|NotEquals)?\s*\(/, src, (m) => add('ERROR', 'apx-assert', file, lineOf(src, m.index), 'System.assert* is not approved: Assert.areEqual / isTrue / isNotNull / fail with a message'));
    each(/\bSeeAllData\s*=\s*true\b/i, src, (m) => add('ERROR', 'apx-tcov', file, lineOf(src, m.index), 'SeeAllData=true is not approved: create the records with TestDataFactory'));
    each(/\bTest\.getEventBus\s*\(\s*\)\s*\.\s*deliver\s*\(/, src, (m) => add('ERROR', 'tst-async', file, lineOf(src, m.index), 'Test.getEventBus().deliver() is not approved: Test.startTest() / Test.stopTest()'));
    each(/\bSystem\.StubProvider\b|\bimplements\s+[^{]*\bStubProvider\b|\bTest\.createStub\s*\(/, src, (m) => add('ERROR', 'apx-calltest', file, lineOf(src, m.index), 'the Stub API is not approved: HttpCalloutMock (Test.setMock) or Test.isRunningTest()'));
}

// CSS & SLDS decisions (2026-12-17 snapshot): everything is approved except camelCase/snake_case class names, em units,
// double-dash SLDS modifiers and Font Awesome. greyBg is the class of the approved negOptim loader.
const CSS_CLASS_OK = new Set(['greyBg']);
function checkLwcCss(file, raw) {
    const src = raw.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
    // selectors: the text before each "{" that is not an at-rule
    each(/(^|[{};])([^{};]*)(?=\{)/, src, (m) => {
        const sel = m[2];
        if (/^\s*@/.test(sel)) return;
        const start = m.index + m[1].length;
        each(/\.(-?[A-Za-z_][\w-]*)/, sel, (c) => {
            const name = c[1];
            if (/^slds-/.test(name) || CSS_CLASS_OK.has(name) || !/[A-Z_]/.test(name)) return;
            add('ERROR', 'css-class', file, lineOf(src, start + c.index), `class .${name}: CSS class names are kebab-case (.header-row)`);
        });
    });
    each(/(?<![\w.-])\d*\.?\d+em\b/, src, (m) => add('ERROR', 'css-unit', file, lineOf(src, m.index), `${m[0]}: em is not approved: px, % or rem`));
    checkSldsShared(file, src);
}
function checkSldsShared(file, src) {
    each(/(?<![\w-])slds-[a-z0-9_-]*?[a-z0-9]--[a-z]/, src, (m) => add('ERROR', 'slds-mod', file, lineOf(src, m.index), 'double-dash SLDS modifiers are not approved: single underscore (slds-button_brand)'));
    each(/font-?awesome|\bfa[srlbd]?\s+fa-[a-z]/i, src, (m) => add('ERROR', 'slds-icons', file, lineOf(src, m.index), 'Font Awesome is not approved: lightning-icon, <img> or inline SVG'));
}

function checkLwcJs(file, raw) {
    checkGridRedraw(file, raw);
    const src = stripComments(raw);
    const isProps = path.basename(file) === 'properties.js';
    applyRules(JS_RULES, file, src);
    each(/\bawait\b|\basync\s+(?:function|\w+\s*\(|\()/, src, (m) => add('ERROR', 'lwj-async', file, lineOf(src, m.index), 'async/await is not approved: use .then().catch()'));
    each(/\bvar\s+\w/, src, (m) => add('ERROR', 'lwj-decl', file, lineOf(src, m.index), 'var is not approved: const / let'));
    each(/\bfunction\b/, src, (m) => add('ERROR', 'lwj-func', file, lineOf(src, m.index), 'function keyword is not approved: class method or arrow function'));
    each(/console\.(log|debug|info)/, src, (m) => add('ERROR', 'lwj-err', file, lineOf(src, m.index), 'console.log is not approved: showNotification from c/appHelper'));
    each(/ShowToastEvent|lightning\/toast|lightning\/platformShowToastEvent/, src, (m) => add('ERROR', 'lwj-err', file, lineOf(src, m.index), 'toasts go through showNotification from c/appHelper'));
    each(/refreshApex|lightning\/uiGraphQLApi/, src, (m) => add('ERROR', 'lwj-adapters', file, lineOf(src, m.index), 'refreshApex / GraphQL wire are not approved'));
    each(/\bthis\.(\w+)\s*=\s*this\.\1\.bind\(\s*this\s*\)/, src, (m) => add('WARN', 'lwj-life', file, lineOf(src, m.index), `the component crashes in Lightning debug mode: a method cannot be replaced. Declare an arrow field: ${m[1]} = (event) => { … }`));
    each(/lightning\/messageService/, src, (m) => add('ERROR', 'lwj-event', file, lineOf(src, m.index), 'Lightning Message Service is not approved: CustomEvent or pubsub'));
    each(/LightningModal/, src, (m) => add('ERROR', 'lwh-modal', file, lineOf(src, m.index), 'LightningModal is not approved'));
    each(/@salesforce\/client\/formFactor/, src, (m) => add('ERROR', 'lwj-i18n', file, lineOf(src, m.index), 'formFactor module is not approved'));
    each(/\bwindow\.open\s*\(/, src, (m) => add('ERROR', 'lwj-global', file, lineOf(src, m.index), "window.open is not approved: create an <a> element (href, target = '_blank'), append it, click() it and remove it"));
    // packaged schema imports drop the namespace from the variable name: Template_OBJECT, SendEmailWhenPrinting__c
    each(/\bimport\s+(\w+)\s+from\s+['"]@salesforce\/schema\/([^'"]+)['"]/, src, (m) => {
        const spaces = m[2].split('.').map((s) => (/^([A-Za-z][A-Za-z0-9]*)__[A-Za-z]\w*__[a-z]+$/.exec(s) || [])[1]).filter(Boolean);
        if (spaces.some((ns) => m[1].startsWith(`${ns}__`))) add('ERROR', 'lwc-properties', file, lineOf(src, m.index), `import ${m[1]}: leave the package prefix out of the variable name (import Template_OBJECT from '@salesforce/schema/nTemplate__Template__c')`);
    });
    checkGetterOrder(file, src);
    // wired functions (not wired properties) are named get<Object><What>
    each(/@wire\s*\((?:[^()]|\([^()]*\))*\)\s*(\w+)\s*\(/, src, (m) => { if (!/^get[A-Z]/.test(m[1])) add('WARN', 'lwj-wirefn', file, lineOf(src, m.index + m[0].lastIndexOf(m[1])), `wired function ${m[1]}: name it get<Object><What> (getInvoiceRecord)`); });
    // npm-style libraries: a plain name, an own scope or a .js file. c/, lightning/ and @salesforce/ modules are fine
    each(/^\s*import\s[^;]*?from\s+['"]((?!lwc['"]|\.)(?:[\w.-]+|@(?!salesforce\/|lwc\/)[^'"]+))['"]/m, src, (m) => add('ERROR', 'lwj-res', file, lineOf(src, m.index + m[0].indexOf('import')), `${m[1]}: libraries are loaded with loadScript from a static resource, not imported`));
    each(/^\s*(?:import|export)[^\n]*"[^"\n]*"/m, raw, (m) => add('WARN', 'lwj-fmt', file, lineOf(raw, m.index), 'use single quotes'));
    each(/^ {2}(?! )\S/m, raw, (m) => add('WARN', 'lwj-fmt', file, lineOf(raw, m.index), 'indent with 4 spaces'));
    if (!isProps) {
        each(/from\s+['"]@salesforce\/(label|schema)\//, src, (m) => add('ERROR', 'lwc-properties', file, lineOf(src, m.index), 'labels and schema imports belong in properties.js'));
        each(/\bon[A-Z]\w*\s*\([^)]*\)\s*\{/, src, (m) => add('WARN', 'lwj-name', file, lineOf(src, m.index), 'event handlers are named handleXxx'));
        if (/\b(loading|isBusy|spinner)\s*=\s*(true|false)/.test(src) && !/\bisLoading\b/.test(src)) {
            add('ERROR', 'lwc-loading', file, 1, 'the loading flag is named isLoading (@track isLoading = true)');
        }
    } else {
        if (/\bexport\s*\{[^}]*\bLabels\b/.test(src)) add('ERROR', 'lwc-properties', file, 1, 'export the label object as labels (camelCase)');
    }
}

// Getters (and their setters) are written together, right before the first @wire [cx LWC structure].
function checkGetterOrder(file, src) {
    const wire = /^[ \t]*@wire\s*\(/m.exec(src);
    if (!wire) return;
    const accessor = /^[ \t]*(?:@api\s+)?(?:static\s+)?(?:get|set)\s+\w+\s*\([^)]*\)\s*\{/gm;
    const blockEnd = (open) => { let d = 0; for (let p = open; p < src.length; p++) { if (src[p] === '{') d++; else if (src[p] === '}' && --d === 0) return p + 1; } return src.length; };
    const found = [];
    let m;
    while ((m = accessor.exec(src))) found.push({ start: m.index, end: blockEnd(m.index + m[0].length - 1) });
    if (!found.length) return;
    const after = found.find((a) => a.start > wire.index);
    if (after) { add('ERROR', 'lwc-getters', file, lineOf(src, after.start + src.slice(after.start).search(/\S/)), 'getters go together right before the first @wire'); return; }
    // between the first getter and the first @wire there are only getters and setters
    let p = found[0].start;
    for (const a of found) {
        if (src.slice(p, a.start).trim()) break;
        p = a.end;
    }
    if (src.slice(p, wire.index).trim()) add('ERROR', 'lwc-getters', file, lineOf(src, p + src.slice(p).search(/\S/)), 'getters go together right before the first @wire: move this member out of the getters or below the @wire methods');
}

// The properties of gridSettingsPlugin (its @api). LWC ignores an unknown one in silence, so only a check can tell.
const GRID_OPTIONS = ['template-name', 'record-id', 'is-read-only', 'allow-filter', 'show-sub-total', 'display-show-hide-columns', 'allow-export', 'allow-open-record', 'name-as-url', 'show-currency',
    'show-currency-as-symbol', 'use-record-iso-currency', 'number-fixed-columns', 'cmp-height', 'include-in-list-view', 'display-new-button', 'display-new-inline-button', 'label-new-inline-button', 'display-clone-button',
    'allow-delete', 'allow-import', 'enable-mass-update', 'partial-save', 'display-list-view-actions', 'quick-actions', 'refresh-view-after-save', 'save-success-message', 'filter-on-none-displayed-fields', 'plugin-icon'];
function checkGridSettings(file, raw) {
    const src = raw.replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, ' '));
    // a ui-table beside it is another table of the screen; one without that class imitates the grid
    for (const m of src.matchAll(/<(?:c|negoptim)-grid-settings-plugin\b((?:"[^"]*"|\{[^}]*\}|[^>"{])*)>/gi)) {
        const names = [...m[1].matchAll(/([\w:-]+)(?:\s*=\s*(?:"[^"]*"|\{[^}]*\}))?/g)].map((a) => a[1].toLowerCase());
        const wrong = names.filter((n) => !GRID_OPTIONS.includes(n) && !/^(class|style|key|slot|id|title|hidden|data-.*|aria-.*|lwc:.*|for:.*|if:.*)$/.test(n));
        const line = lineOf(src, m.index);
        if (wrong.length) add('ERROR', 'lwh-grid', file, line, `gridSettingsPlugin has no ${wrong.join(', ')}: it is ignored in silence. The component loads its records, columns, styles, decimals and picklists itself and sends no event. Options: ${GRID_OPTIONS.join(', ')}`);
        if (!names.includes('template-name')) add('ERROR', 'lwh-grid', file, line, 'gridSettingsPlugin shows nothing without template-name, the name of the Grid Settings template');
        if ([...src.matchAll(/<table\b([^>]*)>/gi)].some((t) => !/\bui-table\b/.test(t[1]))) add('WARN', 'lwh-grid', file, line, 'the same component has its own <table>: gridSettingsPlugin draws the whole table, with its filters and totals. Remove the own table unless it shows something else');
    }
}
// a component that redraws a grid settings template (negoptim-grid-settings, section 4)
const GRID_IMPORT = /import\s+(\w+)\s+from\s+['"](?:c|Negoptim)\/gridSettingsPlugin['"]/;
function extendsGrid(dir) {
    try { return GRID_IMPORT.test(fs.readFileSync(path.join(dir, `${path.basename(dir)}.js`), 'utf8')); } catch { return false; }
}
function checkGridRedraw(file, raw) {
    const base = GRID_IMPORT.exec(raw)?.[1];
    if (!base || !new RegExp(`extends\\s+${base}\\b`).test(raw)) return;
    const at = raw.search(/\bconnectedCallback\s*\(\s*\)\s*\{/);
    if (at >= 0 && !/super\.connectedCallback\(\)/.test(raw)) add('ERROR', 'lwh-grid', file, lineOf(raw, at), 'connectedCallback replaces the one of gridSettingsPlugin: call super.connectedCallback() after setting templateName, or nothing is loaded');
    const cur = /\bisCurrency\b(?!\s*\|\|)/.exec(raw);
    if (cur && !/amount\w*fields/i.test(raw)) add('WARN', 'ui-format', file, lineOf(raw, cur.index), 'isCurrency is false when an amount is a number field, as most amounts of negOptim are: the currency sign is then missing. List such fields (AMOUNT_FIELDS in properties.js) and use formatPrice for them. If every amount here is a real Currency field, leave it and say so');
    for (const m of raw.matchAll(/this\.(displayedFields|records)(?=\s*\.)/g)) add('WARN', 'lwh-grid', file, lineOf(raw, m.index), `this.${m[1]} does not exist before negOptim Core 2.77 and is empty while loading: (this.${m[1]} || []), and check the version of the org`);
}
// Boxes of the negOptim Toolkit (skill negoptim-toolkit)
function checkToolkitBoxes(file, raw) {
    const src = raw.replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, ' '));
    for (const m of src.matchAll(/<ntoolkit-indicators-box\b((?:"[^"]*"|\{[^}]*\}|[^>"{])*)>/gi)) {
        const line = lineOf(src, m.index);
        const hidden = [...m[1].matchAll(/\sfield([1-6])\s*=/g)].map((x) => x[1]).filter((n) => !new RegExp(`\\srender${n}(?![\\w-])`).test(m[1]));
        if (hidden.length) add('ERROR', 'ui-kpi', file, line, `indicatorsBox does not show ${hidden.map((n) => `field${n}`).join(', ')}: add ${hidden.map((n) => `render${n}`).join(', ')}`);
    }
    each(/<ntoolkit-aggregate-boxes\b/i, src, (m) => add('WARN', 'ui-kpi', file, lineOf(src, m.index), 'aggregateBoxes sends its query from the browser: count in own Apex in user mode, and show it in ui-kpi'));
}
function checkLwcHtml(file, raw) {
    checkToolkitBoxes(file, raw);
    each(/<lightning-spinner\b/, raw, (m) => add('ERROR', 'lwc-loading', file, lineOf(raw, m.index), 'use the negOptim loader (negoptim-lwc assets/negoptimLoader.html and .css), not lightning-spinner'));
    each(/\bif:(true|false)=/, raw, (m) => add('ERROR', 'lwh-cond', file, lineOf(raw, m.index), 'use lwc:if / lwc:elseif / lwc:else'));
    each(/\biterator:\w+=/, raw, (m) => add('ERROR', 'lwh-loop', file, lineOf(raw, m.index), 'use for:each'));
    checkGridSettings(file, raw);
    each(/<lightning-datatable\b/, raw, (m) => add('ERROR', 'lwh-base', file, lineOf(raw, m.index), 'lightning-datatable is not approved: <table class="slds-table …"> with for:each'));
    each(/lwc:dom="manual"/, raw, (m) => add('ERROR', 'lwh-dyn', file, lineOf(raw, m.index), 'lwc:dom="manual" is not approved'));
    each(/\s(label|title|alternative-text|placeholder|message-when-[\w-]+)="([^"{][^"]*[A-Za-z][^"]*)"/, raw, (m) => add('ERROR', 'lwh-text', file, lineOf(raw, m.index), `hard-coded ${m[1]}="${m[2].slice(0, 40)}": use {labels.LBL_Xxx}`));
    const body = raw.replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, ' '));
    each(/>([^<>]*[A-Za-z][^<>]*)</, body, (m) => {
        const text = m[1].replace(/\{[^}]*\}/g, '').replace(/&\w+;/g, '').trim();
        if (/[A-Za-z]{2,}/.test(text)) add('ERROR', 'lwh-text', file, lineOf(body, m.index), `hard-coded text "${text.slice(0, 40)}": use {labels.LBL_Xxx}`);
    });
}

function checkLwcBundle(dir) {
    if (/^negoptimUi(Base|Table|Form|Box|Helper)?$/.test(path.basename(dir))) return; // the shared UI kit
    const files = fs.readdirSync(dir);
    const name = path.basename(dir);
    if (!files.includes('properties.js') && files.some((f) => f.endsWith('.js') && !f.endsWith('.test.js'))) {
        add('WARN', 'lwc-properties', dir, 1, `bundle ${name} has no properties.js (labels, API names, constants)`);
    }
    if (!/^[a-z][a-zA-Z0-9]*$/.test(name)) add('ERROR', 'lwj-name', dir, 1, `component ${name}: lowerCamelCase`);
}

// Names so general that the org or another team probably has them already: deploying them replaces the text for everybody.
const GENERAL_LABEL = /^LBL_(All|Status|Total|Totals|Next|Previous|Reset|Apply|Save|Cancel|Delete|Edit|New|Close|Yes|No|OK|Ok|Error|Success|Warning|Info|Name|Date|Type|Page|Search|Filter|Filters|Refresh|Back|Confirm|Add|Remove|Export|Import|Open|View|Details|Actions?|Description|Title|Amount|Supplier|Suppliers|Invoice|Invoices|Product|Products|Loading|Select|None|Other|Comment|Reason|History)$/;
// The colors of new Grid Settings templates (skill negoptim-grid-settings, section 6)
const GRID_COLORS = new Set(['#007E75', '#FFFFFF', '#D9ECEA', '#005A54', '#C9E7C4', '#FDCFCB', '#F6E3B4', '#CFE0F5', '#DDD6F3', '#BFE7E3', '#F6D5E2', '#E5E7EB', '#181818', '#F2F8F7']);
function checkGridTemplate(file, raw) {
    for (const name of ['Columns', 'Filters', 'Grid_Configuration']) {
        const m = new RegExp(`<field>(?:\\w+__)?${name}__c</field>\\s*<value[^>]*>([\\s\\S]*?)</value>`).exec(raw);
        if (!m || !m[1].trim()) continue;
        const line = lineOf(raw, m.index + m[0].lastIndexOf(m[1]));
        const text = m[1].replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
        try { JSON.parse(text); } catch { add('ERROR', 'lwh-grid', file, line, `${name} of the template is not valid JSON: the grid does not load`); continue; }
        const other = [...new Set((text.match(/#[0-9a-f]{6}\b|#[0-9a-f]{3}\b/gi) || []).map((c) => c.toUpperCase()).map((c) => (c.length === 4 ? `#${[...c.slice(1)].map((x) => x + x).join('')}` : c)))].filter((c) => !GRID_COLORS.has(c));
        if (other.length) add('WARN', 'ui-color', file, line, `${other.slice(0, 6).join(', ')} in the template: not a color of the ULiT templates (negoptim-grid-settings, section 6). Keep it only if the user asked for it`);
    }
}

function checkXml(file, raw) {
    if (/Grid_Settings\.[^\\/]+\.md-meta\.xml$/.test(file)) checkGridTemplate(file, raw);
    if (file.endsWith('.labels-meta.xml')) {
        each(/<fullName>([^<]+)<\/fullName>/, raw, (m) => {
            if (GENERAL_LABEL.test(m[1])) add('WARN', 'cfg-label', file, lineOf(raw, m.index), `label ${m[1]}: such a general name probably exists already in the org or in negOptim (@salesforce/label/Negoptim.${m[1]}). Reuse that one. Deploying this one replaces its text on every screen that uses it`);
            if (!/^(LBL|MSG)_/.test(m[1])) add('ERROR', 'cfg-label', file, lineOf(raw, m.index), `label ${m[1]}: prefix LBL_ (UI text) or MSG_ (messages)`);
        });
    }
    each(/<apiVersion>(\d+)\.\d<\/apiVersion>/, raw, (m) => {
        if (Number(m[1]) < 67) add('WARN', 'cfg-api', file, lineOf(raw, m.index), `apiVersion ${m[1]}: new files use 67.0`);
    });
    if (file.endsWith('.flow-meta.xml')) {
        if (!/<description>/.test(raw)) add('ERROR', 'flw-doc', file, 1, 'flows need a description');
        if (/<recordLookups>|<recordCreates>|<recordUpdates>|<actionCalls>/.test(raw) && !/<faultConnector>/.test(raw)) add('ERROR', 'flw-fault', file, 1, 'data elements and actions need fault paths');
    }
}

// Lines added or modified since the merge base of <ref> and HEAD (pull request scope).
// Returns Map(absolute path -> Set of line numbers | 'all' for new files). Renamed files without edits have no lines.
function diffScope(root, ref, against = `${ref}...HEAD`) {
    const r = spawnSync('git', ['diff', '-U0', '--no-color', '--no-ext-diff', '--ignore-cr-at-eol', '--relative', '--src-prefix=a/', '--dst-prefix=b/', against],
        { cwd: root, encoding: 'utf8', maxBuffer: 500e6 });
    if (r.status !== 0) { console.error(`${ref}: git diff failed, so the changed lines are unknown. ${(r.stderr || r.error?.message || '').trim()}`); process.exit(2); }
    const out = new Map();
    let current = null, isNew = false;
    for (const line of r.stdout.split('\n')) {
        if (line.startsWith('diff --git ')) { current = null; isNew = false; }
        else if (line === '--- /dev/null') isNew = true;
        else if (line.startsWith('+++ ')) {
            current = line === '+++ /dev/null' ? null : path.resolve(root, line.slice(6));
            if (current) out.set(current, isNew ? 'all' : new Set());
        } else {
            const m = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
            if (m && current && out.get(current) !== 'all') {
                const start = Number(m[1]), count = m[2] === undefined ? 1 : Number(m[2]);
                for (let i = 0; i < count; i++) out.get(current).add(start + i);
            }
        }
    }
    return out;
}

// --changed: the lines the gate checks, i.e. changed since the session's starting commit. Next to scope.mjs (inside the plugin) the
// gate's own logic is used. Alone (the copy in a repository) it falls back to git: working tree against the recorded
// commit or HEAD, plus untracked files.
async function changedScope(root) {
    const dirs = fs.existsSync(path.join(root, 'sfdx-project.json'))
        ? JSON.parse(fs.readFileSync(path.join(root, 'sfdx-project.json'), 'utf8')).packageDirectories.map((p) => p.path) : ['force-app'];
    const scopeModule = await import(new URL('./scope.mjs', import.meta.url)).catch(() => null);
    if (scopeModule) {
        const s = scopeModule.computeScope(root, dirs);
        if (s.mode === 'none') { console.log(`--changed: ${s.note}`); process.exit(2); }
        return s.files;
    }
    const sessionPath = path.join(root, '.negoptim', 'session.json');
    const session = fs.existsSync(sessionPath) ? JSON.parse(fs.readFileSync(sessionPath, 'utf8')) : {};
    const head = spawnSync('git', ['rev-parse', '--verify', '-q', 'HEAD'], { cwd: root, encoding: 'utf8' }).stdout.trim();
    const base = session.baseline || head || '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
    const out = diffScope(root, '--changed', base);
    const untracked = spawnSync('git', ['ls-files', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8', maxBuffer: 200e6 }).stdout;
    for (const rel of untracked.split('\n').filter(Boolean)) out.set(path.resolve(root, rel), 'all');
    return out;
}

const argv = process.argv.slice(2);
const opt = (name) => { const i = argv.indexOf(name); if (i < 0) return null; return argv.splice(i, 2)[1]; };
const flag = (name) => { const i = argv.indexOf(name); if (i < 0) return false; argv.splice(i, 1); return true; };
const root = path.resolve(opt('--root') || '.');
const logFile = opt('--log');
const configFile = opt('--config');
const diffRef = opt('--diff');
const changedOnly = flag('--changed');
const writeBaseline = flag('--update-baseline');
const inputs = argv;
if (!inputs.length) {
    console.log('usage: node check-standards.mjs [--root dir] [--log file] [--config file] [--diff base-ref | --changed] [--update-baseline] <file or folder> [...]');
    process.exit(2);
}
if ((diffRef || changedOnly) && writeBaseline) { console.log('--diff / --changed and --update-baseline cannot be combined'); process.exit(2); }
if (diffRef && changedOnly) { console.log('use either --diff or --changed'); process.exit(2); }

// Per-rule switches set by the Tech Lead in .negoptim-standards.json: "rules": { "<decision id>": "off" | "warn" | "error" }.
// off = not reported; warn = reported, never blocks; error = blocks (also turns a WARN rule into an ERROR).
// An invalid file or value stops the check (fail closed). In CI, --config passes the target branch's copy.
const config = (() => {
    const p = configFile ? path.resolve(configFile) : path.join(root, '.negoptim-standards.json');
    if (!fs.existsSync(p)) return {};
    try { return JSON.parse(fs.readFileSync(p, 'utf8') || '{}'); } catch (e) { console.log(`${p} is not valid JSON, so the check cannot run: ${e.message}`); process.exit(2); }
})();
const ruleSwitches = config.rules || {};
// "ui-*" switches every rule of that family; a rule named by itself wins over its family
const switchOf = (id) => ruleSwitches[id] ?? ruleSwitches[`${id.split('-')[0]}-*`];
if (typeof ruleSwitches !== 'object' || Array.isArray(ruleSwitches)) { console.log('"rules" in .negoptim-standards.json must be an object: { "<decision id>": "off" | "warn" | "error" }'); process.exit(2); }
for (const [id, v] of Object.entries(ruleSwitches)) {
    if (!['off', 'warn', 'error'].includes(v)) { console.log(`"rules": "${id}": "${v}" is not valid: use "off", "warn" or "error"`); process.exit(2); }
}
const readUi = () => { try { return fs.readFileSync(fileURLToPath(new URL('./ui-checks.mjs', import.meta.url)), 'utf8'); } catch { return ''; } };
const knownIds = new Set(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').match(/'[a-z]{2,4}-[a-z0-9]+'/g).concat(readUi().match(/'ui-[a-z0-9]+'/g) || []).map((s) => s.slice(1, -1)));
const unknownSwitches = Object.keys(ruleSwitches).filter((id) => !knownIds.has(id) && !(id.endsWith('-*') && [...knownIds].some((k) => k.startsWith(id.slice(0, -1)))));

const changed = diffRef ? diffScope(root, diffRef) : changedOnly ? await changedScope(root) : null;
const files = [];
for (const p of inputs) { if (fs.existsSync(p)) walk(p, files); else if (!changed) add('ERROR', 'input', p, 0, 'path not found'); }
if (changed) {
    const keep = files.filter((f) => changed.has(path.resolve(f)));
    files.length = 0;
    files.push(...keep);
}
// Undecided syntax (INFO lines): only where the repository has .negoptim-known-syntax.json and the settings do not say "off".
const here = path.dirname(fileURLToPath(import.meta.url));
let undecided = null, knownSyntax = null, projectSet = new Set();
if (config.undecidedSyntax !== 'off' && fs.existsSync(path.join(root, '.negoptim-known-syntax.json')) && apexAst?.listConstructs) {
    undecided = await import(new URL('./undecided.mjs', import.meta.url)).catch(() => null);
    if (undecided) {
        const dirs = fs.existsSync(path.join(root, 'sfdx-project.json')) ? JSON.parse(fs.readFileSync(path.join(root, 'sfdx-project.json'), 'utf8')).packageDirectories.map((d) => d.path) : ['force-app'];
        knownSyntax = undecided.loadKnown(root, [path.join(here, '..', 'skills'), path.join(here, '..', '.claude', 'skills')].find((d) => fs.existsSync(d)));
        projectSet = undecided.projectNames(root, dirs);
    }
}
const kitCss = await import(new URL('./kit-css.mjs', import.meta.url)).catch(() => null);
const uiChecks = await import(new URL('./ui-checks.mjs', import.meta.url)).catch(() => null);
const bundles = new Set();
for (const f of files) {
    const raw = fs.readFileSync(f, 'utf8');
    const inLwc = /[\\/]lwc[\\/]/.test(f);
    if (/\.(cls|trigger)$/.test(f)) checkApex(f, raw);
    else if (inLwc && f.endsWith('.js') && !f.endsWith('.test.js')) { checkLwcJs(f, raw); bundles.add(path.dirname(f)); }
    else if (inLwc && f.endsWith('.html')) { checkLwcHtml(f, raw); checkSldsShared(f, raw.replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, ' '))); bundles.add(path.dirname(f)); }
    else if (inLwc && f.endsWith('.css')) checkLwcCss(f, raw);
    else if (f.endsWith('-meta.xml')) checkXml(f, raw);
    if (inLwc && /\.(html|css|js)$/.test(f) && !f.endsWith('.test.js')) kitCss?.checkImports(root, f, raw, (line, msg) => add('ERROR', 'css-kit', f, line, msg), (line, msg) => add('WARN', 'css-kit', f, line, msg));
    if (inLwc && /\.(html|css|js)$/.test(f) && !f.endsWith('.test.js')) uiChecks?.checkScreen(f, raw, (id, line, msg) => add('WARN', id, f, line, msg));
    checkPaths(f, raw);
}
for (const b of bundles) checkLwcBundle(b);

const rel = (f) => path.relative(root, path.resolve(f)).replace(/\\/g, '/');
const readJson = (name, fallback) => {
    const p = path.join(root, name);
    return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : fallback; // invalid JSON throws: fail closed
};
const lineText = (f) => { try { return fs.readFileSync(f.file, 'utf8').split('\n')[f.line - 1]?.trim() || ''; } catch { return ''; } };
const key = (f) => `${rel(f.file)}|${f.id}|${lineText(f)}`;

if (writeBaseline) {
    const keys = findings.filter((f) => f.level !== 'INFO').map(key);
    fs.writeFileSync(path.join(root, '.negoptim-baseline.json'), JSON.stringify(keys, null, 1));
    console.log(`baseline written: ${keys.length} existing findings will not block`);
    process.exit(0);
}
// --diff: only findings on lines changed since the merge base. A file-level finding (line 1) counts when line 1 changed
// or the file is new; a component-level finding (a folder) counts when a file in it is new.
const inDiff = (f) => {
    const abs = path.resolve(f.file);
    const v = changed.get(abs);
    if (v) return v === 'all' || v.has(f.line);
    return [...changed].some(([p, lines]) => lines === 'all' && p.startsWith(abs + path.sep));
};
let switchedOff = 0, outOfDiff = 0;
const scoped = findings.filter((f) => {
    if (changed && !inDiff(f)) { outOfDiff++; return false; }
    const s = switchOf(f.id);
    if (s === 'off') { switchedOff++; return false; }
    if (s === 'warn') f.level = 'WARN';
    if (s === 'error') f.level = 'ERROR';
    return true;
});
// each baseline entry hides one occurrence, so a new copy of an old violation still fails
const known = new Map();
for (const k of readJson('.negoptim-baseline.json', [])) known.set(k, (known.get(k) || 0) + 1);
const exceptions = readJson('.negoptim-exceptions.json', []);
const pending = pendingRequests();
let baselined = 0, excepted = 0, pendingCount = 0;
const active = scoped.filter((f) => {
    const k = key(f);
    if (known.get(k) > 0) { known.set(k, known.get(k) - 1); baselined++; return false; }
    if (exceptions.some((e) => e.approvedBy && e.reason && e.id === f.id && e.file === rel(f.file))) { excepted++; return false; }
    const isPending = (p) => { const q = p.file.replace(/^\.?\//, ''), r = rel(f.file); return p.id === f.id && (r === q || r.endsWith('/' + q)); };
    if (f.level === 'ERROR' && pending.some(isPending)) {
        f.level = 'WARN'; f.msg += ' [pending Tech Lead decision, see negoptim-review/undecided.md: does not block]'; pendingCount++;
    }
    return true;
}).filter((f, i, all) => f.level !== 'INFO' || !changed || all.findIndex((g) => g.level === 'INFO' && g.file === f.file && g.msg === f.msg) === i);
const errors = active.filter((f) => f.level === 'ERROR');
const notes = active.filter((f) => f.level === 'INFO');
for (const f of active) console.log(`${f.level} [${f.id}] ${f.file}:${f.line} ${f.msg}`);
for (const id of unknownSwitches) console.log(`NOTE "rules" in .negoptim-standards.json names "${id}", which this checker does not have: check the spelling`);
// said at the end of Claude's own check, so that it reaches the summary
const tables = logFile ? [] : files.filter((f) => f.endsWith('.html') && /\bui-table\b/.test(fs.readFileSync(f, 'utf8')) && !extendsGrid(path.dirname(f))).map((f) => path.basename(f, '.html'));
if (tables.length) console.log(`NOTE tables of ${tables.join(', ')}: default ULiT style, not grid settings. Write it in your summary, so that the developer can ask for grid settings`);
const extra = [switchedOff && `${switchedOff} switched off`, changed && `${outOfDiff} outside the changed lines`].filter(Boolean).map((s) => `, ${s}`).join('');
console.log(`\n${files.length} files checked: ${errors.length} errors, ${active.length - errors.length - notes.length} warnings${notes.length ? `, ${notes.length} undecided` : ''}, ${baselined} in baseline, ${excepted} approved exceptions${pendingCount ? `, ${pendingCount} pending Tech Lead decision` : ''}${extra}`);
if (logFile) {
    fs.mkdirSync(path.dirname(path.resolve(logFile)), { recursive: true });
    fs.appendFileSync(logFile, JSON.stringify({ at: new Date().toISOString(), files: files.length, errors: errors.length, baselined, excepted, switchedOff,
        diff: diffRef || (changedOnly ? 'changed' : undefined), outOfDiff: changed ? outOfDiff : undefined,
        findings: active.map((f) => ({ ...f, file: rel(f.file) })) }) + '\n');
}
process.exit(errors.length ? 1 : 0);
