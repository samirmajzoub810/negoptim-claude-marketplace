#!/usr/bin/env node
// Development orgs that the developer approves once on this machine. Started only by a person, through the commands
// /negoptim-standards:approve-org, :remove-org and :list-orgs; the gate refuses it when Claude runs it.
import fs from 'node:fs';
import path from 'node:path';
import { lookUpOrg, readApprovals, approvalsFile, LET_APPROVED_DEVELOPMENT_ORGS_THROUGH } from './org-guard.mjs';

const [action, ...rest] = process.argv.slice(2);
const target = rest.join(' ').trim() || null;
const say = (text) => { console.log(text); process.exit(0); };
const save = (orgs) => {
    fs.mkdirSync(path.dirname(approvalsFile()), { recursive: true });
    fs.writeFileSync(approvalsFile(), JSON.stringify({ note: 'Written by /negoptim-standards:approve-org. Only development orgs, by org ID.', orgs }, null, 1) + '\n');
};
const approved = readApprovals();

if (action === 'list') {
    const rows = Object.entries(approved);
    say(rows.length ? `Development orgs approved on this machine:\n${rows.map(([id, o]) => `- ${o.name} (${id}), since ${o.at}`).join('\n')}` : 'No org is approved on this machine.');
}
if (action !== 'approve' && action !== 'remove') say('Use approve, remove or list.');
if (target && /\s/.test(target)) say('Give one org: its alias or user name.');

if (action === 'remove') {
    // by the saved name or ID, so an org that no longer answers can be removed too
    const id = Object.keys(approved).find((k) => k === target || approved[k].name === target) || lookUpOrg(target, process.cwd()).id;
    if (!id || !Object.hasOwn(approved, id)) say(`${target || 'The default org'} was not approved on this machine. Nothing changed.`);
    const { name } = approved[id];
    delete approved[id]; save(approved);
    say(`${name} (${id}) is no longer approved. Claude asks again before every change there.`);
}

const org = lookUpOrg(target, process.cwd());
if (org.type === 'unknown') say(`NOT approved: Salesforce did not say what type of org ${org.name} is. Check its name and that you are logged in (sf org list).`);
if (org.type !== 'development') say(`NOT approved: ${org.name} is ${org.type === 'sandbox' ? 'a sandbox' : `production (${org.edition})`}. Only Developer Edition orgs can be approved. Every action there needs your approval each time.`);
approved[org.id] = { name: target || 'default org', at: new Date().toISOString().slice(0, 10) };
save(approved);
say(`Approved on this machine: ${org.name} (${org.id}), Developer Edition, not a sandbox.\n`
    + (LET_APPROVED_DEVELOPMENT_ORGS_THROUGH
        ? 'Claude can deploy, test and validate there without the plugin asking. The code checks still run, and deletions still ask.'
        : 'The plugin still asks before each change there: the final switch in scripts/org-guard.mjs is off.'));
