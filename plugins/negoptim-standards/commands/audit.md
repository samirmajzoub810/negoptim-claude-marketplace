---
description: Check existing code too, by hand only - whole files under the given folders or files (default the whole project) - and write negoptim-review/AUDIT.md. Use for refactoring legacy code to the standard.
argument-hint: "[folders or files] [--ai]"
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/report.mjs":*)
disable-model-invocation: true
---
Run this command with the Bash tool, with a timeout of 900000 ms:

node "${CLAUDE_PLUGIN_ROOT}/scripts/report.mjs" audit $ARGUMENTS --session "${CLAUDE_SESSION_ID}"

It checks whole files, existing code included, with the rule scanner. The AI review also runs when folders or files are named, or with --ai: a whole-project AI review can be slow and expensive.

Then tell the user, in at most six lines: how many files were checked, how many errors and warnings, the main rules involved, and that the full list is in negoptim-review/AUDIT.md. Do not fix anything: the user decides that with /negoptim-standards:fix, which fixes what this audit listed.
