---
description: Run the negOptim checks now (rule scanner and AI review) on the code changed since the starting commit. Results in the chat; no file is written.
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/report.mjs":*)
disable-model-invocation: true
---
Run this command with the Bash tool, with a timeout of 600000 ms (the AI review can take a few minutes):

node "${CLAUDE_PLUGIN_ROOT}/scripts/report.mjs" check --session "${CLAUDE_SESSION_ID}"

Then tell the user, in at most five lines, the summary it printed and how many items are open. Do not fix anything and do not change any file: the user decides that with /negoptim-standards:fix.
