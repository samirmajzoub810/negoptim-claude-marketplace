---
description: List the development orgs approved on this machine.
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/org-approval.mjs":*)
disable-model-invocation: true
---
!`node "${CLAUDE_PLUGIN_ROOT}/scripts/org-approval.mjs" list`

Show the user the result above as it is. Run nothing else and change no file.
