// Which Salesforce org does a command touch, and may it run without asking? Used by gate.mjs (hook) and org-approval.mjs.
// The type of an org is always read from Salesforce itself (Organization.OrganizationType, IsSandbox), never from its
// alias, user name or URL. What cannot be verified counts as unknown, and unknown always asks.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

// ===== FINAL SWITCH: changed by a person only, never by Claude =====
// false: every command that changes an org needs the developer's approval, as before.
// true:  commands on a Developer Edition org that the developer approved with /negoptim-standards:approve-org run without
//        the plugin asking. Production, sandboxes, unknown orgs and deletions always ask, whatever this says.
export const LET_APPROVED_DEVELOPMENT_ORGS_THROUGH = true;

// Commands that change an org or its data or configuration. Read-only commands (query, retrieve, describe, login) are not listed.
const ORG_WRITE = /\b(sf|sfdx)\s+(project\s+(deploy(?!\s+(preview|report)\b)|delete)|deploy\b|metadata\s+(deploy|create|update|delete)|data\s+(create|update|upsert|delete|import)|apex\s+run\b(?!\s+test\b)|org\s+(create|delete|assign)|package\s+(install|uninstall)|user\s+(create|update)|config\s+set|agent\s+(publish|activate|deactivate)|community\s+(create|publish))|\b(sf|sfdx)\s+api\s+request\b[^|;&\n]*\s(-X|--method)[ =]?\s*(POST|PATCH|PUT|DELETE)\b|force:(source:deploy|source:push|mdapi:deploy|data:|apex:execute|org:(create|delete))|\bdeploy\.(mjs|js|sh|ps1)\b/i;
// Test runs change nothing in the org, but on production and sandboxes they need approval too.
const ORG_TEST = /\b(sf|sfdx)\s+(apex\s+(run\s+test|test\s+run)|agent\s+test\s+(run|resume|create)|(logic|flow)\s+run\s+test)\b|force:apex:test:run/i;
// Cannot be undone: always asks, on every org.
const DELETES = /\borg\s+delete\b|\bdata\s+delete\b|\bproject\s+delete\b|destructive-?changes|--purge-on-delete\b|force:(org:delete|data:(record|bulk):delete)|\borg\s+create\b|force:org:create|--method[ =]?\s*DELETE|-X\s*DELETE/i;

