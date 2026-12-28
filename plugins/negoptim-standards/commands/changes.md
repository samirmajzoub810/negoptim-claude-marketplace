---
description: Show which commit your code is compared with, and what has changed since.
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/report.mjs":*)
disable-model-invocation: true
---
!`node "${CLAUDE_PLUGIN_ROOT}/scripts/report.mjs" changes --session "${CLAUDE_SESSION_ID}"`

Show the user the result above as it is. Run nothing else and change no file.
