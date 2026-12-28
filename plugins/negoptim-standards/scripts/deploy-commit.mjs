// After a successful deployment: commits the deployed files, and only those, on the present branch. Never pushes.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { uncommitted } from './scope.mjs';

const git = (root, args, extra = {}) => spawnSync('git', ['--literal-pathspecs', ...args], { cwd: root, encoding: 'utf8', timeout: 90000, maxBuffer: 50e6,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true' }, ...extra });
const slashes = (t) => t.replace(/[\\/]+/g, '/');
const values = (cmd, re) => [...cmd.matchAll(re)].map((m) => m[1] ?? m[2] ?? m[3]);
const targetOrg = (cmd) => values(cmd, /(?:\s-o|--target-org|\s-u|--targetusername)[\s=]+(?:"([^"]+)"|'([^']+)'|([^\s;|&]+))/g)[0];

// The result of a deployment asked from Salesforce (read only), for when the output of the command was cut off.
// Returns { status, checkOnly, components } or null.
export function askSalesforce(cmd, out, cwd) {
    const id = (/\b0Af\w{12,15}\b/.exec(out) || [])[0], org = targetOrg(cmd);
    if (!id || (org && !/^[\w.@+-]+$/.test(org))) return null;
    const r = spawnSync(`sf project deploy report --json --job-id ${id}${org ? ` -o "${org}"` : ''}`, { shell: true, encoding: 'utf8', cwd, timeout: 25000, maxBuffer: 50e6 });
    try {
        const x = JSON.parse(r.stdout.slice(r.stdout.indexOf('{'))).result, n = (v) => (Array.isArray(v) ? v : v ? [v] : []);
        return { status: x.status, checkOnly: x.checkOnly === true || x.checkOnly === 'true', components: n(x.details?.componentSuccesses).filter((c) => c.fileName && c.fileName !== 'package.xml').map((c) => ({ file: slashes(c.fileName), name: String(c.fullName || '') })) };
    } catch { return null; }
}
// Salesforce names a component by its deployed file ("classes/A.cls", "lwc/b", "objects/C__c.object" with "C__c.D__c")
const isComponent = (f, c) => {
    const p = `/${slashes(f)}`, parts = c.name.split('.');
    if (p.endsWith(`/${c.file}`) || p.endsWith(`/${c.file}-meta.xml`) || p.includes(`/${c.file}/`)) return true;
    return p.includes(`/${c.file.split('/')[0]}/`) && path.basename(f).startsWith(`${parts.at(-1)}.`) && (parts.length < 2 || p.includes(`/${parts[0]}/`));
};

// Which of the files were deployed: those the output lists; when it lists none, those the command names (-d or -m).
export function deployedAmong(root, files, cmd, out, cwd = root, components = null) {
    if (components) return files.filter((f) => components.some((c) => isComponent(f, c)));
    const text = slashes(out);
    const listed = files.filter((f) => text.includes(slashes(f)));
    if (listed.length) return listed;
    const dirs = values(cmd, /(?:\s-d|--source-dir|\s-p|--sourcepath)[\s=]+(?:"([^"]+)"|'([^']+)'|([^\s;|&]+))/g).flatMap((d) => d.split(',')).map((d) => path.resolve(cwd, d));
    const names = values(cmd, /(?:\s-m|--metadata)[\s=]+(?:"([^"]+)"|'([^']+)'|([^\s;|&]+))/g).flatMap((m) => m.split(',')).map((m) => m.split(':')[1]).filter((n) => n && !n.includes('*'));
    return files.filter((f) => {
        const abs = path.resolve(root, f), parts = slashes(f).split('/');
        return dirs.some((d) => abs === d || abs.startsWith(d + path.sep) || abs.startsWith(d + '-meta.xml'))
            || names.some((n) => parts.at(-1).startsWith(`${n}.`) || (/\/(lwc|aura)\//.test(slashes(f)) && parts.at(-2) === n));
    });
}

// The output was shortened (grep, cut) so that it does not tell which files were deployed: it lists none of them, or it
// names a component whose path is not complete. Then Salesforce is asked, which takes some seconds.
function unclear(files, out) {
    const text = slashes(out), missing = files.filter((f) => !text.includes(slashes(f)));
    if (missing.length === files.length) return true;
    return missing.some((f) => {
        const parts = slashes(f).split('/'), name = /\/(lwc|aura)\//.test(slashes(f)) ? parts.at(-2) : parts.at(-1).replace(/(\.[\w-]+)?-meta\.xml$|\.\w+$/, '');
        return new RegExp(`(^|[^\\w.])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w])`, 'm').test(text);
    });
}

// Returns { files, hash } after a commit, { files: [] } when there was nothing to commit, or { files, problem }.
export function commitDeployed(root, dirs, cmd, out, cwd, components = null) {
    const open = uncommitted(root, dirs);
    if (!open.length) return { files: [] };
    if (!components && unclear(open, out)) {
        const asked = askSalesforce(cmd, out, cwd || root);
        if (asked?.status === 'Succeeded' && !asked.checkOnly && asked.components.length) components = asked.components;
    }
    const files = deployedAmong(root, open, cmd, out, cwd, components);
    if (!files.length) return { files, problem: 'the output does not show which files were deployed' };
    if (git(root, ['symbolic-ref', '-q', 'HEAD']).status !== 0) return { files, problem: 'no branch is checked out' };
    if (['MERGE_HEAD', 'rebase-merge', 'rebase-apply', 'CHERRY_PICK_HEAD'].some((f) => fs.existsSync(path.resolve(root, git(root, ['rev-parse', '--git-path', f]).stdout.trim())))) return { files, problem: 'a merge or rebase is in progress' };
    const input = files.join('\0'), list = ['--pathspec-from-file=-', '--pathspec-file-nul'];
    const fresh = files.filter((f) => git(root, ['ls-files', '--error-unmatch', '--', f]).status !== 0);
    const org = targetOrg(cmd);
    const names = files.filter((f) => !f.endsWith('-meta.xml')).map((f) => path.basename(f)), shown = names.length ? names : files.map((f) => path.basename(f));
    const title = `Deploy${org ? ` to ${org}` : ''}: ${shown.slice(0, 3).join(', ')}${shown.length > 3 ? ` and ${shown.length - 3} more` : ''}`;
    let r = git(root, ['add', ...list], { input });
    // --only: what the developer staged in other files stays staged and is not committed
    if (r.status === 0) r = git(root, ['commit', '-q', '-m', title, '--only', ...list], { input });
    if (r.status !== 0) {
        if (fresh.length) git(root, ['reset', '-q', ...list], { input: fresh.join('\0') });
        return { files, problem: `git commit failed: ${(r.stderr || r.stdout || r.error?.message || 'no message').trim().split('\n').slice(-3).join(' ').slice(0, 300)}` };
    }
    return { files, title, hash: git(root, ['rev-parse', '--short', 'HEAD']).stdout.trim() };
}
