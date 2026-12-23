# Changelog

All notable changes to the **negoptim-standards** plugin. Newest first. Versions follow `MAJOR.MINOR.PATCH`: a new feature raises the minor number, a fix the patch number.

To get a release: `claude plugin marketplace update negoptim`, then `claude plugin update negoptim-standards@negoptim`, then restart Claude Code. With auto-update on (see the [README](README.md)) it arrives by itself when Claude Code starts.

## [1.17.0] - 2026-12-23
**In short:** every new screen gets the same negOptim look and behavior, whatever its subject. The structure and behavior come from the display rules document of 2026-12-18 (rule families A to J); the colors and layout are the ULiT design style.

### Added
- Screen design in the LWC skill (section 10), the ULiT standard: header, KPI boxes, forms, tables with up to 3 group levels, totals in the group rows, history views, filters, search and multi-selection, status badges, empty values, messages, keyboard use. Decimals follow the scale of each field.
- New skill `negoptim-line-validation`, for screens where lines are validated one by one and sent together: read-only / to fill in / reference colors with their legend, checks of a line, sending bar, deadlines and overdue groups. It only adds to the ULiT standard.
- A shared UI kit of two modules: `c/negoptimUi` (colors, sizes and all `ui-*` classes, used with `@import 'c/negoptimUi';`) and `c/negoptimUiHelper` (one formatter per data type, search, grouped columns, group levels, multi-selection, date range). The plugin adds a module to the project the first time a component imports it, and never changes an existing one.
- Page header with ordered action buttons, KPI boxes, and filters that act only on Reset or Apply.
- Grid settings: used only when the ticket says the table is managed by them; the table then keeps their styles and picklist options, and the design checks leave that component alone.
- Tables fit the screen; a column is never narrower than 70px or than its longest word, and the table scrolls only when they do not fit. Totals are above the rows they sum.
- Checker warnings for new screens, shown right after an edit: about 30 design checks (`ui-kit`, `ui-table`, `ui-row`, `ui-card`, `ui-filter`, `ui-button`, `ui-badge`, `ui-format`, `ui-color`, `ui-size`, `ui-class`, `ui-override`, `ui-a11y` and others). They do not hold a deployment; `"rules": { "ui-*": "error" }` in `.negoptim-standards.json` makes them do so.
- Checker: `@AuraEnabled` methods are static (`apx-aura`), libraries are not imported as modules (`lwj-res`); a wired function not named `get…` is a warning (`lwj-wirefn`).
### Changed
- The rules hand-out before an LWC edit is two messages, coding rules and screen design, because each message has a size limit.
- The AI review does not review the plugin's own UI kit files. Each finding quotes its line and names a rule of the standard; one that cannot be proven is shown but does not hold a deployment. Design findings are advice, like the checker's.

## [1.16.0] - 2026-12-17
**Compared with 1.15.1, in short**
1. **More rules.** Before: Testing and CSS & SLDS were missing and 12 rules were only partly covered. Now: they are in the skills, with automatic checks for several (`System.assertEquals` is reported; use `Assert.areEqual`).
2. **Faster, cheaper AI review.** Before: the reviewer opened the rule files and code itself (about 20 s, $0.14). Now: one request with the rules and changed code (about 7 s, $0.04). Measured on small test cases.
3. **Lost findings fixed.** Before: a finding with a short file name could be dropped and the deployment went through. Now: it is kept.
4. **Less repeated text.** Before: rules Claude had already loaded could be sent again. Now: they are skipped, except after a compaction.

### Added
- The Tech Lead's Testing decisions in the Apex skill (with `references/testing.md`): `Assert` class, records from `TestDataFactory`, bulk / negative / `System.runAs()` cases, `HttpCalloutMock` or `Test.isRunningTest()` for callouts, `Test.startTest()` / `Test.stopTest()` for async work. LWC Jest tests: optional; a real test uses `createElement()`, `jest.mock()` and the wire adapter's `emit()`.
- The 12 CSS & SLDS decisions in the LWC skill. Most options are approved; not approved: camelCase or snake_case class names, `em`, double-dash SLDS modifiers (`slds-button--brand`), Font Awesome.
- Checker rules for what is not approved: `System.assert*` (`apx-assert`), `SeeAllData=true` (`apx-tcov`), `Test.getEventBus().deliver()` (`tst-async`), the Stub API (`apx-calltest`); LWC `.css` files are now checked: class names (`css-class`), `em` (`css-unit`), double-dash modifiers (`slds-mod`, also in HTML) and Font Awesome (`slds-icons`).
- Details that were missing from 12 decisions already in the skills: `@AuraEnabled` on wrapper properties, no shared base class except for global settings, no `Limits.get*` checks, `this.` for instance members, `@InvocableMethod` with only a label, upper-case `TRUE`/`FALSE` in queries, sharing rules and org-wide defaults not approved in place of `__Share`, batch settings loaded once in the constructor, no `AsyncApexJob` monitoring or `Database.RaisesPlatformEvents`, hard-coded base URL approved, `XMLHttpRequest` approved, confirmation before a new property in any code component's metadata XML.
### Changed
- The AI review is one request with no tools: the matching skills and the numbered changed code go in the request. About a third of the cost and half the time of the earlier tool-using session in our tests, with as many problems found. The reviewer can no longer read any file. A large change is split into several requests.
- The rules hand-out before an edit is not sent for a skill Claude has already loaded itself (sent again after a compaction).
- The rules follow the decision snapshot of 2026-12-17 (the decisions saved on 2026-12-14 included).
- The batch template uses `this.` for its instance members.
### Fixed
- The LWC skill shows the full negOptim loader CSS, the `.loader span` rule included (1.15.1 showed a shortened copy without it).
- The AI review no longer drops a finding whose file path the reviewer wrote in short form (for example `InvoiceServices.cls`); before, such a finding was discarded as "not a changed line" and the deploy went through.
- The skill text sent before an edit no longer includes the skill's front matter (about 550 characters each), so the Apex and SOQL rules keep room under the size limit.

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
