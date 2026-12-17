---
description: Fix the issues the last negOptim check or audit of this session found. Refuses to run when no check has run in this session yet.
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
4. If no approved replacement can work for an item, keep the code, add a row to the table in negoptim-review/undecided.md (Type `rule cannot be followed`, the decision id, the file, why the code needs it, each approved option you checked and why it does not fit, Status `open`) and tell the user. Do not invent a replacement.

Then run this with the Bash tool and a 900000 ms timeout (it re-checks what the last check or audit covered), and tell the user in a short table what was fixed and what is left, with the reason for each item left:

node "${CLAUDE_PLUGIN_ROOT}/scripts/report.mjs" check --session "${CLAUDE_SESSION_ID}" --from fix
