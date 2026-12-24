---
description: Take back the approval of a development org on this machine. Optional: the org's alias.
argument-hint: "[alias]"
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/org-approval.mjs":*)
disable-model-invocation: true
---
!`node "${CLAUDE_PLUGIN_ROOT}/scripts/org-approval.mjs" remove $ARGUMENTS`

Show the user the result above as it is. Run nothing else and change no file.