// The same command however the CLI is called: quoted ('sf'), by path (C:\...\sf.cmd), as sf.exe or through npx @salesforce/cli.
export const normalize = (cmd) => cmd
    .replace(/["'`]/g, ' ')
    .replace(/(?:\bnpx\s+(?:-y\s+|--yes\s+)?)?@salesforce\/cli\b/gi, ' sf ')
    .replace(/[^\s;&|()]*[\\/](sf|sfdx)(?:\.(?:cmd|exe|ps1))?(?=\s|$)/gi, ' $1')
    .replace(/\b(sf|sfdx)\.(?:cmd|exe|ps1)\b/gi, '$1')
    .replace(/\s+/g, ' ');
// A check-only deployment (validation) does not change the org.
// (-c means check-only only for the old force: commands; in sf it means --ignore-conflicts.)
export const isValidation = (c) => /--dry-run\b|--check-only\b|\bdeploy\s+validate\b|force:\S*deploy\b[^|;&\n]*\s-c\b/i.test(c);

// Splits a command line into its commands, each a list of words, respecting quotes. null when the quotes do not close.
export function splitCommands(raw) {
    const text = raw.replace(/[\\`]\r?\n/g, ' ');
    const commands = [[]]; let word = null, quote = '';
    const endWord = () => { if (word !== null) commands[commands.length - 1].push(word); word = null; };
    for (const ch of text) {
        if (quote) { if (ch === quote) quote = ''; else word += ch; continue; }
        if (ch === '"' || ch === "'") { quote = ch; word ??= ''; continue; }
        if (/[;&|\n\r(){}]/.test(ch)) { endWord(); commands.push([]); continue; }
        if (/\s/.test(ch)) { endWord(); continue; }
        word = (word ?? '') + ch;
    }
    if (quote) return null;
    endWord();
    return commands.filter((c) => c.length);
}

// The text of the npm/yarn/pnpm scripts a command runs, so that "npm run deploy" is seen for what it does.
export function scriptText(raw, cwd) {
    const found = [];
    for (const m of raw.matchAll(/\b(?:npm|pnpm|yarn|bun)\s+(?:--?\S+\s+)*(?:run(?:-script)?\s+)?([\w:.-]+)/gi)) {
        let dir = path.resolve(cwd), text = null;
        for (;;) {
            try {
                const scripts = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).scripts || {};
                text = ['pre', '', 'post'].map((p) => scripts[p + m[1]]).filter(Boolean).join(' ; ');
                break;
            } catch { const up = path.dirname(dir); if (up === dir) break; dir = up; }
        }
        // a script this cannot read, called "deploy", is taken for a deployment
        if (text === null || !text) { if (/deploy/i.test(m[1])) found.push('deploy.sh'); } else found.push(text);
    }
    return found.join(' ; ');
}

const VALUE = /^[\w.@+-]+$/;
function targetOf(words) {
    const out = [];
    words.forEach((w, i) => {
        const long = /^--(?:target-org|targetusername|target-username)(?:=(.*))?$/i.exec(w);
        if (long) { out.push(long[1] ?? words[i + 1] ?? ''); return; }
        const short = /^-o=?(.*)$/.exec(w) || (words.some((x) => /^force:/i.test(x)) && /^-u=?(.*)$/.exec(w));
        if (short) out.push(short[1] || words[i + 1] || '');
    });
    return out;
}

// { write, test, deletes, targets: ['alias' or null for the default org], unclear: 'reason' or '' }
export function readCommand(raw, cwd, depth = 0) {
    const r = { write: false, test: false, deletes: false, targets: [], unclear: '' };
    const add = (x) => { r.write ||= x.write; r.test ||= x.test; r.deletes ||= x.deletes; r.targets.push(...x.targets); r.unclear ||= x.unclear; };
    const whole = normalize(raw);
    const commands = splitCommands(raw);
    const touches = (t) => ORG_WRITE.test(t) || ORG_TEST.test(t) || (/\bdeploy\b/i.test(t) && isValidation(t));
    if (!commands) {
        if (touches(whole)) Object.assign(r, { write: true, deletes: DELETES.test(whole), unclear: 'the command could not be read' });
        return r;
    }
    for (const words of commands) {
        const text = normalize(words.join(' '));
        // a command inside a quoted text: bash -c "sf ...", powershell -Command "...", "$(sf ...)"
        const inner = depth < 3 ? words.filter((w) => /\s/.test(w) && touches(normalize(w)) && !/^(sf|sfdx)$/i.test(normalize(words[0]).trim())) : [];
        if (inner.length) { for (const w of inner) add(readCommand(w, cwd, depth + 1)); r.unclear ||= 'the command runs inside another command'; continue; }
        if (!touches(text)) continue;
        const write = ORG_WRITE.test(text) && !isValidation(text);
        const one = { write, test: !write, deletes: DELETES.test(text), targets: [], unclear: '' };
        if (/\bdeploy\.(mjs|js|sh|ps1)\b/i.test(text)) one.unclear = 'a script chooses the org';
        const named = targetOf(words);
        if (named.length) {
            for (const t of named) { if (VALUE.test(t)) one.targets.push(t); else one.unclear = 'the name of the org is not written in the command'; }
        } else one.targets.push(null);
        if (/--flags-dir\b/i.test(text)) one.unclear = 'the options are in a file';
        add(one);
    }
    if (r.write || r.test) {
        const changesDefault = /\b(cd|pushd|chdir|set-location|push-location|sl)\b/i.test(whole);
        if (r.targets.includes(null) && changesDefault) r.unclear ||= 'the command changes folder, so its default org is not known';
        if (/SF_|SFDX_|\bHOME=|USERPROFILE/.test(raw)) r.unclear ||= 'the command sets variables of the Salesforce CLI';
        if (/\b(sf|sfdx)\s+(config|alias)\s+(set|unset)\b/i.test(whole)) r.unclear ||= 'the command changes an alias or the default org';
        r.targets = [...new Set(r.targets)];
    }
    const script = depth ? '' : scriptText(raw, cwd);
    if (script) { const s = readCommand(script, cwd, depth + 1); if (s.write || s.test) { add(s); r.unclear ||= 'an npm script runs it'; } }
    return r;
}

// { type: 'development' | 'production' | 'sandbox' | 'unknown', id, edition, name }
export function lookUpOrg(target, cwd) {
    const name = target || 'the default org', unknown = { type: 'unknown', id: null, edition: '', name };
    if (target && !VALUE.test(target)) return unknown;
    const r = spawnSync(`sf data query --json -q "SELECT Id, OrganizationType, IsSandbox FROM Organization"${target ? ` -o "${target}"` : ''}`,
        { shell: true, encoding: 'utf8', cwd, timeout: 60000, maxBuffer: 5e6 });
    try {
        const out = r.stdout || '', rec = JSON.parse(out.slice(out.indexOf('{'))).result.records[0];
        if (!/^00D\w{12,15}$/.test(rec.Id) || typeof rec.IsSandbox !== 'boolean' || !rec.OrganizationType) return unknown;
        const type = rec.IsSandbox ? 'sandbox' : rec.OrganizationType === 'Developer Edition' ? 'development' : 'production';
        return { type, id: rec.Id.slice(0, 15), edition: rec.OrganizationType, name };
    } catch { return unknown; }
}

// Development orgs approved on this machine, by org ID. Written only by org-approval.mjs, which a person starts.
export const approvalsFile = () => path.join(os.homedir(), '.negoptim', 'approved-orgs.json');
export function readApprovals() {
    try { const o = JSON.parse(fs.readFileSync(approvalsFile(), 'utf8')).orgs; return o && typeof o === 'object' ? o : {}; } catch { return {}; }
}

const TYPE_NAME = { development: 'a Developer Edition org', production: 'PRODUCTION', sandbox: 'a SANDBOX (UAT or test)', unknown: 'an org whose type could not be verified' };
// Does this command need the developer's approval? { touches, ask, why, orgs, approvable }
export function judge(raw, cwd, letThrough = LET_APPROVED_DEVELOPMENT_ORGS_THROUGH) {
    const c = readCommand(raw, cwd);
    if (!c.write && !c.test) return { touches: false, ask: false, write: false, why: '', orgs: [] };
    if (c.unclear) return { touches: true, ask: true, write: c.write, why: `The org it touches cannot be verified: ${c.unclear}.`, orgs: [] };
    const orgs = c.targets.map((t) => lookUpOrg(t, cwd));
    const guarded = orgs.filter((o) => o.type !== 'development');
    if (guarded.length) return { touches: true, ask: true, write: c.write, orgs, why: guarded.map((o) => `${o.name} is ${TYPE_NAME[o.type]}.`).join(' ') };
    if (!c.write) return { touches: true, ask: false, write: false, orgs, why: '' };
    const names = orgs.map((o) => `${o.name} is ${TYPE_NAME.development}.`).join(' ');
    if (c.deletes) return { touches: true, ask: true, write: true, orgs, why: `${names} It creates or deletes something that cannot simply be undone.` };
    if (!letThrough) return { touches: true, ask: true, write: true, orgs, why: names };
    const approved = readApprovals(), missing = orgs.filter((o) => !Object.hasOwn(approved, o.id));
    if (missing.length) return { touches: true, ask: true, write: true, orgs, why: `${missing.map((o) => o.name).join(', ')}: development org not approved on this machine yet.`,
        approvable: missing.map((o) => `/negoptim-standards:approve-org${o.name === 'the default org' ? '' : ` ${o.name}`}`) };
    // the default org can also come from a variable of the developer's shell, which a hook does not see
    if (c.targets.includes(null)) return { touches: true, ask: true, write: true, orgs, why: `${names} Name the org in the command (--target-org) to run it without asking.` };
    return { touches: true, ask: false, write: true, orgs, why: '' };
}
