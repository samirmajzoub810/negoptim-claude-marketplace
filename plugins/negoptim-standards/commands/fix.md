---
description: Fix the issues the last negOptim check of this session found. Refuses to run when neither the rule scanner nor the AI review has run in this session yet.
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/report.mjs":*)
disable-model-invocation: true
---
!`node "${CLAUDE_PLUGIN_ROOT}/scripts/report.mjs" fix-ready --session "${CLAUDE_SESSION_ID}"`

The text above comes from the last checks of this session. (When no check has run yet, this command stops before you see it.)

If it says READY, NOTHING TO FIX: tell the user and stop.

Otherwise fix each numbered item, and nothing else:
1. Open the file at the line given. The code may have moved since the check, so match the problem described, not only the line number. If the problem is already gone, skip the item.
2. Apply the proposed replacement (the text after "->" or after the colon), following the negOptim skill for that file type.
3. Change only what the item needs. Do not change other code, and do not fix problems in code that is not listed.
4. If no approved replacement fits an item, do not use the unapproved construct and do not invent one: write the case to negoptim-exception-requests.md (file, decision id, reason, alternatives tried) and tell the user.

Then run this with the Bash tool and a 600000 ms timeout, and tell the user the new report path and whether anything is left:

node "${CLAUDE_PLUGIN_ROOT}/scripts/report.mjs" check --session "${CLAUDE_SESSION_ID}" --from fix
