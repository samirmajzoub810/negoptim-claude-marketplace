# Changelog

All notable changes to the **negoptim-standards** plugin. Newest first. Versions follow `MAJOR.MINOR.PATCH`: a new feature raises the minor number, a fix the patch number.

To get a release: `claude plugin marketplace update negoptim`, then `claude plugin update negoptim-standards@negoptim`, then restart Claude Code. With auto-update on (see the [README](README.md)) it arrives by itself when Claude Code starts.

## [1.15.1] - 2026-12-17
### Added
- `/negoptim-standards:audit [folders or files] [--ai]`: checks whole files, existing code included, only when a person runs it, and writes `negoptim-review/AUDIT.md`. For refactoring legacy code to the standard. `/negoptim-standards:fix` can then fix what the audit listed.
### Changed
- One review file instead of many: `negoptim-review/REVIEW.md` is written only at the check before a deployment (what is not fixed and why, which rules passed), overwritten each time. Git keeps the history.
- `/negoptim-standards:check` and `/negoptim-standards:fix` report in the chat and write no file.
- `negoptim-review/undecided.md` merges near-identical names and marks rows whose files no longer exist; the AI review reuses existing names.
### Removed
- `INDEX.md` and the numbered reports of 1.15.0.
### Fixed
- The first commit of a repository that had no commit at session start no longer exempts the work from the checks in the next session.

## [1.15.0] - 2026-12-16
### Added
- `negoptim-review/` folder, created at session start and committed to git: every file is a table. The developer is told on screen where the files are.
- `undecided.md`: one table of cases for the Tech Lead: new syntax (any file type, found by the checker or the AI review) and rules that cannot be followed here (written by Claude with its reasons).
### Changed
- Before a deployment, findings that an approved alternative can fix must be fixed first. A documented case where no approved option fits does not block, unless the AI review finds an approved option that does fit.
- Replaces `negoptim-undecided-syntax.md`, `negoptim-exception-requests.md` (old files are still read) and `negoptim-reports/`.

## [1.14.1] - 2026-12-16
### Changed
- Findings no longer block coding. Claude gets them right after each edit and before deployments, and Claude is not sent back when it finishes. `"enforcement": "block"` in `.negoptim-standards.json` restores strict blocking for a project.
### Fixed
- The `checkFLS` rule (`apx-crud`) applies only where `NegoptimHelper.checkFLS` is in the project's own code. It blocked projects that use negOptim as a managed package, where the method is not callable.

## [1.14.0] - 2026-12-16
### Added
- Slash commands `/negoptim-standards:check`, `:snapshot` and `:fix`.
- Rules from the Tech Lead review (16 notes): USER_MODE queries inside `try/catch (QueryException)`, `checkFLS` before DML, test class and test method form and naming, constructors first, exception naming, negOptim loader, getters before the first `@wire`, no `window.open`, packaged schema import names, `isEmpty()` instead of `size()` comparisons, and a confirmation before adding `@api`, `global` or an LWC `js-meta.xml` property.
- Test class template and the negOptim loader as skill assets.
### Fixed
- Gate bypasses: committed but undeployed work was skipped in a new session; a shell command could switch the plugin off in `.claude/settings.json`; an `env` entry in settings could disable the gate; deploying one file cleared the pending checks of the others.

## [1.13.0] - 2026-12-09
### Added
- Constructs that no decision, skill or existing code mentions are logged for the Tech Lead instead of being treated as violations.

## [1.12.0] - 2026-12-09
### Changed
- Apex structure rules (`Double`, `Database.executeBatch`, query or DML in loops) read the syntax tree, so letter case, spacing and comments no longer hide a violation.

## [1.11.0] - 2026-12-08
### Fixed
- Ten issues found in the end-to-end test with a clean install from GitHub on legacy code.

## [1.10.0] - 2026-12-08
### Changed
- The plugin is on by default in every Salesforce DX project. `"enabled": false` in `.negoptim-standards.json` turns it off for a project.

## [1.9.0] - 2026-12-08
### Added
- Pull request check in CI that looks only at changed lines.
- Per-rule switches (`off`, `warn`, `error`) in `.negoptim-standards.json`.

## [1.8.0] - 2026-12-08
### Added
- Label workflow with French translations and the task manifest rule.

## [1.7.0] - 2026-12-08
### Added
- After a successful deployment the deployed code becomes the new baseline.
- The plugin protects its own files from edits by Claude.

## [1.6.0] - [1.6.1] - 2026-12-08
### Added
- Commands that change a Salesforce org always need the developer's approval.

## [1.5.0] - 2026-12-08
### Added
- The matching skill is added automatically before each file write, chosen by file type and content.

## [1.4.0] - [1.4.1] - 2026-12-08
### Changed
- Only the code changed in the current session is checked, using a git snapshot taken at session start. Existing code is never reported.

## [1.3.0] - [1.3.2] - 2026-12-07 to 2026-12-08
### Added
- AI review: a separate read-only Claude session checks the changed code against the whole standard before a deployment.
- More rules, including the batch launch rule.

## [1.2.0] - 2026-12-07
### Added
- First published version: seven skills (Apex, data access, async, integration, LWC, legacy UI, metadata), the standards checker, the gate hooks and `find-helpers`.

## Repository changes (no new plugin version)
- 2026-12-17: repository README rewritten (latest release, install, auto-update, commands, review files) and this changelog added.
- 2026-12-16: commit history rewritten to remove co-author lines. Commit ids before that date changed; versions and content did not. If `claude plugin marketplace update negoptim` fails on an old install, remove the marketplace and add it again.
