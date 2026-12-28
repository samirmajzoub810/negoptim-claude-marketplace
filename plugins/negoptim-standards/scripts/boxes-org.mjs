// Which boxes with figures a screen for this org uses: the ones of the negOptim Toolkit, or our own (ui-kpi).
// Usage: node boxes-org.mjs <org alias>      Read-only (skill negoptim-toolkit).
// The code of the package is hidden. The standard layout came together with the setting iconName1, and Salesforce refuses a
// page with a setting that the component does not have: a check-only deployment (nothing is saved) tells which one it is.
// That check runs on Developer Edition orgs only: on other orgs a validation needs the approval of the developer.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const org = process.argv[2];
if (!org || !/^[\w.@+-]+$/.test(org)) { console.log('Usage: node boxes-org.mjs <org alias>'); process.exit(1); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'negoptim-boxes-'));
const say = (choice, why) => console.log(`Boxes: ${choice}. ${why}`);
function sf(args, cwd = dir) {
    const r = spawnSync(`sf ${args} --json -o "${org}"`, { shell: true, cwd, encoding: 'utf8', timeout: 120000, maxBuffer: 5e7 });
    try { return JSON.parse(r.stdout.slice(r.stdout.indexOf('{'))); } catch { return null; }
}
function query(soql, tooling) {
    fs.writeFileSync(path.join(dir, 'q.soql'), soql); // through a file: quotes in a command line break the CLI in some Windows shells
    const out = sf(`data query${tooling ? ' -t' : ''} --file "${path.join(dir, 'q.soql')}"`);
    return out && !out.status ? out.result.records : null;
}
function hasLayout() {
    const pages = path.join(dir, 'force-app', 'main', 'default', 'flexipages');
    fs.mkdirSync(pages, { recursive: true });
    fs.writeFileSync(path.join(dir, 'sfdx-project.json'), '{"packageDirectories":[{"path":"force-app","default":true}],"sourceApiVersion":"65.0"}');
    fs.writeFileSync(path.join(pages, 'NegoptimBoxCheck.flexipage-meta.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<FlexiPage xmlns="http://soap.sforce.com/2006/04/metadata">
    <flexiPageRegions><itemInstances><componentInstance>
        <componentInstanceProperties><name>iconName1</name><value>utility:cart</value></componentInstanceProperties>
        <componentName>nToolkit:indicatorsBox</componentName><identifier>box</identifier>
    </componentInstance></itemInstances><name>main</name><type>Region</type></flexiPageRegions>
    <masterLabel>NegoptimBoxCheck</masterLabel>
    <template><name>flexipage:defaultAppHomeTemplate</name></template>
    <type>AppPage</type>
</FlexiPage>
`);
    const out = sf('project deploy start --dry-run -d force-app'), result = out?.result;
    if (result?.status === 'Succeeded') return true;
    return /Invalid property \[iconName1\]/.test(JSON.stringify(result?.details?.componentFailures || '')) ? false : null;
}
try {
    const packages = query('SELECT SubscriberPackage.NamespacePrefix, SubscriberPackageVersion.MajorVersion, SubscriberPackageVersion.MinorVersion, SubscriberPackageVersion.PatchVersion FROM InstalledSubscriberPackage', true);
    const v = packages?.find((p) => p.SubscriberPackage?.NamespacePrefix === 'nToolkit')?.SubscriberPackageVersion;
    const name = v && `${v.MajorVersion}.${v.MinorVersion}.${v.PatchVersion}`;
    if (!packages) say('CUSTOM', 'The org gave no answer, so it is not known whether it has the negOptim Toolkit. Use ui-kpi and say it in the summary.');
    else if (!v) say('CUSTOM', 'The negOptim Toolkit is not installed. Use ui-kpi.');
    // checked on real orgs on 2026-12-28: 0.10.2 has the older layout
    else if (v.MajorVersion === 0 && (v.MinorVersion < 10 || (v.MinorVersion === 10 && v.PatchVersion <= 2))) say('CUSTOM', `The negOptim Toolkit is installed (${name}), but its indicatorsBox has the older layout. Use ui-kpi.`);
    else {
        const o = query('SELECT OrganizationType, IsSandbox FROM Organization')?.[0];
        const layout = o?.OrganizationType === 'Developer Edition' && o.IsSandbox === false ? hasLayout() : null;
        if (layout) say('TOOLKIT', `The negOptim Toolkit (${name}) has the standard layout. Use nToolkit-indicators-box for number, currency and percent fields of a record, and ui-kpi for everything else.`);
        else if (layout === false) say('CUSTOM', `The negOptim Toolkit is installed (${name}), but its indicatorsBox has the older layout. Use ui-kpi.`);
        else say('CUSTOM', `The negOptim Toolkit is installed (${name}), but its layout could not be checked in this org. Use ui-kpi, say it in the summary, and offer the Toolkit box if the user knows that it has the standard layout.`);
    }
} finally {
    // on Windows the Salesforce CLI can hold the folder for a moment after it answered: the answer counts, not the cleaning up
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 }); } catch { /* the system empties its temporary folder */ }
}
