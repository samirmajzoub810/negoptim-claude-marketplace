#!/usr/bin/env node
// negOptim context hook (PreToolUse on Edit / Write). Before Claude writes a file, it adds the negOptim skill that
// matches that file to the context: the full skill for the file's own type, and the MUST rules of related skills
// (for example SOQL rules when Apex contains a query). Only in projects with .negoptim-standards.json.
// Output: JSON with hookSpecificOutput.additionalContext (capped by Claude Code, so the total is kept under the cap).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const CAP = 9500;
const skillsDir = [path.join(here, '..', 'skills'), path.join(here, '..', '.claude', 'skills')].find((d) => fs.existsSync(d));

const readSkill = (name) => {
    const p = path.join(skillsDir, name, 'SKILL.md');
    if (!fs.existsSync(p)) return '';
    return fs.readFileSync(p, 'utf8').replace(/^---\n[\s\S]*?\n---\n/, '');
};
// the MUST rules section only (everything before the first approved-choices / workflow / examples section)
const mustRules = (text) => text.split(/\n## (?:Approved choices|Approved choices \(closed lists\)|Workflow|Examples|References)/)[0];

function findRoot(dir) {
    if (process.platform === 'win32' && /^\/[a-zA-Z]\//.test(dir)) dir = `${dir[1]}:${dir.slice(2)}`;
    for (let d = path.resolve(dir); ; d = path.dirname(d)) {
        if (fs.existsSync(path.join(d, '.negoptim-standards.json'))) return d;
        if (path.dirname(d) === d) return null;
    }
}

// which skills apply to this file, and whether the full skill or its MUST rules are used
function selectSkills(file, content) {
    const f = file.replace(/\\/g, '/');
    const picks = [];
    if (/\.(cls|trigger)$/.test(f)) {
        picks.push({ skill: 'negoptim-apex', full: true });
        if (/\b(SELECT|FROM)\b|\b(insert|update|upsert|delete|undelete)\s+\w|Database\.\w+\(/i.test(content)) picks.push({ skill: 'negoptim-data-access' });
        if (/Batchable|Queueable|Schedulable|@future|System\.schedule|enqueueJob/.test(content)) picks.push({ skill: 'negoptim-async' });
        if (/HttpRequest|new Http\(|callout|Metadata\.Operations/i.test(content)) picks.push({ skill: 'negoptim-integration' });
    } else if (/\/lwc\/.+\.(js|html|css|js-meta\.xml)$/.test(f)) {
        picks.push({ skill: 'negoptim-lwc', full: true });
    } else if (/\/aura\/|\.(page|component|cmp|app|evt)$/.test(f)) {
        picks.push({ skill: 'negoptim-legacy-ui', full: true });
    } else if (/\/(objects|flows|permissionsets|labels|tabs|customMetadata|customPermissions|translations|objectTranslations|staticresources|flexipages|globalValueSets|recordTypes|validationRules|fieldSets|workflows|quickActions|layouts)\//.test(f) || /-meta\.xml$/.test(f)) {
        picks.push({ skill: 'negoptim-metadata', full: true });
    }
    return picks;
}

const debug = (msg) => { if (process.env.NEGOPTIM_HOOK_LOG) fs.appendFileSync(process.env.NEGOPTIM_HOOK_LOG, `${new Date().toISOString()} context-hook ${msg}\n`); };

// Each skill is added once per session (it stays in the conversation afterwards). The record is cleared on startup,
// /clear and compaction ("reset" mode, SessionStart hook), because after compaction the earlier copy is gone.
const sentFile = (root) => path.join(root, '.negoptim', 'context-sent.json');

try {
    const input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
    const root = findRoot(input.cwd || process.cwd());
    if (!root || !skillsDir) { debug(`no project or skills (root=${root})`); process.exit(0); }
    if (process.argv[2] === 'reset') { fs.rmSync(sentFile(root), { force: true }); process.exit(0); }
    const t = input.tool_input || {};
    const file = t.file_path || '';
    if (!file) process.exit(0);
    const content = t.content || t.new_string || '';
    const session = input.session_id || 'unknown';
    const sentRaw = fs.existsSync(sentFile(root)) ? JSON.parse(fs.readFileSync(sentFile(root), 'utf8')) : {};
    const sent = sentRaw.session === session ? sentRaw : { session, skills: [] };
    const picks = selectSkills(file, content).filter((p) => !sent.skills.includes(p.skill));
    debug(`${file} -> ${picks.map((p) => p.skill).join(', ') || 'nothing new'} (input fields: ${Object.keys(input).join(',')}; permission_mode=${input.permission_mode})`);
    if (!picks.length) process.exit(0);

    const parts = [];
    let total = 0;
    for (const { skill, full } of picks) {
        const text = readSkill(skill);
        // the language rules only: the generic company rules block (same in every skill) is left out to stay under the cap
        const body = (full ? text : mustRules(text)).replace(/\n## Company rules[\s\S]*?(?=\n## |\n### |$)/, '\n');
        const block = `### ${skill}${full ? '' : ' (MUST rules)'}\n${body.trim()}\n`;
        if (total + block.length > CAP) break; // never cut a skill in the middle
        parts.push(block);
        total += block.length;
        sent.skills.push(skill);
    }
    if (!parts.length) process.exit(0);
    fs.mkdirSync(path.dirname(sentFile(root)), { recursive: true });
    fs.writeFileSync(sentFile(root), JSON.stringify(sent));
    const context = `negOptim standard for ${path.basename(file)}: apply these rules to the code you write now. `
        + `Where a rule names an approved alternative, use it. Do not add anything the standard does not list.\n\n${parts.join('\n')}`;
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: context } }));
    process.exit(0);
} catch {
    process.exit(0); // advisory only: never block a write because of this hook
}
