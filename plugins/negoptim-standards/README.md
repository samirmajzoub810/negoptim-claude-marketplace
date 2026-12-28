# negoptim-standards (Claude Code plugin) v1.20.0

The negOptim company coding standard for Salesforce: ten Claude Code skills, a standards checker and an AI reviewer. Claude fixes what an approved alternative can fix before deploying; where no approved alternative fits, it documents why and continues. Nobody waits for the Tech Lead. Approved by the Senior Tech Lead (decision snapshot 2026-12-07).

| Part | What it does |
|---|---|
| 10 skills | Guide Claude while it writes: `negoptim-grid-settings` (only when the request mentions Grid Settings: loaded from the request itself, asks for what is missing), `negoptim-toolkit` (boxes with figures: when the request mentions the Toolkit, KPI or boxes; checks the org, then uses the Toolkit box or our own), `negoptim-line-validation` (only for screens with line validation and sending), `negoptim-apex`, `-data-access`, `-async`, `-integration`, `-lwc`, `-legacy-ui`, `-metadata`. Loaded automatically when a task matches. |
| Org protection (`org-guard.mjs`, `gate.mjs`) | Before a command that changes an org, validates or runs tests, the plugin reads the type of the target org from Salesforce (edition, sandbox); aliases and URLs prove nothing. **Production, sandboxes and orgs it cannot verify always ask**, for changes, validations and tests; an approval covers one command. In modes that do not ask (auto, bypass) such a command is refused. **Developer Edition**: validations and tests run; changes ask, unless the final switch `LET_APPROVED_DEVELOPMENT_ORGS_THROUGH` in `scripts/org-guard.mjs` is on (it is, since 1.19.0) and a person approved the org with `/negoptim-standards:approve-org [alias]` (once per machine; `:remove-org`, `:list-orgs`). Creating or deleting orgs, data and components always asks. The CLI is recognised however it is called (`sf`, `sfdx`, quoted, by full path, `npx @salesforce/cli`, npm scripts). Queries and retrieves never ask. Limit: a script that calls the Salesforce API itself is not seen; for production, use a login without deploy rights. |
| `scripts/context-hook.mjs` | Before a write, adds the matching negOptim rules for that file type (Apex, LWC, metadata, …) to Claude's context, once per skill per session (again after compaction), so the rules apply to the language actually being written. In every Salesforce DX project where the gate is on. |
| `scripts/find-helpers.mjs` | Lists which negOptim helpers (`NegoptimHelper`, `NegoptimBatch`, `BatchFactory`, `c/appHelper`) exist in the project and the org, so Claude reuses them instead of guessing. |
| Shared styles (`scripts/kit-css.mjs`, `scripts/ui-kit.mjs`) | The ULiT look is in four CSS modules: `c/negoptimUiBase` (every screen), `c/negoptimUiTable`, `c/negoptimUiForm` and `c/negoptimUiBox`, with the functions in `c/negoptimUiHelper`. When Claude finishes and before a deployment, the plugin sets the imports of the changed components from the `ui-*` classes they use, and adds the modules that the project does not have. An existing module is never changed. A screen that already used the older single file `c/negoptimUi` keeps it. Commit the added folders with your component. |
| `scripts/check-standards.mjs` | Scans Apex, triggers, LWC and metadata. Prints each finding with its decision id and the approved alternative. Apex structure rules (`Double`, `Database.executeBatch`, SOQL/DML in loops) are checked on the syntax tree with the bundled apex-parser (`apex-ast.mjs`), so case, spacing, comments and strings do not matter; a call in a loop to a method of the same file that queries or writes is a warning. Other rules are text patterns, which also serve as fallback for a file that cannot be parsed. `--changed` reports only the lines the gate checks (what Claude and developers should run); `--diff <ref>` only a pull request's lines. |
| `scripts/ai-review.mjs` | Before a deployment, a separate read-only Claude session reviews the files changed since the last approved review against the skills, for judgment rules a script cannot check (parallel helpers, sums in Apex instead of aggregates, missing ApexDoc, …). Blocks on violations. |
| Gate (hooks) | **On by default** in every Salesforce DX project (a folder with `sfdx-project.json`), in **advise mode**: the checker runs when Claude finishes (findings it has not seen yet, in files that changed since the last finish, go back to it, once per finish; what is still left is shown to the developer) and before every deploy command (checker and AI review; the findings go to Claude and into the developer's deploy prompt). Nothing is checked after a single edit. A deploy waits only for findings that an approved alternative can fix: Claude fixes them, or documents why no approved alternative fits (section 3), and retries. Nothing else blocks: not undecided syntax, not documented cases, and not a review that could not run. `"enforcement": "block"` in `.negoptim-standards.json` is stricter: Claude is also sent back for errors it has already seen, and a check that cannot run blocks; `"enabled": false` turns the plugin off for a project. Org changes still ask the developer. Claude cannot edit the gate's files or state, run the gate's scripts, reset the baseline, or turn the plugin or hooks off in Claude Code settings. |
| `scripts/scope.mjs` | Decides what changed: everything since the starting point, which is the latest commit when the first session on a branch starts. Later sessions keep it while only local commits are made, so work spread over several sessions is still checked before it is deployed, committed or not. After a pull, merge or checkout, the next session starts from the latest commit. Only added or modified lines are checked, and existing code is never reported. Uncommitted work from before the session is checked too: the developer is told at the start, and committing it takes it out. Without git, whole files modified since the session started are checked. |
| Commit after a deployment (`scripts/deploy-commit.mjs`) | When a real deployment succeeds (the developer approved it), the plugin commits the deployed files, and only those, on the present branch, and never pushes. That commit is the new starting point, so the next ticket can continue in the same session. The files are read from the deployment's output, or else from the paths or components the command names. When they are not known, a merge is in progress, no branch is checked out or the project's commit hook refuses, nothing is committed and the developer is told. Dry runs, validations, failures and interrupted commands never commit. If other changed code does not pass the checker, the starting point stays. |
| `templates/negoptim-standards.yml` | GitHub Actions check for pull requests, using the checker from the target branch. |

## 1. Install (each developer, once)
```bash
claude plugin marketplace add samirmajzoub810/negoptim-claude-marketplace
claude plugin install negoptim-standards@negoptim
```
The repository is public: no GitHub account or invitation is needed. In a repository set up with section 2, Claude Code offers the marketplace and plugin when the folder is trusted.
Restart Claude Code and check `/skills` (ten `negoptim-*` skills) and `/hooks`. From then on the gate is on in every Salesforce DX project you open; nothing else to set up. Its local state goes in `.negoptim/`, which ignores itself in git.
Update: `claude plugin marketplace update negoptim`. Requires Node.js 18+.

## 2. Set up a repository for the Tech Lead's settings and CI (a person does this once)
The gate already works without this step. Do it in the shared repositories, so the Tech Lead can manage the settings and pull requests are checked:
```bash
node ~/.claude/plugins/<…>/negoptim-standards/scripts/init-project.mjs .
```
`claude plugin details negoptim-standards` shows the install path. This creates:
- `.negoptim-standards.json`, the Tech Lead's settings (`rules`, `aiReview`, `enabled`);
- `.negoptim-known-syntax.json`, the constructs the code already uses (see section 8);
- `.negoptim-baseline.json`, which records today's existing violations so legacy code does not block work. New code, and new copies of old violations, still fail;
- `.negoptim-exceptions.json`, the approved exceptions;
- `standards/` (the checker, `apex-ast.mjs`, the bundled parser and its licence) and `.github/workflows/negoptim-standards.yml`, for CI;
- `.claude/settings.json` (merged, nothing removed): offers the `negoptim` marketplace (GitHub) and the plugin to every teammate who opens the repository, and lets Claude read the plugin's skill templates without asking each time. `--marketplace owner/repo` sets another marketplace repository;
- `.negoptim/` in `.gitignore`.

The CI workflow checks only the lines a pull request adds or modifies (`--diff origin/<target branch>`, from the merge base), so existing code is never reported. A new file is checked whole; a renamed file without edits is not checked. The checker and the per-rule switches are taken from the target branch, so a pull request cannot weaken its own check.

Commit them, put `.negoptim-*.json`, `standards/`, `.claude/settings.json` and the workflow under the Tech Lead in `CODEOWNERS`, and make the "negOptim standards" check required in branch protection.

## 3. The review folder: `negoptim-review/`
Everything the plugin writes for people is in one folder at the project root, created at the first session and committed to git. Every file is a table, and none repeats what git already shows.

| File | What it holds | Written |
|---|---|---|
| `negoptim-review/REVIEW.md` | The state of the code changed since the last deployment: **Not fixed** (rule, issue, why) and **Checked and passed** (rules per area) | At every check before a deployment or validation, overwritten; the deploy result is added to its first line. Its history is in git. |
| `negoptim-review/undecided.md` | Every case the standard does not settle yet, one row each, for the Tech Lead | When new syntax is found (the plugin) or a rule cannot be followed (Claude, with its reasons) |
| `negoptim-review/AUDIT.md` | The same tables for existing code | Only when a person runs `/negoptim-standards:audit` |

`/negoptim-standards:check`, `/negoptim-standards:fix`, and the check when Claude finishes report in the chat only. The developer is told on screen where the files are at session start. Claude cannot edit `REVIEW.md` or `AUDIT.md`.

**Undecided cases, never blocking:**
- **New syntax** that no rule mentions: Claude uses it and keeps working. The plugin adds a row (the checker for Apex, the AI reviewer for every file type).
- **A rule that cannot be followed here** (for example `NegoptimHelper.checkFLS`, which is not global when negOptim is installed as a managed package): Claude keeps its code, adds a row of Type `rule cannot be followed` with the rule, the file, why the code needs it and each approved option it checked, and continues. That finding is then a warning and does not hold a deploy. The AI reviewer checks each such row: if an approved option does fit, the deploy waits until Claude uses it.
- **Tech Lead:** set each row's Status to `approved`, `banned` or `alternative added` and update the skills. `banned` and `alternative added` rows no longer let the code through.

To accept a case permanently for one file without changing the skills, a person adds an entry to `.negoptim-exceptions.json` (then the finding disappears):
```json
[{ "id": "apx-perm", "file": "force-app/main/default/classes/X.cls", "reason": "…", "approvedBy": "Tech Lead name", "date": "2026-12-08" }]
```
Entries without `approvedBy` and `reason` are ignored. If the decision should change for everyone, update the standard and rebuild the plugin instead.

## 4. AI review
Set in `.negoptim-standards.json`: `"aiReview": "required"` (default) or `"advisory"` run the review before deploys, `"off"` skips it. A developer can switch it off for themselves in one project with `/negoptim-standards:validation off ai` (section 9): the rule checker still runs, the developer is told that the code had no AI review, and `/negoptim-standards:check` still runs one. Its findings hold a deploy until fixed or documented; a review that cannot run does not block (with `"enforcement": "block"` and `"required"`, it does). Only files changed since the last approved review are reviewed (state in `.negoptim/reviewed.json`). The review covers the whole standard, including different ways of writing a rule the pattern checker also covers (for example a query inside a helper that a loop calls). Problems the checker already reports, baseline entries and approved exceptions are not reported again. Each review is a `claude -p` call with Claude Sonnet 5.6 (`claude-sonnet-5-6`), read-only tools and a $3 cap. Measured in the end-to-end test: 15–18 seconds and about $0.20 per review, typically 1 to 3 reviews per ticket (a fixed file is reviewed again). The prompt goes in on stdin, so quotes and special characters in code reach the reviewer unchanged. Every review leaves an audit file in `.negoptim/reviews/` (prompt, changed lines, raw answer, time) and a line in the findings log with model, seconds and cost. `NEGOPTIM_CLAUDE_BIN` points to another `claude` executable if it is not on PATH.

The AI review runs only before deployments that Claude runs. Deployments made outside Claude Code (VS Code, a terminal) are not reviewed; the pull request check (pattern checker) is the backstop.

## 5. Per-rule switches (Tech Lead)
The Tech Lead can change how one decision is enforced in a project, in `.negoptim-standards.json`:
```json
{ "aiReview": "required", "rules": { "apx-perm": "off", "cfg-api": "error", "lwc-properties": "warn" } }
```
- `"off"`: not reported by the checker, the gate, the AI review or CI.
- `"warn"`: reported, never blocks.
- `"error"`: blocks, and turns a warning rule into an error.

Any other value, or a file that is not valid JSON, stops the check (fail closed). A rule id the checker does not know is named in a `NOTE` line, and nothing is switched. Claude cannot edit this file. For one file only, use an exception (section 3) instead.

## 6. Findings log
Each gate run appends to `.negoptim/findings.log` (JSON lines: time, file, line, decision id, message). CI uploads it as an artifact.

## 7. Checking your own changes
`node <plugin>/scripts/check-standards.mjs --changed force-app` reports exactly what the gate will check (in a repository set up with section 2: `node standards/check-standards.mjs --changed force-app`). At session start the gate tells Claude this command, so Claude does not mistake existing problems for its own.

## 8. Syntax no decision covers
A rule can only catch what someone wrote it for. For Apex, the plugin also notices constructs that no decision, skill or existing code of the project mentions: an annotation, a platform class or type, or a statement such as `System.runAs`. It never blocks on them and never interrupts the developer.

- The checker prints them as `INFO [undecided]` lines. The gate adds those on the lines changed in the session as rows of **`negoptim-review/undecided.md`** (section 3): one row per construct, with where it was seen and a Status for the Tech Lead. Existing rows and statuses are never overwritten. The AI reviewer adds the same kind of row for LWC, metadata and Flow files.
- The approval prompt for a deployment says how many were logged. The developer sends the file to the Tech Lead.
- **What counts as known:** the skills’ text, the project’s own classes and objects, and everything the code already uses, which `init-project.mjs` records once in **`.negoptim-known-syntax.json`**. On negOptim’s 598 Apex files, learning from 90% and checking the rest, about 4% of files would log anything.
- **To approve a construct:** add its lower-case name to `known` in `.negoptim-known-syntax.json` and add a row to the skill. **To ban it:** add a rule to the checker. Then set the row's Status. Claude cannot edit the known-syntax file.
- It is active only in repositories that have `.negoptim-known-syntax.json`. `"undecidedSyntax": "off"` in `.negoptim-standards.json` switches it off. It does not run when a file cannot be parsed.

## 9. Slash commands
The checks still run by themselves before every deployment Claude starts and when Claude finishes. These commands add a manual way in, for sessions that never deploy:

| Command | What it does |
|---|---|
| `/negoptim-standards:check` | Runs the rule scanner and the AI review on the code changed since the starting commit. Results in the chat; no file. |
| `/negoptim-standards:validation [on\|off] [checker\|ai]` | Turns the automatic checks on or off, for you in this project: both, or only the one you name (`off ai`, `off checker`). Without an argument it shows the setting. With the checker off, a deployment no longer waits for rule violations; the code stays pending and is checked when the checker is on again. No effect in strict mode, and none on the approval of org commands. |
| `/negoptim-standards:changes` | Says which commit your code is compared with, why, and what has changed since. |
| `/negoptim-standards:fix` | Fixes what the last check or audit of this session found, following each approved replacement, then re-checks the same code and shows what was fixed and what is left, with the reason. **It refuses to start when no check has run in this session**: the prerequisite runs before Claude sees the command. |
| `/negoptim-standards:audit [folders or files] [--ai]` | **By hand only.** Checks whole files, existing code included (default: the whole project), and writes `negoptim-review/AUDIT.md`. For refactoring legacy code to the standard. The AI review runs when folders or files are named or with `--ai`, because a whole-project AI review can be slow and expensive. |

The report format is described in section 3. Undecided constructs go to `undecided.md`, not into the findings, and are not offered as fixes.

The commands are user-only (`disable-model-invocation`), so Claude never runs them on its own. A run of the AI review costs about $0.20 to $0.45 and 15 to 60 seconds, from your own Claude usage; a review that already passed for exactly the same code is not asked again.

## 10. Changes that need your confirmation
When Claude adds `@api` to an LWC JavaScript file, `global` to Apex, or a new `<property>` to an LWC `js-meta.xml`, Claude Code asks you first (Tech Lead rule). In auto or bypass mode the edit is refused and Claude asks you in the chat instead; add it yourself or switch to default mode if you agree.

## Limits
- The checker matches text patterns; the AI review covers judgment rules but is an LLM and can miss or over-report. Human review stays for design and business logic.
- It knows only the approved decisions. Syntax it has no rule for is not flagged as "new".
- Hooks run on the developer's machine and can be turned off by someone with local admin rights; CI is the gate that cannot be skipped. For company-wide enforcement, deliver the plugin through managed settings.
- Org-change detection reads the command text. A deployment hidden in a script file with another name, or sent to the API by other means, is not recognised; managed `permissions.deny` rules close that gap.
- Scripts & CI have no company decision (the Tech Lead said on 2026-12-10 they do not need to be covered). Pending topics (constructor order, `checkCompletedBatches`, object instantiation formatting, `lwh-a11y`, LWC grid template) are in the skills or left to the surrounding code.
