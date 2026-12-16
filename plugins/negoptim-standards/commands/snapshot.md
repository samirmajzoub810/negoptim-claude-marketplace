---
description: Show whether this session has taken a new snapshot of the code, and what has changed since it.
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/report.mjs":*)
disable-model-invocation: true
---
!`node "${CLAUDE_PLUGIN_ROOT}/scripts/report.mjs" snapshot --session "${CLAUDE_SESSION_ID}"`

Show the user the snapshot status above as it is, in a few lines. Run nothing else and change no file.
