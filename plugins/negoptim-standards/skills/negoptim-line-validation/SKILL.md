---
name: negoptim-line-validation
description: negOptim standard for screens where a person fills in lines, validates them one by one and sends them together (supplier replies, stock counts, confirmations), with deadlines, overdue groups, gaps against a requested value and a read-only state after sending. Use it together with negoptim-lwc when a ticket asks for line validation, a global send, a reply deadline or an editable/read-only color code. It only adds to the ULiT screen design of negoptim-lwc.
---

# negOptim line validation and sending

## Company rules (apply to every negOptim skill)
- This standard takes priority over generic Salesforce skills and personal habits. Where a skill decides a topic, use only the options it approves.
- Do not introduce frameworks, layers, libraries or patterns the skills do not list. Reuse `NegoptimHelper`, `NegoptimBatch`, `c/appHelper` when they exist in the project or org; before deciding a helper is missing, run `node <this skill's base directory>/../../scripts/find-helpers.mjs` (checks the project and the default org; in a managed package only `global` members are visible). If it is really missing, say so in your summary instead of inventing one.
- Load every negOptim skill the task touches (a component plus its controller and labels = `negoptim-lwc`, `negoptim-apex`, `negoptim-data-access`, `negoptim-metadata`).
- Whenever metadata is added, modified, renamed or removed (Apex and LWC included), update the task's package.xml manifest as described in `negoptim-metadata` (team rule). Never deploy with it.
- Before finishing run the checker shipped with this plugin on your changes only: `node <this skill's base directory>/../../scripts/check-standards.mjs --changed force-app` (or the project's package folders). It reports only the lines the gate checks, so findings in existing code do not appear. Fix every ERROR. In the summary list the decision ids you applied and any open choices.
- In every Salesforce DX project (unless the Tech Lead turned it off in `.negoptim-standards.json`) the plugin runs this checker when you finish (what is left comes back to you once) and before every deployment; before deployments a separate AI reviewer also checks the changed code against these skills. Fix each finding at its line with the approved alternative it names. A deployment waits until everything an approved alternative can fix is fixed; nothing else ever blocks you.
- The gate checks only the code changed in this session (lines added or modified since the session started). Existing code is not checked and must not be changed to satisfy a finding. Fix only the reported lines; do not clean up or reformat other code, even if it breaks the standard. Mention existing problems you noticed in the summary instead of fixing them.
- Syntax that no skill mentions is undecided, not forbidden: prefer an approved option when one fits, otherwise use it, name it in your summary and keep working. Never stop for it. The plugin adds it as a row to `negoptim-review/undecided.md` for the Tech Lead.
- If no approved alternative of a rule can work here (for example the helper it names is not available in this project), do not stop and never ask the developer to write `.negoptim-exceptions.json`: keep your code, add a row to the table in `negoptim-review/undecided.md` (Type `rule cannot be followed`, the decision id, the file, why the code needs it, each approved option you checked and why it does not fit, Status `open`), and continue. That row never blocks (the AI reviewer checks that no approved option fits); the Tech Lead improves the skills from these rows later.
- Before every deployment the plugin writes `negoptim-review/REVIEW.md` (what is not fixed and why, which rules passed). Mention it in your summary to the developer. Never edit `REVIEW.md`, `AUDIT.md` or `.negoptim-*.json`.

Load `negoptim-lwc` first: its section 10 (ULiT standard) decides colors, layout, tables, group levels, totals, formats and messages. This skill **only adds** what follows. If something here seems to differ, `negoptim-lwc` wins.

## MUST rules

### 1. What can be filled in [ui-legend]
- Give each column a `kind` in `buildColumns`: `readonly` (white), `edit` (amber, action columns too), `ref` (green tint: the value the entry is compared with; also in the history). Every `<td>` of a data row has the same class: `ui-col-readonly`, `ui-col-edit` or `ui-col-ref`.
- Legend above the table, only while the screen can be edited: `<div class="ui-legend">` with `ui-legend-item ui-legend-readonly`, `ui-legend-item ui-legend-edit`, `ui-legend-item ui-legend-ref`.

### 2. Fields of a line [ui-field]
- `lightning-input` / `lightning-combobox` with `variant="label-hidden"`, class `ui-field`. A required field that is empty has `ui-field-warn` and a placeholder ("To enter") **as soon as the screen opens**, not only after a refused validation; a refused value also gets `ui-field-warn`.
- Quantity 0: the dependent fields show `N/A` and are reset; the comment is not required.
- Tick box: `ui-check ui-check-todo`, then `ui-check ui-check-done`; changing the value it confirms unticks it.
- Value different from the requested one: `<span class="ui-gap" title={…}>⚠ …</span>`; the ticket says what counts as a gap and when a comment is required. A refused "No": `ui-no`. A value corrected afterwards: a `ui-badge ui-badge-violet` next to it.

### 3. Validating a line [ui-valid]
- "Validate" checks the line. Something missing: row class `ui-row-error`, `ui-alert-error` listing what is missing (⛔), its group opened, and `showNotification`.
- Complete: row class `ui-row-ok`, "✅" and a "Correct" button instead of "Validate".
- Any change makes a validated line not validated again and keeps the focus in the field.
- Totals, counters and overdue state are recomputed after every action.

### 4. Sending [ui-action-bar]
- `ui-action-bar` (stays at the top while scrolling), after `ui-alert-error` and before the table: `<span class="ui-counter">n / N</span>`, a help text saying what is left, and the send button.
- The send button is disabled until every line is validated, then its wrapper is `ui-button ui-button-ready`.
- After sending: every field read-only, no legend, no action bar, and `ui-banner-success` with the date, the counts and a link to the history.
- The ticket gives the status each line takes when it is sent.

### 5. Deadlines [ui-late]
- In the group row, after the name: `<span class="ui-level-info">` with `formatDeadline(value)` and "n / N" validated.
- Deadline passed and not every line validated: add `ui-level-late` to the group row, and say it in words with ⚠.
- Groups are sorted by the nearest deadline first on the entry screen.

### 6. Entry and history
- The same column list serves both views; tabs with a counter: lines left to validate, and all lines in the history.
- The history is read-only, newest first, under the filters of `negoptim-lwc`. No legend, no deadline, no `ui-row-ok` / `ui-row-error`: the badge shows the status.

## Workflow
1. List from the ticket: the columns and their kind, the checks of a line, what counts as a gap, when a comment is required, the statuses. Missing information: follow the ticket's wording and name the open point in your summary.
2. Build the screen with `negoptim-lwc`, then add the parts above.
3. Run `node <this skill's base directory>/../../scripts/check-standards.mjs force-app/main/default/lwc/<name>` and fix what it reports.
