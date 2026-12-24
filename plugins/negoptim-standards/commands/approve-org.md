---
description: Approve one Developer Edition org on this machine, so that Claude can work there. Production and sandboxes are refused. Optional: the org's alias.
argument-hint: "[alias]"
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/org-approval.mjs":*)
disable-model-invocation: true
---
!`node "${CLAUDE_PLUGIN_ROOT}/scripts/org-approval.mjs" approve $ARGUMENTS`

Show the user the result above as it is. Run nothing else and change no file.
