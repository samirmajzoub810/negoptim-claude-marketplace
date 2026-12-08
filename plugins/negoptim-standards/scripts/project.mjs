// Which project is the session in, and is the negOptim gate on there?
// On by default in every Salesforce DX project (a folder with sfdx-project.json), with every rule enforced and the
// AI review required. .negoptim-standards.json is only needed to change that: "rules" switches, "aiReview", or
// "enabled": false to turn the gate off for the project (CI still checks pull requests).
import fs from 'node:fs';
import path from 'node:path';

const CONFIG = '.negoptim-standards.json';

// The nearest folder at or above dir with .negoptim-standards.json or sfdx-project.json, or null.
// Returns null when that project's settings say "enabled": false. With invalid JSON the gate stays on: deployments
// are then blocked when readConfig throws, while ordinary edits and commands keep working.
export function findRoot(dir) {
    // accept Git Bash style paths (/c/Users/...) as well as Windows and POSIX paths
    if (process.platform === 'win32' && /^\/[a-zA-Z]\//.test(dir)) dir = `${dir[1]}:${dir.slice(2)}`;
    for (let d = path.resolve(dir); ; d = path.dirname(d)) {
        if (fs.existsSync(path.join(d, CONFIG)) || fs.existsSync(path.join(d, 'sfdx-project.json'))) {
            let enabled = true;
            try { enabled = readConfig(d).enabled !== false; } catch { /* invalid settings: stay on */ }
            return enabled ? d : null;
        }
        if (path.dirname(d) === d) return null;
    }
}

// The project's settings; {} (all defaults) when the file does not exist.
export function readConfig(root) {
    const p = path.join(root, CONFIG);
    return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8') || '{}') : {};
}

// The gate's local state folder (.negoptim/). It ignores itself in git, so projects that never set the gate up
// do not see new untracked files.
export function stateDir(root) {
    const d = path.join(root, '.negoptim');
    fs.mkdirSync(d, { recursive: true });
    const ignore = path.join(d, '.gitignore');
    if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, '*\n');
    return d;
}
