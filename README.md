# negOptim Standards for Claude Code

A Claude Code plugin marketplace for ULiT. It contains one plugin, **negoptim-standards**: the negOptim Salesforce coding standard approved by the Senior Tech Lead, built into Claude Code so that the code it writes follows the company rules.

**Latest release: 1.20.0** · [Changelog](CHANGELOG.md) · [Full documentation](plugins/negoptim-standards/README.md)

## What it does
| | |
|---|---|
| **Guides** | Ten skills (Apex, data access, async, integration, LWC, Grid Settings, Toolkit boxes, line validation, legacy UI, metadata) hand Claude the approved options before it writes a file |
| **Checks** | A rule checker and an AI review compare the changed code with the standard: the rule checker when Claude finishes, both before every deployment |
| **Fixes** | A deployment waits only for findings that an approved alternative can fix. Where no approved option fits, Claude documents why and keeps working |
| **Reports** | `negoptim-review/REVIEW.md` (not fixed and why, rules passed) and `negoptim-review/undecided.md` (cases for the Tech Lead) |

## Install (each developer, once)
```bash
claude plugin marketplace add samirmajzoub810/negoptim-claude-marketplace
claude plugin install negoptim-standards@negoptim
```
Restart Claude Code. Check with `claude plugin list` (should show the latest version) and `/skills` (ten `negoptim-*` skills).
Requirements: Claude Code logged in, Node.js 18+ and git.

## Stay up to date
Manually: 
```bash
claude plugin marketplace update negoptim
claude plugin update negoptim-standards@negoptim
```
Automatically: in Claude Code run `/plugin`, open **Marketplaces**, select `negoptim` and choose **Enable auto-update**. Or add `"autoUpdate": true` to the marketplace entry in `~/.claude/settings.json`:
```json
{ "extraKnownMarketplaces": { "negoptim": {
    "source": { "source": "github", "repo": "samirmajzoub810/negoptim-claude-marketplace" },
    "autoUpdate": true } } }
```
Every release is described in the [changelog](CHANGELOG.md): new features, changes and fixes.

## Commands
| Command | What it does |
|---|---|
| `/negoptim-standards:check` | Checks the code changed in this session (rule scanner and AI review). Results in the chat |
| `/negoptim-standards:fix` | Fixes what the last check or audit found, then re-checks |
| `/negoptim-standards:audit [folders or files] [--ai]` | By hand only: checks whole files, existing code included, and writes `negoptim-review/AUDIT.md` |
| `/negoptim-standards:validation on\|off [checker\|ai]` | Switches the automatic checks, for you in this project: both, or only the rule checker or the AI review |
| `/negoptim-standards:changes` | Says which commit your code is compared with, and what changed since |

## Repository contents
| Path | What it is |
|---|---|
| `plugins/negoptim-standards/` | The plugin: skills, scripts, hooks, commands, CI template |
| `CHANGELOG.md` | What changed in every release |

Changes to the standard are decided by the Tech Lead and released as a new version of the plugin.
