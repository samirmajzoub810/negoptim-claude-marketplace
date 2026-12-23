---
name: negoptim-lwc
description: negOptim company standard for Lightning Web Components - bundle structure with properties.js, labels, Apex calls (initData/loadData with .then), wire naming, toasts through c/appHelper, template directives, base components and slds-table, CSS and SLDS classes, screen design (forms, editable tables, collapsible cards, history views, filters, messages, empty states), Jest tests, naming and formatting. Use whenever you create or change any LWC (.js, .html, .css, js-meta.xml) in a negOptim project. Takes priority over generic LWC skills.
---

# negOptim LWC standard

## Company rules (apply to every negOptim skill)
- This standard takes priority over generic Salesforce skills and personal habits. Where a skill decides a topic, use only the options it approves.
- Do not introduce frameworks, layers, libraries or patterns the skills do not list. Reuse `NegoptimHelper`, `NegoptimBatch`, `c/appHelper` when they exist in the project or org; before deciding a helper is missing, run `node <this skill's base directory>/../../scripts/find-helpers.mjs` (checks the project and the default org; in a managed package only `global` members are visible). If it is really missing, say so in your summary instead of inventing one.
- Load every negOptim skill the task touches (a component plus its controller and labels = `negoptim-lwc`, `negoptim-apex`, `negoptim-data-access`, `negoptim-metadata`).
- Whenever metadata is added, modified, renamed or removed (Apex and LWC included), update the task's package.xml manifest as described in `negoptim-metadata` (team rule). Never deploy with it.
- Before finishing run the checker shipped with this plugin on your changes only: `node <this skill's base directory>/../../scripts/check-standards.mjs --changed force-app` (or the project's package folders). It reports only the lines the gate checks, so findings in existing code do not appear. Fix every ERROR. In the summary list the decision ids you applied and any open choices.
- In every Salesforce DX project (unless the Tech Lead turned it off in `.negoptim-standards.json`) the plugin runs this checker after each edit, before every deployment and when you finish; before deployments a separate AI reviewer also checks the changed code against these skills. Fix each finding at its line with the approved alternative it names. A deployment waits until everything an approved alternative can fix is fixed; nothing else ever blocks you.
- The gate checks only the code changed in this session (lines added or modified since the session started). Existing code is not checked and must not be changed to satisfy a finding. Fix only the reported lines; do not clean up or reformat other code, even if it breaks the standard. Mention existing problems you noticed in the summary instead of fixing them.
- Syntax that no skill mentions is undecided, not forbidden: prefer an approved option when one fits, otherwise use it, name it in your summary and keep working. Never stop for it. The plugin adds it as a row to `negoptim-review/undecided.md` for the Tech Lead.
- If no approved alternative of a rule can work here (for example the helper it names is not available in this project), do not stop and never ask the developer to write `.negoptim-exceptions.json`: keep your code, add a row to the table in `negoptim-review/undecided.md` (Type `rule cannot be followed`, the decision id, the file, why the code needs it, each approved option you checked and why it does not fit, Status `open`), and continue. That row never blocks (the AI reviewer checks that no approved option fits); the Tech Lead improves the skills from these rows later.
- Before every deployment the plugin writes `negoptim-review/REVIEW.md` (what is not fixed and why, which rules passed). Mention it in your summary to the developer. Never edit `REVIEW.md`, `AUDIT.md` or `.negoptim-*.json`.

Decision ids in brackets. Closed lists: use only approved options.

## MUST rules

### 1. Bundle structure [cx LWC Structure and properties, lwj-name]
```
invoiceManager/
  invoiceManager.js
  invoiceManager.html
  invoiceManager.css
  invoiceManager.js-meta.xml
  properties.js        <- labels, object/field API names, resources, constants
```
- Component name: lowerCamelCase **derived from its Apex controller**: `InvoiceManagerController` → `invoiceManager`.
- `properties.js` imports and exports every label, schema import, static resource and constant. The component imports them: `import { labels, API_NAMES, RESOURCES, PAGE_SIZE } from './properties';`. Child components may have their own `properties.js`.
- Label object is named `labels` (camelCase); each key is the label import `LBL_Xxx` / `MSG_Xxx`.
- Schema imports: object `<ObjectApiName>_OBJECT` (`import Invoice_OBJECT from '@salesforce/schema/Invoice__c';`); field = field API name (`import FiscalYear__c from '@salesforce/schema/Invoice__c.FiscalYear__c';`); on a name clash `<Object>_<Field>` (`Invoice_Name`). Packaged schema: leave the namespace out of the variable name: `import Template_OBJECT from '@salesforce/schema/nTemplate__Template__c';`, `import SendEmailWhenPrinting__c from '@salesforce/schema/nTemplate__Template__c.nTemplate__SendEmailWhenPrinting__c';`.
- Full template: `assets/properties.js.template`.

### 2. No hard-coded user text [lwh-text, lwj-name]
Every visible string (titles, button labels, column labels, messages, empty states, alternative text) is a custom label used as `{labels.LBL_Xxx}` in HTML or `labels.LBL_Xxx` in JS. Before creating a label, look for an existing one with the same meaning and reuse it; every label needs a French translation. Follow the label workflow in `negoptim-metadata`.

### 3. Loading state [cx LWC Loading, lwj-state]
The loading flag is named `isLoading`: `@track isLoading = true;` while data loads. Show the negOptim loader: copy its CSS from `assets/negoptimLoader.css` into the component's `.css` unchanged; `<lightning-spinner>` and home-made spinners are not approved:
```html
<template lwc:if={isLoading}>
    <div class="slds-spinner_container greyBg">
        <div class="loader slds-spinner_container slds-align_absolute-center"></div>
    </div>
</template>
```
<!-- loader-css -->
The loader CSS, to copy unchanged (no need to open the asset):
```css
/* negOptim loader: add to the component's .css file */
.loader {
    position: absolute;
    width: 50px;
    height: 50px;
    border-radius: 50%;
    background: linear-gradient(0.4turn, rgb(210 215 48), rgb(12 180 186), rgb(255, 255, 255));
    animation: animate 1.2s linear infinite;
}

.loader span {
    position: absolute;
    width: 100%;
    height: 100%;
    border-radius: 50%;
    background: linear-gradient(0.4turn, rgb(210 215 48), rgb(12 180 186), rgb(255, 255, 255));
}

.loader:after {
    content: '';
    position: absolute;
    top: 10px;
    left: 10px;
    right: 10px;
    bottom: 10px;
    background: #f1f1f1;
    border-radius: 50%;
}
```
<!-- /loader-css -->

### 4. Calling Apex [lwj-async, lwj-wirefn, lwj-adapters]
- Start-up sequence: `connectedCallback()` calls `this.initData()`. `initData()` calls the Apex `initData` (settings, options, metadata) with `.then(...)`, then calls `this.loadData()` for the rows. Template: `assets/component.js.template`.
- Imperative calls use **Promise `.then().catch()`**. `async`/`await` is **not approved**.
- `@wire` is approved (wired property or wired function). Wired functions are named `get<Object><What>` (`getInvoiceRecord`, `getInvoiceObjectInfo`). When a component uses wires and `initData`, all wires must have returned before `initData()` runs.
- LDS adapters approved: `getRecord`, `getObjectInfo`, `getPicklistValues`, `CurrentPageReference`. Not approved: GraphQL wire, `refreshApex()`.
- Apex returning a JSON `String` is parsed with `JSON.parse(result)`.
- Waiting for a batch to finish: `checkCompletedBatches(this, batchId, false).then(…).catch(…)` imported from `c/appHelper`. Do not write your own polling.
- Class layout: getters (and setters) together, right before the first `@wire`.

### 5. Errors and messages [lwj-err]
Check a value for null before using it (`if (contact != null)`, `?.`, `??`).

Show errors and confirmations with `showNotification(this, title, message, variant)` imported from `c/appHelper`, or `LightningConfirm` / `LightningAlert` for dialogs. Not approved: `ShowToastEvent`, `lightning/toast`, `console.log`.
```js
import { showNotification } from 'c/appHelper';
…
.catch(error => {
    this.isLoading = false;
    showNotification(this, labels.LBL_Error, error?.body?.message || error?.message, 'error');
});
```

### 6. Template [lwh-*]
| Topic | Approved | Not approved |
|---|---|---|
| Conditions [lwh-cond] | `lwc:if` / `lwc:elseif` / `lwc:else` | `if:true` / `if:false` |
| Lists [lwh-loop] | `for:each` + `for:item` + `key` | `iterator:` |
| Data grids [lwh-base] | Lightning base components; HTML `<table class="slds-table …">` for grids | `lightning-datatable`, hand-written SLDS blueprint markup for components that exist as base components |
| Classes [lwh-class] | static classes, class getters, `data-id`, `data-*` | — |
| Dynamic [lwh-dyn] | `lightning-formatted-rich-text`, `lwc:is`, `lwc:spread` | `innerHTML`, `lwc:dom="manual"`, light DOM |
| Forms [lwh-form] | `lightning-record-edit-form`, `lightning-input`/`combobox`, `lightning-formatted-*` | — |
| Amounts, percentages | `<lightning-formatted-number value={amount} format-style="currency" currency-code={currencyCode}>`; `format-style="percent"` | the bare number, a typed `$` / `%` |
| Dialogs [lwh-modal] | `LightningConfirm` / `LightningAlert`, SLDS modal markup | `LightningModal` |

### 7. JavaScript [lwj-*]
| Topic | Approved | Not approved |
|---|---|---|
| Declarations [lwj-decl] | `const`, `let` | `var` |
| Functions [lwj-func] | class methods, arrow functions | `function` keyword |
| Equality [lwj-eq] | `===`/`!==`, `==`/`!=` | — |
| Null [lwj-null] | `?.`, `??` | — |
| Strings [lwj-str] | template literals (preferred), `+` | — |
| Loops [lwj-iter] | `forEach` (preferred), `for…of`, `map`, `filter`, `find`, `reduce`, `for`, `for…in` | — |
| Copies [lwj-copy] | spread `{ ...x }` (preferred), `JSON.parse(JSON.stringify())`, `Object.assign`, `structuredClone` | — |
| State [lwj-state] | plain fields, `@track`, `@api` | — |
| Public API [lwj-api] | `@api` property, method, getter/setter, and new `<property>` in js-meta.xml: **only after the developer confirms** (the gate asks) | adding them on your own |
| Lifecycle [lwj-life] | `connectedCallback`, `renderedCallback` (with or without guard), `disconnectedCallback` | — |
| Events [lwj-event] | `CustomEvent`, pubsub | Lightning Message Service, `bubbles`/`composed` |
| DOM [lwj-dom] | `this.template.querySelector(All)`, `lwc:ref` | — |
| Navigation [lwj-nav] | `NavigationMixin` with `standard__recordPage`/`objectPage`/`webPage` | — |
| Modules [lwj-i18n, lwj-modules] | `@salesforce/schema`, `@salesforce/i18n`, `@salesforce/customPermission`, `lightning/flowSupport`, `RefreshEvent` | `@salesforce/client/formFactor`, `CloseActionScreenEvent` |
| Resources [lwj-res] | `loadScript`/`loadStyle` | ES module import of libraries |
| Browser [lwj-global] | `setTimeout/setInterval`, `window/document`, storage, `fetch`, `XMLHttpRequest`; open a link with a created `<a>` element (`href`, `target = '_blank'`, `click()`, remove) | `window.open` |
| Language [lwj-ts] | JavaScript | TypeScript |
| Naming [lwj-name] | `handleXxx` event handlers, `UPPER_CASE` constants, `LBL_` label imports | `onXxx` handlers |
| Format [lwj-fmt] | 4-space indent, single quotes | 2 spaces, double quotes |

### 8. CSS and SLDS [css-*, slds-*]
| Topic | Approved | Not approved |
|---|---|---|
| Class names [css-class] | kebab-case (`.header-row`) | camelCase, snake_case |
| Units [css-unit] | `px`, `%`, `rem` | `em` |
| Repeated values [css-var] | a custom property (`--row-height: 40px;` on `:host`) | the same value typed again |
| Modifiers [slds-mod] | `slds-button_brand` | `slds-button--brand` |
| Spacing [slds-space] | `slds-m-*`/`slds-p-*`, `slds-var-*`; inline `style` only when no SLDS class fits | — |
| Icons [slds-icons] | `lightning-icon` (any sprite), `<img>`, inline SVG | Font Awesome |
| Also approved [css-color, css-layout, css-spec, css-resp, slds-grid, slds-text] | colors: `var(--slds-g-color-*, fallback)` (best practice), `--slds-c-*`, `--lwc-*`, hex, `rgb()`/`rgba()`, names; layout: `slds-grid`/`slds-col`/`slds-size_*`/`slds-medium-size_*`, `lightning-layout`, flexbox, CSS grid, `float`, `position`; selectors: `:host`, `.slds-*` overrides, IDs, `!important`; min/max-width `@media`, `animation`/`transition`; `slds-text-*`, `slds-truncate`, `slds-scrollable`/`slds-hide`/`slds-assistive-text`, custom `font-size` | — |

### 9. Jest tests [lwj-test, tst-jest]
A Jest test is optional: the CLI placeholder test is approved. A real test mounts with `createElement()`, mocks Apex with `jest.mock('@salesforce/apex/…', () => ({ default: jest.fn() }), { virtual: true })` and pushes wired data with the adapter's `emit()`.

<!-- ui-design -->
### 10. Screen design [ui-*]
Every **new** screen has the same look. An existing component keeps its look unless the ticket asks for a redesign.

**Use the UI kit, no own colors, sizes or table styles:**
- First line of the component's `.css`: `@import 'c/negoptimUi';`. Functions: `c/negoptimUiHelper`. The plugin adds both modules after your first import: never write or edit them; add them to package.xml.
- Own CSS only for what the kit lacks, with `var(--ui-…)`; no other `ui-*` class exists.
- Column names, statuses, limits and messages come from the ticket, never from the examples.

**Screen, top to bottom** (only the blocks the ticket needs): `ui-page` > `ui-header` > `ui-kpis` > `ui-tabs` > `ui-banner-success` > `ui-legend` > `ui-alert-error` > `ui-action-bar` (sticky) or `ui-filters` > one `ui-card` per parent record, each holding `ui-scroll` > `ui-table`.
```html
<div class="ui-page">
    <div class="ui-tabs" role="tablist"><button class="ui-tab" role="tab" aria-selected={isEntryTab} onclick={handleTab}>{labels.LBL_ToValidate}<span class="ui-count">{count}</span></button></div>
    <div class="ui-legend" lwc:if={isEditable}><span class="ui-legend-item ui-legend-readonly">{labels.LBL_ReadOnly}</span><!-- also ui-legend-edit, ui-legend-ref --></div>
    <template for:each={cards} for:item="card">
        <section key={card.id} class="ui-card">
            <div class={card.headerClass} data-id={card.id} onclick={handleToggleCard}>
                <button class="ui-card-toggle" aria-expanded={card.ariaExpanded} aria-label={card.name}>{card.arrow}</button>
                <div class="ui-card-main"><span class="ui-card-label">{labels.LBL_Name}</span><span class="ui-card-value">{card.name}</span></div>
                <div class="ui-deadline"><span class="ui-deadline-label">{labels.LBL_ReplyBefore}</span><span class="ui-deadline-date">{card.deadline}</span> {card.progress}</div>
            </div>
            <div lwc:if={card.isOpen} class="ui-scroll"><table class="slds-table slds-no-row-hover ui-table">
                <colgroup><template for:each={headers} for:item="col"><col key={col.key} style={col.style}></template></colgroup>
                <thead>
                    <tr><template for:each={groupCells} for:item="group"><th key={group.key} colspan={group.colspan} class={group.className} scope="colgroup">{group.label}</th></template></tr>
                    <tr><template for:each={headers} for:item="col"><th key={col.key} class={col.headClass} scope="col">{col.label}<span lwc:if={col.required} class="ui-required"> *</span><span lwc:if={col.sub} class="ui-sub">{col.sub}</span></th></template></tr>
                </thead>
                <tbody>
                    <tr class="ui-total"><td class="ui-sticky">{labels.LBL_Total}</td><td class="ui-key ui-number">{card.requestedTotal}</td><td class="ui-key ui-number">{card.quantityTotal}</td></tr>
                    <template for:each={card.rows} for:item="row">
                        <tr key={row.id} class={row.rowClass}>
                            <td class="ui-col-readonly ui-sticky">{row.name}</td>
                            <td class="ui-col-ref ui-number">{row.requestedText}</td>
                            <td class="ui-col-edit"><lightning-input class={row.quantityClass} type="number" step="0.01" min="0" variant="label-hidden" label={labels.LBL_Quantity} placeholder={labels.LBL_ToEnter} value={row.quantity} disabled={isReadOnly} data-id={row.id} data-field="quantity" onchange={handleFieldChange}></lightning-input></td>
                        </tr>
                    </template>
                </tbody>
            </table></div>
        </section>
    </template>
</div>
```
| Part | Rules |
|---|---|
| Header [ui-header] | `ui-header-main`: `ui-header-icon` (`lightning-icon`), `ui-header-object` (small), `<h2 class="ui-header-name">`; alone, a title is `<h2 class="ui-title">`. `ui-header-actions`, in this order: page actions (`<button class="ui-action ui-action-soft">` such as Export, then `ui-action ui-action-main` with `ui-action-count`, disabled at 0), New, Cancel and Save (only with unsaved changes), import/export, menu, filter toggle last |
| KPI [ui-kpi] | Only when asked: `ui-kpi` with `ui-kpi-icon`, `ui-kpi-label`, `ui-kpi-value`; `ui-kpi-negative` below 0, `ui-kpi-review` to review; computed from the loaded rows |
| Columns [ui-table] | Always two header rows, groups then columns, also in a small table. One definition list for entry and history: `buildColumns([{ key, label, group, weight, kind, sticky, required, sub, visible }], { groupKey: { label, color } })` → `{ headers, groupCells }`. `kind`: `readonly` (white), `edit` (amber, action columns too), `ref` (green tint: the value the entry is compared with, such as the expected quantity; also in the history). Group `color` (names only, all are ULiT greens): `slate` identity, `orange` quantities and entry, `cyan` delivery, dates and follow-up, `green` validation. Every `<td>` has the same `ui-col-*` as its header. Columns fit the screen, at least 70px each; the table is always in `ui-scroll`, which scrolls only when needed; words never break. First column `ui-sticky`. A conditional column: `visible: false` and the same `lwc:if` on its `<td>` |
| Rows [ui-row] | On an entry screen `ui-row-ok` validated, `ui-row-error` refused; on every screen, history included, `ui-row-cancelled` for a cancelled record. In a history the badge shows the status, not the row color. Totals: first row of the `<tbody>`, above the rows it sums: `sumOrNull(rows, key)`; null shows `—` |
| Card [ui-card] | Always with its arrow, even a single card; open at the start. Header `ui-card-header`; closed: add `ui-card-collapsed`; deadline passed and not all rows validated: add `ui-late`. Arrow `▾` open, `▸` closed; the whole bar toggles. Open/closed state kept by record id; a refused row opens its card. Entry: nearest deadline first |
| Fields [ui-field] | Lightning base components with class `ui-field`; required and empty, or refused: add `ui-field-warn`. Read-only: `disabled`, no legend or action bar. A form outside a table: `ui-page` > `ui-alert-error` (what is missing) > `ui-panel` holding `ui-title`, a `ui-form` grid (`ui-form-wide` for a long field, `required` on required fields) and the buttons under it |
| Conditional fields | Choice "Other": show a text field (`max-length="120"`) under the list, warn while empty. Quantity 0: dependent fields show `N/A` and are reset, comment not required. A field that becomes required changes its placeholder and gets `ui-field-warn`. Tick box: `ui-check ui-check-todo`, then `ui-check ui-check-done`; changing the value it confirms unticks it |
| Buttons | Every `lightning-button` is in a `<div class="ui-button">` (Reset too), `variant="brand"` main, `neutral` secondary. Global send: disabled until all rows are valid, then `ui-button ui-button-ready` |
| Row validation [ui-valid] | "Validate" checks the row: missing items → `ui-row-error`, `ui-alert-error` listing them (⛔), card opened, `showNotification`. OK → `ui-row-ok`, "✅" and a "Correct" button. Any change makes a validated row not validated and keeps the focus. `ui-action-bar`: `ui-counter` "n / N" and a help text with what is left. After sending: all read-only, `ui-banner-success` with date, counts, link to the history. Recompute totals, counters and late state after every action |
| Values [ui-format] | Helper formats only: `formatQuantity`, `formatPrice(value, currencyCode)`, `formatLineDate`, `formatDeadline`, `formatPerson(last, first)`, `formatPeople(names, severalLabel)`, `formatZonePlace`. Never leave a cell blank; an empty value is `<span class="ui-empty-value">`: `—` not filled in, `N/A` not applicable, a "To be defined" label when reference data is missing. Different from the requested value: `ui-gap` + ⚠ + `title`. A refused "No": `ui-no` |
| Status [ui-badge] | `ui-badge ui-badge-…`: `orange` waiting, `blue` sent or in progress, `pink` returned or refused, `cyan` confirmed, `violet` sent to another system or corrected, `green` finished, `red` cancelled; one map status → label and color, in `properties.js` |
| History [ui-filter] | Read-only cards (no deadline, newest first) under `ui-filters`: `ui-filter ui-filter-search` first, then `ui-filter` with a `ui-filter-label`, `ui-filter-actions` with Reset (neutral) then Apply (brand), and `ui-result-count` "n of N". The list changes only on Apply or Reset: keep the edited filters apart from the applied ones. Search: `matchesSearch(row.searchText, query)`; `searchText` = `buildSearchText([...texts, quantityForms(q), dateForms(d), statusLabel])`. List options come from the rows present. Dates: `changeDateRange(range, 'from'/'to', value)` and a clear button |
| Multi-select | `ui-multi` > `ui-multi-button` (`ui-multi-active` when filtered, `aria-expanded`) and `ui-multi-panel`: search, "Select all" (only the visible results), `ui-multi-list`, `ui-multi-footer` "n / N" and OK. State `null` = all: `isSelected`, `toggleSelection(selection, codes, checked, allCodes)`, `selectionLabel`. Enter keeps only the results found; Escape or a click outside closes |
| Messages [ui-msg] | Toast: `showNotification`. Nothing to show or found: `ui-empty`, saying where the information is. Every action gives feedback; ✅ success, ⛔ blocked, ⚠ gap: never color alone |
| Keyboard | Clickable = `<button>` or base component; keep `aria-expanded` / `aria-selected` up to date; a label on every field |
<!-- /ui-design -->

## Workflow
1. Name the component after its controller; create `properties.js` first (labels, API names, constants).
2. Write the Apex controller with `negoptim-apex` (`initData` / `loadData`).
3. Build the JS from `assets/component.js.template`, the HTML with the template rules and the screen design above.
4. Create every label (`negoptim-metadata`).
5. Run `node <this skill's base directory>/../../scripts/check-standards.mjs force-app/main/default/lwc/<name>` and fix every ERROR.

Real example: `references/example.md`.
