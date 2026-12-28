---
name: negoptim-toolkit
description: negOptim standard for boxes with figures (KPI, indicators, totals on top of a screen) and for the negOptim Toolkit package (nToolkit, indicatorsBox, aggregateBoxes). Load it before anything else, also before asking questions, as soon as a request mentions the Toolkit, nToolkit, indicatorsBox, KPI boxes or boxes with figures. It decides between the Toolkit box and our own ui-kpi box, says how to configure each, and what to ask the user. Use it together with negoptim-lwc.
---

# negOptim Toolkit and boxes with figures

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

The Toolkit (`nToolkit`) is a package of ready-made components. `indicatorsBox` shows number fields of a record. Our own box (`ui-kpi`) has the same layout and shows any value. Load `negoptim-lwc` too.

## MUST rules

### 1. Which box [box-choice]
**First check the org** the screen is for, once (`scripts/` is two folders above this skill):
```
node <this skill's folder>/../../scripts/boxes-org.mjs <org alias>
```
| Case | Build |
|---|---|
| The user asks for custom boxes, or not to use the Toolkit | `ui-kpi`. No check needed, and no `nToolkit` in the code |
| A figure is a total, a count, calculated, or follows the filters of a table | `ui-kpi`: the Toolkit box cannot receive a value. Say so when the user asked for the Toolkit |
| `Boxes: TOOLKIT`, and every figure is a number, currency or percent field of a record (formula and roll-up too) | Toolkit box |
| The user asks for the Toolkit, it is installed with the older layout | Toolkit box, as asked. Say that its look is the older one until the package is updated, and offer `ui-kpi` |
| The user asks for the Toolkit, it is not installed | `ui-kpi`, and say why |
| `Boxes: CUSTOM` and the user did not name a kind; or no org to check | `ui-kpi` |

One row of boxes has one kind: when one figure needs `ui-kpi`, the whole row is `ui-kpi`. Never create or change a component of the Toolkit, and never copy its code into the project.

### 2. Ask before writing [box-ask]
Only what the request and the project do not answer, **in one go**: which record or object, which figures (field API names, or how a total or count is made), and nothing else. Name the defaults in the same message: side by side, teal, label of the field, at most 4 on a screen. No questions possible: use what is certain and list the assumptions.

### 3. Toolkit box [ui-kpi]
```html
<nToolkit-indicators-box record-id={recordId} description={labels.LBL_Contract_Figures} fields-stack-orientation="Horizontal"
    field1="Total_Cost__c" render1 background-color1="#007E75"
    field2="Rate__c" render2 background-color2="#007E75"></nToolkit-indicators-box>
```
- Up to 6 fields. **`renderN` for each one**, or the box is not shown. The label is the label of the field; the box reads the value itself, so no Apex.
- `icon-name1="utility:money"` only when the script says `Boxes: TOOLKIT`: the older version does not have it.
- A color by limit: `greater-than-value1` with `greater-than-color1`, `less-than-value1` with `less-thancolor1`.
- A text, date or picklist field shows its label without a value: not possible here.
- Our CSS cannot change it: put no `ui-kpi` class on or around it.
- The screen then needs the Toolkit in every org: say it in the summary. In the source of negOptim Core itself ask first, because it adds a dependency to the package.
- Not `nToolkit-aggregate-boxes`: it sends its query from the browser.

### 4. Own box [ui-kpi]
Between the header and the filters, always this markup, no own class or color:
```html
<div class="ui-kpis">
    <div class="ui-kpi">
        <span class="ui-kpi-icon"><lightning-icon icon-name="utility:money" size="large"></lightning-icon></span>
        <div class="ui-kpi-label">{labels.LBL_Total_Cost}</div>
        <div class="ui-kpi-value">{totalCostText}</div>
    </div>
</div>
```
- Values with the formats of `c/negoptimUiHelper` (`formatPrice`, `formatQuantity`). Empty: `—`.
- Total of a Grid Settings table: `column.total` (needs `showInTotal` in the template). Counts: own Apex in user mode, never the rows of the page.

### 5. Colors, both kinds [ui-color]
Teal `#007E75` for every box. Another color only with a meaning: amber `#C4932A` to review (`ui-kpi-review`), red `#D92D20` below 0 or refused (`ui-kpi-negative`). Never a color per type of field.

### 6. Other components of the Toolkit
`fileUploader`, `fileExplorer`, `documentsPreview`, `imageViewer`, `reportViewer`, `imageBanner`, `landingPage`, `toggleWidget` exist, but their options are not documented here: do not guess them. Say that the component exists and ask the user for its documentation or an example.

## Workflow
1. Section 1: the org, then the kind. 2. Section 2: ask what is missing, once. 3. Build. 4. In the summary: which kind of box and why, and what to check in the org.
