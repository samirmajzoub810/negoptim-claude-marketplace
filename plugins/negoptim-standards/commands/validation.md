---
description: Turn the automatic checks (rule checker and AI review) on or off, both or one of them, for you and this project only. Without an argument, shows the present setting.
argument-hint: "[on|off] [checker|ai]"
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/validation-switch.mjs":*)
disable-model-invocation: true
---
!`node "${CLAUDE_PLUGIN_ROOT}/scripts/validation-switch.mjs" $ARGUMENTS`

Show the user the result above as it is. Run nothing else and change no file.
