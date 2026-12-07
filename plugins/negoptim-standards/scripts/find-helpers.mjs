#!/usr/bin/env node
// Reports which negOptim helpers exist in this project and in the default org, so the agent reuses them instead of guessing.
// Usage: node find-helpers.mjs [project root] [--org alias]
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const args = process.argv.slice(2);
const orgIdx = args.indexOf('--org');
const org = orgIdx >= 0 ? args.splice(orgIdx, 2)[1] : null;
const root = path.resolve(args[0] || '.');
const APEX = ['NegoptimHelper', 'NegoptimBatch', 'BatchFactory'];
const LWC = ['appHelper'];

const local = [];
const walk = (d) => {
    for (const f of fs.existsSync(d) ? fs.readdirSync(d) : []) {
        if (f === 'node_modules' || f.startsWith('.')) continue;
        const p = path.join(d, f);
        if (fs.statSync(p).isDirectory()) { if (f === 'lwc' || LWC.includes(f) || !/staticresources/.test(p)) walk(p); }
        else if (APEX.some((n) => f === `${n}.cls`)) local.push(`Apex ${f.replace('.cls', '')} (project: ${path.relative(root, p)})`);
        else if (LWC.some((n) => f === `${n}.js`)) local.push(`LWC c/${f.replace('.js', '')} (project: ${path.relative(root, p)})`);
    }
};
walk(root);

const query = (soql, tooling) => {
    const cmd = `sf data query ${tooling ? '--use-tooling-api ' : ''}-q "${soql}" --json${org ? ` -o ${org}` : ''}`;
    const r = spawnSync(cmd, { shell: true, encoding: 'utf8', cwd: root, maxBuffer: 20e6, timeout: 120000 });
    try { const j = JSON.parse(r.stdout.slice(r.stdout.indexOf('{'))); return j.status === 0 ? j.result.records : null; } catch { return null; }
};
const inOrg = [];
const apex = query(`SELECT Name, NamespacePrefix FROM ApexClass WHERE Name IN ('${APEX.join("','")}')`, false);
const lwc = query(`SELECT DeveloperName, NamespacePrefix FROM LightningComponentBundle WHERE DeveloperName IN ('${LWC.join("','")}')`, true);
for (const r of apex || []) inOrg.push(r.NamespacePrefix ? `Apex ${r.NamespacePrefix}.${r.Name} (managed package: only global members are visible)` : `Apex ${r.Name} (org, unmanaged)`);
for (const r of lwc || []) inOrg.push(r.NamespacePrefix ? `LWC ${r.NamespacePrefix}/${r.DeveloperName} (managed, not importable as c/${r.DeveloperName})` : `LWC c/${r.DeveloperName} (org, unmanaged, importable)`);

console.log('negOptim helpers found:');
for (const l of [...local, ...inOrg]) console.log(`  - ${l}`);
if (apex === null || lwc === null) console.log('  (org not checked: no default org or the sf CLI query failed; pass --org <alias>)');
const missing = [...APEX, ...LWC.map((n) => `c/${n}`)].filter((n) => ![...local, ...inOrg].some((l) => l.includes(n.replace('c/', ''))));
if (missing.length) console.log(`Not found: ${missing.join(', ')}. Say so in your summary; do not invent replacements.`);
