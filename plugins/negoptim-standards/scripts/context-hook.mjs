#!/usr/bin/env node
// negOptim context hook (PreToolUse on Edit / Write). Before Claude writes a file, it adds the negOptim skill that
// matches that file to the context: the full skill for the file's own type, and the MUST rules of related skills
// (for example SOQL rules when Apex contains a query). In every Salesforce DX project unless its
// .negoptim-standards.json says "enabled": false (see project.mjs).
// Output: JSON with hookSpecificOutput.additionalContext (capped by Claude Code, so the total is kept under the cap).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findRoot, stateDir } from './project.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const CAP = 9500;
const skillsDir = [path.join(here, '..', 'skills'), path.join(here, '..', '.claude', 'skills')].find((d) => fs.existsSync(d));

const readSkill = (name) => {
    const p = path.join(skillsDir, name, 'SKILL.md');
    if (!fs.existsSync(p)) return '';
    // built SKILL.md files have Windows line endings: the front matter is removed with either ending
    return fs.readFileSync(p, 'utf8').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '');
};
// the MUST rules section only (everything before the first approved-choices / workflow / examples section)
const mustRules = (text) => text.split(/\n## (?:Approved choices|Approved choices \(closed lists\)|Workflow|Examples|References)/)[0];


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

const TOOLKIT = 'The request mentions the negOptim Toolkit or boxes with figures. If it is about building or changing them, load the skill negoptim-toolkit now, before writing code or asking questions: it says how to check the org, when to use the Toolkit box and when our own, and what to ask the user.';
const wantsBoxes = (p) => /\bn?-?toolkit\b|\bindicators?[\s_-]*box(es)?\b|\baggregate[\s_-]*box(es)?\b|\bKPIs?\b|(?<!\b(?:text|check|combo|list|dialog|input|search|mail)[\s_-]?)\bboxes\b/i.test(p);
const debug = (msg) => { if (process.env.NEGOPTIM_HOOK_LOG) fs.appendFileSync(process.env.NEGOPTIM_HOOK_LOG, `${new Date().toISOString()} context-hook ${msg}\n`); };

// Each skill is added once per session (it stays in the conversation afterwards). The record is cleared on startup,
// /clear and compaction ("reset" mode, SessionStart hook), because after compaction the earlier copy is gone.
const sentFile = (root) => path.join(root, '.negoptim', 'context-sent.json');
// The screen design rules of the LWC skill are a second message ("ui" mode, its own hook entry): together with the coding
// rules they are over the size limit of one message. Own record, because both hooks run at the same time.
const uiSentFile = (root) => path.join(root, '.negoptim', 'context-sent-ui.json');
const UI_BLOCK = /<!-- ui-design -->\r?\n?([\s\S]*?)<!-- \/ui-design -->\r?\n?/;
// Skills Claude already loaded itself (Skill tool) since the last compaction: their text is in the context, so it is not sent again.
function loadedSkills(transcript) {
    try {
        let t = fs.readFileSync(transcript, 'utf8');
        const cut = t.lastIndexOf('"compact_boundary"');
        if (cut >= 0) t = t.slice(cut);
        return new Set([...t.matchAll(/"skill"\s*:\s*"(?:[\w-]+:)?(negoptim-[\w-]+)"/g)].map((m) => m[1]));
    } catch { return new Set(); }
}

try {
    const input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
    const root = findRoot(input.cwd || process.cwd());
    if (!root || !skillsDir) { debug(`no project or skills (root=${root})`); process.exit(0); }
    if (process.argv[2] === 'reset') { fs.rmSync(sentFile(root), { force: true }); fs.rmSync(uiSentFile(root), { force: true }); process.exit(0); }
    // the request mentions Grid Settings, the Toolkit or boxes: the choices and the questions come before the first line of code
    if (process.argv[2] === 'prompt') {
        const prompt = input.prompt || '', known = input.transcript_path ? loadedSkills(input.transcript_path) : new Set(), say = [];
        if (/grid[\s_-]*settings?|gridSettings|grid[\s_-]+templates?/i.test(prompt) && !known.has('negoptim-grid-settings')) say.push('The request mentions Grid Settings. If it is about building or changing a table, load the skill negoptim-grid-settings now, before writing code or asking questions: it says which table to build (redraw in the ULiT layout by default), what to check in the org and what to ask the user.');
        if (wantsBoxes(prompt) && !known.has('negoptim-toolkit')) say.push(TOOLKIT);
        if (say.length) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: say.join('\n') } }));
        process.exit(0);
    }
    const t = input.tool_input || {};
    const file = t.file_path || '';
    if (!file) process.exit(0);
    const content = t.content || t.new_string || '';
    const session = input.session_id || 'unknown';
    if (process.argv[2] === 'ui') {
        if (!/\/lwc\/.+\.(js|html|css)$/.test(file.replace(/\\/g, '/'))) process.exit(0);
        const record = uiSentFile(root);
        if (fs.existsSync(record) && JSON.parse(fs.readFileSync(record, 'utf8')).session === session) process.exit(0);
        if (input.transcript_path && loadedSkills(input.transcript_path).has('negoptim-lwc')) process.exit(0);
        const rules = (UI_BLOCK.exec(readSkill('negoptim-lwc').replace(/\r/g, '')) || [])[1]?.trim(); // built files have Windows line endings, which would count against the limit
        if (!rules || rules.length > CAP) process.exit(0);
        stateDir(root);
        fs.writeFileSync(record, JSON.stringify({ session }));
        process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: `negOptim screen design (negoptim-lwc, section 10): apply it to the screen you write now.\n\n${rules}` } }));
        process.exit(0);
    }
    const sentRaw = fs.existsSync(sentFile(root)) ? JSON.parse(fs.readFileSync(sentFile(root), 'utf8')) : {};
    const sent = sentRaw.session === session ? sentRaw : { session, skills: [] };
    const loaded = input.transcript_path ? loadedSkills(input.transcript_path) : new Set();
    const picks = selectSkills(file, content).filter((p) => !sent.skills.includes(p.skill) && !loaded.has(p.skill));
    debug(`${file} -> ${picks.map((p) => p.skill).join(', ') || 'nothing new'} (input fields: ${Object.keys(input).join(',')}; permission_mode=${input.permission_mode})`);
    if (!picks.length) process.exit(0);

    const parts = [];
    let total = 0;
    for (const { skill, full } of picks) {
        const text = readSkill(skill);
        // the language rules only: the generic company rules block (same in every skill) is left out to stay under the cap
        // the file list of "## References" is left out too: Claude sees it when it loads the skill itself
        // the loader CSS is left out as well (it would push the LWC skill over the cap); Claude gets it when it loads the skill
        const body = (full ? text : mustRules(text)).replace(UI_BLOCK, '').replace(/<!-- loader-css -->[\s\S]*?<!-- \/loader-css -->\r?\n?/, '').replace(/\n## Company rules[\s\S]*?(?=\n## |\n### |$)/, '\n').replace(/\r?\n## References\r?\n[\s\S]*?(?=\r?\n## |$)/, '\n');
        const block = `### ${skill}${full ? '' : ' (MUST rules)'}\n${body.trim()}\n`;
        if (total + block.length > CAP) break; // never cut a skill in the middle
        parts.push(block);
        total += block.length;
        sent.skills.push(skill);
    }
    if (!parts.length) process.exit(0);
    stateDir(root);
    fs.writeFileSync(sentFile(root), JSON.stringify(sent));
    const context = `negOptim standard for ${path.basename(file)}: apply these rules to the code you write now. `
        + `Where a rule names an approved alternative, use it. Do not add anything the standard does not list.\n\n${parts.join('\n')}`;
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: context } }));
    process.exit(0);
} catch {
    process.exit(0); // advisory only: never block a write because of this hook
}
