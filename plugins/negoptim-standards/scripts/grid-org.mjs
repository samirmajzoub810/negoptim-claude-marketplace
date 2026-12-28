// What the target org has for grid settings, in one read-only call (skill negoptim-grid-settings, section 3).
// Usage: node grid-org.mjs <org alias> [template or object name]
// Without a name: version and templates. With one: the matching templates; a single match also with its settings.
// An org can hold negOptim as a package (names start with Negoptim__) or as source code (no prefix).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [org, name = ''] = process.argv.slice(2);
if (!org || !/^[\w.@+-]+$/.test(org) || !/^\w*$/.test(name)) { console.log('Usage: node grid-org.mjs <org alias> [template or object name]'); process.exit(1); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'negoptim-grid-'));
// the query goes through a file: quotes in a command line break the Salesforce CLI launcher in some Windows shells
function query(soql, tooling) {
    const file = path.join(dir, 'q.soql');
    fs.writeFileSync(file, soql);
    const r = spawnSync(`sf data query --json${tooling ? ' -t' : ''} -o "${org}" --file "${file}"`, { shell: true, encoding: 'utf8', timeout: 90000, maxBuffer: 5e7 });
    try {
        const out = JSON.parse(r.stdout.slice(r.stdout.indexOf('{')));
        return out.status ? { error: String(out.message).trim().split('\n').pop().slice(0, 200) } : { records: out.result.records };
    } catch { return { error: 'the Salesforce CLI gave no answer' }; }
}
let p = 'Negoptim__';
try {
    const packages = query('SELECT SubscriberPackage.NamespacePrefix, SubscriberPackageVersion.MajorVersion, SubscriberPackageVersion.MinorVersion FROM InstalledSubscriberPackage', true);
    const core = packages.records?.find((x) => x.SubscriberPackage?.NamespacePrefix === 'Negoptim')?.SubscriberPackageVersion;
    if (packages.error) console.log(`negOptim Core: UNKNOWN (${packages.error}). Redraw: ask the user for the version.`);
    else if (!core) {
        // no version number here: the code of the grid itself tells whether a redraw works
        const code = query("SELECT FilePath, Source FROM LightningComponentResource WHERE LightningComponentBundle.DeveloperName = 'gridSettingsPlugin' AND LightningComponentBundle.NamespacePrefix = null AND FilePath LIKE '%gridSettingsPlugin.js'", true);
        const js = code.records?.[0]?.Source;
        if (code.error) console.log(`negOptim Core: not installed as a package. Grid Settings as source code: UNKNOWN (${code.error}).`);
        else if (js === undefined) console.log('negOptim Core: not installed, and no Grid Settings source code in this org. No Grid Settings table is possible here: tell the user.');
        else {
            p = '';
            const redraw = /\bdisplayedFields\b/.test(js) && /\bthis\.records\b/.test(js);
            console.log(`negOptim Core: not a package, this org holds the source code (no version number). Redraw: ${redraw ? 'YES' : 'NO, its gridSettingsPlugin has no displayedFields and records: use the tag'}.`);
            console.log('Names in this org have no prefix: import from c/gridSettingsPlugin, tag <c-grid-settings-plugin>, templates Grid_Settings__mdt with Columns__c, Filters__c..., file customMetadata/Grid_Settings.<Name>.md-meta.xml.');
        }
    }
    else {
        const v = core.MajorVersion * 1000 + core.MinorVersion;
        console.log(`negOptim Core: ${core.MajorVersion}.${core.MinorVersion}. Redraw: ${v >= 2077 ? 'YES' : v <= 2073 ? 'NO, it crashes: use the tag' : 'NOT VERIFIED for this version: use the tag'}.`);
    }
    const found = query(`SELECT DeveloperName, MasterLabel, ${p}Object_Name__c FROM ${p}Grid_Settings__mdt ORDER BY ${p}Object_Name__c, DeveloperName`);
    const objectOf = (r) => r[`${p}Object_Name__c`];
    if (found.error) { console.log(`Templates: UNKNOWN (${found.error})`); process.exit(0); }
    const exact = found.records.filter((r) => r.DeveloperName.toLowerCase() === name.toLowerCase());
    const list = exact.length ? exact : found.records.filter((r) => [r.DeveloperName, objectOf(r)].some((x) => String(x).toLowerCase().includes(name.toLowerCase())));
    console.log(`Templates${name ? ` for "${name}"` : ''}: ${list.length || 'none'}`);
    for (const r of list) console.log(`- ${r.DeveloperName} (${objectOf(r)})${r.MasterLabel !== r.DeveloperName ? ` "${r.MasterLabel}"` : ''}`);
    if (name && list.length === 1) {
        const one = query(`SELECT ${p}Type__c, ${p}Columns__c, ${p}Filters__c, ${p}Grid_Configuration__c FROM ${p}Grid_Settings__mdt WHERE DeveloperName = '${list[0].DeveloperName}'`).records?.[0];
        for (const k of ['Type', 'Columns', 'Filters', 'Grid_Configuration']) console.log(`${k}: ${one?.[`${p}${k}__c`] ?? '(empty)'}`);
    }
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
