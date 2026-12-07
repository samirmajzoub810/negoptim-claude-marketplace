#!/usr/bin/env node
// negOptim standards gate (Claude Code hook). Active only in projects that contain .negoptim-standards.json.
// pre: block deployments with errors and block edits to the gate's own files. stop: do not finish with errors.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const mode = process.argv[2];
const here = path.dirname(fileURLToPath(import.meta.url));
const block = (msg) => { process.stderr.write(msg + '\n'); process.exit(2); };

function findRoot(dir) {
    // accept Git Bash style paths (/c/Users/...) as well as Windows and POSIX paths
    if (process.platform === 'win32' && /^\/[a-zA-Z]\//.test(dir)) dir = `${dir[1]}:${dir.slice(2)}`;
    for (let d = path.resolve(dir); ; d = path.dirname(d)) {
        if (fs.existsSync(path.join(d, '.negoptim-standards.json'))) return d;
        if (path.dirname(d) === d) return null;
    }
}

function check(root) {
    const project = path.join(root, 'sfdx-project.json');
    const dirs = fs.existsSync(project) ? JSON.parse(fs.readFileSync(project, 'utf8')).packageDirectories.map((p) => p.path) : ['force-app'];
    return spawnSync(process.execPath, [path.join(here, 'check-standards.mjs'), '--root', root, '--log', path.join(root, '.negoptim', 'findings.log'),
        ...dirs.map((d) => path.join(root, d))], { encoding: 'utf8', maxBuffer: 20e6 });
}

const HELP = 'Fix each ERROR with the approved alternative it names, then retry. If an unapproved construct is the only valid option, do NOT use it silently: '
    + 'write the case to negoptim-exception-requests.md (file, decision id, reason, alternatives tried), stop and ask the user to get the Tech Lead\'s approval.';

try {
    if (process.env.NEGOPTIM_REVIEWER) process.exit(0); // the AI reviewer's own session is never gated
    const input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
    const root = findRoot(input.cwd || process.cwd());
    if (!root) process.exit(0);
    if (mode === 'pre') {
        const t = input.tool_input || {};
        const protectedFile = /\.negoptim-(standards|exceptions|baseline)\.json/;
        if (['Edit', 'Write', 'NotebookEdit'].includes(input.tool_name)) {
            if (protectedFile.test(t.file_path || '')) block('negOptim gate: this file is controlled by the Tech Lead. Write a request to negoptim-exception-requests.md instead.');
            process.exit(0);
        }
        const cmd = t.command || '';
        // reading the gate's files is fine; changing them is not
        const writes = /(>|\btee\b|sed\s+-i|\b(rm|mv|cp|del|copy|move|truncate)\b|Set-Content|Add-Content|Out-File|Remove-Item|Move-Item|Copy-Item|writeFile|unlink)/i;
        if ((protectedFile.test(cmd) && writes.test(cmd)) || /--update-baseline|init-project/.test(cmd)) block('negOptim gate: baseline and exception files can only be changed by a person.');
        const isDeploy = /\b(sf|sfdx)(\.cmd)?\b[^|;&\n]*\bdeploy\b/.test(cmd) || /\bdeploy\.(mjs|js|sh|ps1)\b/.test(cmd) || /force:(source|mdapi):deploy/.test(cmd);
        if (!isDeploy) process.exit(0);
        const r = check(root);
        if (r.status !== 0) block(`negOptim gate BLOCKED this deployment.\n${(r.stdout || r.stderr || 'checker failed').slice(-6000)}\n${HELP}`);
        const cfg = JSON.parse(fs.readFileSync(path.join(root, '.negoptim-standards.json'), 'utf8') || '{}');
        const ai = cfg.aiReview || 'required';
        if (ai !== 'off') {
            const a = spawnSync(process.execPath, [path.join(here, 'ai-review.mjs'), root], { encoding: 'utf8', timeout: 540000, maxBuffer: 20e6 });
            if (a.status === 1) block(`negOptim AI review BLOCKED this deployment.\n${a.stdout.slice(-6000)}\n${HELP}`);
            if (a.status !== 0 && ai === 'required') block(`negOptim gate: the AI review could not run, so the deployment is blocked.\n${(a.stdout || a.stderr || a.error?.message || '').slice(-1500)}\nAsk the user to check that the claude CLI is logged in, or to set "aiReview": "advisory" in .negoptim-standards.json (Tech Lead decision).`);
        }
        process.exit(0);
    }
    if (mode === 'stop') {
        if (input.stop_hook_active) process.exit(0); // one forced retry, then hand over to the person
        const r = check(root);
        if (r.status !== 0) block(`negOptim standards are not met yet.\n${(r.stdout || r.stderr || 'checker failed').slice(-6000)}\n${HELP}`);
        process.exit(0);
    }
    process.exit(0);
} catch (e) {
    block(`negOptim gate could not run, so the action is blocked: ${e.message}`);
}
