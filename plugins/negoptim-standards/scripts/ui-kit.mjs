#!/usr/bin/env node
// negOptim UI kit (PostToolUse on Edit / Write). When a component imports c/negoptimUi (CSS) or c/negoptimUiHelper (JS)
// and the project does not have that module yet, it is added next to the component, so Claude never has to read or retype
// it. An existing module is never changed. isKitFile() tells the AI review which files are the kit itself.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { findRoot } from './project.mjs';
import { packageDirs } from './checks.mjs';
import { KIT_MODULES as MODULES, kitDir } from './ui-checks.mjs';

const same = (a, b) => fs.readFileSync(a, 'utf8').replace(/\r/g, '') === fs.readFileSync(b, 'utf8').replace(/\r/g, '');

export function isKitFile(file) {
    const name = path.basename(path.dirname(file)), asset = kitDir && path.join(kitDir, name, path.basename(file));
    try { return MODULES.includes(name) && fs.existsSync(asset) && same(asset, file); } catch { return false; }
}
// is there already a module with this name in one of the project's package folders?
function hasModule(dir, name) {
    if (!fs.existsSync(dir)) return false;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!e.isDirectory() || e.name.startsWith('.') || e.name === 'node_modules') continue;
        if (e.name === 'lwc') { if (fs.existsSync(path.join(dir, e.name, name))) return true; } else if (hasModule(path.join(dir, e.name), name)) return true;
    }
    return false;
}
export function addMissingModules(root, file) {
    const lwc = /^(.*[\\/]lwc)[\\/][^\\/]+[\\/][^\\/]+\.(css|js)$/.exec(file);
    if (!kitDir || !lwc || !fs.existsSync(file)) return [];
    const text = fs.readFileSync(file, 'utf8');
    const wanted = MODULES.filter((m) => new RegExp(`(?:@import|from)\\s+['"]c/${m}['"]`).test(text));
    return wanted.filter((m) => !packageDirs(root).some((d) => hasModule(path.join(root, d), m))).map((m) => {
        fs.cpSync(path.join(kitDir, m), path.join(lwc[1], m), { recursive: true, force: false });
        return path.relative(root, path.join(lwc[1], m)).replace(/\\/g, '/');
    });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    try {
        const input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
        const root = findRoot(input.cwd || process.cwd());
        const file = input.tool_input?.file_path;
        const added = root && file ? addMissingModules(root, path.resolve(root, file)) : [];
        if (added.length) process.stdout.write(JSON.stringify({ systemMessage: `negOptim: added the UI kit ${added.join(' and ')}.`,
            hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: `negOptim: the UI kit module was missing in this project, so the plugin added ${added.join(' and ')}. Do not edit it. Add it to the task's package.xml (LightningComponentBundle).` } }));
    } catch { /* advisory only: never block a write because of this hook */ }
    process.exit(0);
}
