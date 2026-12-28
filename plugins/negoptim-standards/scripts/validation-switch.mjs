#!/usr/bin/env node
// The developer's switches for the automatic checks (rule checker and AI review), in this project and on this machine only.
// Started only by a person, through /negoptim-standards:validation; the gate refuses it when Claude runs it.
import { findRoot, readConfig } from './project.mjs';
import { switchedOff, setSwitches } from './review-state.mjs';

const say = (text) => { console.log(text); process.exit(0); };
const HELP = 'Use: on or off for both, or add checker or ai for one of them (for example: off ai). Without a word, it shows the present setting.';
const words = process.argv.slice(2).join(' ').trim().toLowerCase().split(/\s+/).filter(Boolean);
const actions = words.filter((w) => w === 'on' || w === 'off');
const targets = words.filter((w) => w === 'checker' || w === 'ai');
const root = findRoot(process.cwd());
if (!root) say('negOptim is not active in this folder. Nothing changed.');
if (words.length && (actions.length !== 1 || targets.length > 1 || words.length !== actions.length + targets.length)) say(`${HELP} Nothing changed.`);
const cfg = (() => { try { return readConfig(root); } catch { return {}; } })();
if (cfg.enforcement === 'block') say('This project is in strict mode ("enforcement": "block"): the rule checker and the AI review cannot be switched off by a developer. Nothing changed.');
const aiByLead = cfg.aiReview === 'off';
if (aiByLead && targets[0] === 'ai') say('The Tech Lead switched the AI review off for this project in .negoptim-standards.json. Nothing changed.');
if (actions.length) {
    const off = actions[0] === 'off';
    setSwitches(root, targets.length ? { [targets[0]]: off } : { checker: off, ai: off });
}
const off = switchedOff(root);
const lines = [
    `Rule checker: ${off.checker ? 'OFF for you in this project.' : 'ON. It runs when Claude finishes and before every deployment.'}`,
    `AI review: ${aiByLead ? 'OFF for this project (Tech Lead, .negoptim-standards.json).' : off.ai ? 'OFF for you in this project.' : 'ON. It runs before every deployment.'}`
];
if (off.checker) lines.push('Deployments no longer wait for rule violations. The code stays pending and is checked when the checker is on again.');
if (off.checker || off.ai) lines.push('/negoptim-standards:check still runs both by hand. /negoptim-standards:validation on turns both back on.');
lines.push('The approval of commands that change an org is not affected.');
say(lines.join('\n'));
