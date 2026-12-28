#!/usr/bin/env node
// negOptim UI kit (PostToolUse on Edit / Write). When a component imports a part of the shared styles (c/negoptimUiBase...) or
// c/negoptimUiHelper (JS) and the project does not have that module yet, it is added next to the component, so Claude never has
// to read or retype it. An existing module is never changed. The imports themselves are set by kit-css.mjs, when Claude finishes
// and before a deployment: not here, because a file that changes between two edits makes the next edit of Claude fail.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { findRoot } from './project.mjs';
import { KIT_MODULES as MODULES } from './ui-checks.mjs';
import { kitDir, addModule, LEGACY } from './kit-css.mjs';

const same = (a, b) => fs.readFileSync(a, 'utf8').replace(/\r/g, '') === fs.readFileSync(b, 'utf8').replace(/\r/g, '');

export function isKitFile(file) {
    const name = path.basename(path.dirname(file)), asset = kitDir && path.join(kitDir, name, path.basename(file));
    try {
        if (name === LEGACY) return /negOptim UI kit/.test(fs.readFileSync(path.join(path.dirname(file), `${LEGACY}.css`), 'utf8').slice(0, 200));
        return MODULES.includes(name) && fs.existsSync(asset) && same(asset, file);
    } catch { return false; }
}
export function addMissingModules(root, file) {
    const lwc = /^(.*[\\/]lwc)[\\/][^\\/]+[\\/][^\\/]+\.(css|js)$/.exec(file);
    if (!kitDir || !lwc || !fs.existsSync(file)) return [];
    const text = fs.readFileSync(file, 'utf8');
    return MODULES.filter((m) => new RegExp(`(?:@import|from)\\s+['"]c/${m}['"]`).test(text)).map((m) => addModule(root, lwc[1], m)).filter(Boolean);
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
