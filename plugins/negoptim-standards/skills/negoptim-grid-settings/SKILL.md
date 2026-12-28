---
name: negoptim-grid-settings
description: negOptim standard for tables that use Grid Settings (gridSettingsPlugin, Negoptim__Grid_Settings__mdt templates). Load it before anything else, also before asking questions, as soon as a request mentions grid settings, a grid template, a grid settings template or gridSettingsPlugin. It decides between redrawing a template with the ULiT layout (default), keeping the template as it is, creating a new template, or a standard table, and lists what to ask the user. Use it together with negoptim-lwc.
---

# negOptim Grid Settings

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

A **template** holds settings (object, columns, colors, decimals, filters, grouping), never the layout. The layout comes from the HTML that reads them: the plugin's own (the tag) or ours (redraw). Load `negoptim-lwc` too: its section 10 is the ULiT layout.

## MUST rules

### 1. Which table [grid-choice]
| The user | Build |
|---|---|
| Does not mention Grid Settings, says not to use them, or the data is not Salesforce records | Standard table in the ULiT layout (`negoptim-lwc`, section 10). Say in the summary "The tables do not use grid settings" |
| Mentions them, but it is not clear that this table must use them | Ask |
| Wants them, existing template | **Redraw it in the ULiT layout (default)**, section 4 |
| Wants them and says to keep the template, its look or the standard grid | The tag, section 5 |
| Wants them, no template fits | New template, section 6, then redraw (default), or the tag if asked |
| Wants users to edit, import, export or mass update in the table | Say that a redraw has only what we draw, and ask: the tag (has them all), or a redraw with the ones needed |

"Use", "connect to", "managed by" grid settings, or naming a template, is a yes. Only the user's own words choose the tag, or section 3 does.

### 2. Ask before writing [grid-ask]
First look up what the request, the project and the org already answer (section 3). Then ask only for what is mandatory and still missing, **in one go**, with the choices found:
1. Existing template or a new one? List the templates of that object, by name. Existing: which one, when several fit.
2. New: which **object**, and which **columns**, in order. Offer the main fields of the object as a choice. Propose the name of the template.

Do not ask for the rest: use what the request says, else these defaults, and list them in the summary so that the user can change them.
| Not said | Default |
|---|---|
| Header | Always, section 4 |
| Filters | On up to 3 picklist columns that sort the records into kinds (status, type, area), with Reset and Apply. No such column: none |
| Number of rows | Always (`ui-result-count`) |
| Grouping, totals | None |
| Records | All |
| Editing | Read only |
| Boxes with figures on top (`ui-kpis`) | None. Amount columns: suggest boxes in the question, with the totals of the template (`column.total`, needs `showInTotal`): these are `ui-kpi`, the Toolkit box cannot receive a total (skill `negoptim-toolkit`). Counts per status need own Apex: only when asked, and never count the rows of the page |
| Actions (New, Edit, Delete, Export, search) | None: each one needs a decision of the user |

When you do ask for something mandatory, name these defaults in the same message, with the header and the columns of the filters, so that the user can decline them.

Do not ask about decimals (the scale of the field), dropdown values (the picklist) or the ULiT look: they are decided. Never invent a template name, an object or a field. When questions are not possible ("do not ask", unattended run): use what is certain, take the choices above, list each assumption in the summary, and stop before writing if the object or the template is unknown.

### 3. Check the org [grid-version]
One read-only call gives the version of negOptim Core and the templates (`scripts/` is two folders above this skill):
```
node <this skill's folder>/../../scripts/grid-org.mjs <org alias> [template or object name]
```
With the name of one template it also prints its settings (columns, filters, grouping). The org is the one the user names, else the default org of the project; none: ask. If the call is refused or gives UNKNOWN, ask the user for the version and the template before writing.
| negOptim Core (`Negoptim`) in the target org | Redraw |
|---|---|
| 2.77 or later | Yes |
| 2.74 to 2.76 | Not verified: treat as no, unless a component of that org already extends the plugin and reads `displayedFields` |
| 2.73 or earlier | **No**: `displayedFields` and `records` do not exist, the screen crashes when it opens. A deployment does not show it |
| No package: the org holds negOptim as source code | What the script says. It also gives the names, which have no `Negoptim` prefix there |
| Unknown | Ask. When questions are not possible: the tag, and say why |

No redraw possible: use the tag, and say it with the version needed. Never write against a source copy of negOptim without checking the version of the org. Inside the negOptim repository the namespace is `c` and the source of `gridSettingsPlugin` tells.

### 4. Redraw in the ULiT layout [grid-redraw]
The component extends the plugin; its own HTML replaces the plugin's. The plugin keeps loading, filtering, sorting, paging and totals: **no own Apex or query**.
```js
import GridSettingsPlugin from 'Negoptim/gridSettingsPlugin';
import { buildGroupRows, formatQuantity, formatPrice, formatLineDate, formatLineDateTime } from 'c/negoptimUiHelper';
import { labels, TEMPLATE_NAME } from './properties';

export default class InvoiceTable extends GridSettingsPlugin {
    labels = labels;

    connectedCallback() {
        this.templateName = TEMPLATE_NAME;
        this.isReadOnly = true;
        this.showSubTotal = true;
        this.allowFilter = true;
        super.connectedCallback();
    }

    get columns() {
        return (this.displayedFields || []).filter(field => !field.isHidden);
    }

    get rows() {
        return (this.records || []).flatMap(group => group.records.map(record => ({
            id: record.Id,
            groupId: group.key || '',
            group: group.groupName,
            values: Object.fromEntries(record.values.map(value => [value.fieldName, value])),
            ...Object.fromEntries(record.values.filter(value => value.isNumberField).map(value => [value.fieldName, value.fieldValue]))
        })));
    }
}
```
| From the plugin | What it holds |
|---|---|
| `displayedFields` | Columns: `fieldName`, `fieldLabel`, `headerStyle`, `scale`, `isHidden`, `isNumberField`, `isCurrency`, `isDate`, `isDateTime`, `isPicklist`, `isReference`, `isNameField`, `pickListValues`, `picklistColorsMap`, `showInTotal`, `total` (all filtered records). The grouped field is not in it |
| `records` | Groups `{ key, groupName, records }`; a record is `{ Id, values }`; a value has the column's properties plus `fieldValue`, `fieldOutputValue` (label or name), `style` |
| `totalSize`, `pageNumber`, `totalPagesCount`, `isLoading` | Counts, page, loading |
| `confirmFilterSettings({ detail: { value: JSON.stringify([{ fieldName, values: [] }]) } })` | Applies filters; the fields must be in the template's filters |
| `handleChangePage` | On a button with `data-type="Previous"` or `"Next"` |

- **Both designs count.** From the template: `style={column.headerStyle}` on `<th>`, `style={value.style}` on `<td>`, a picklist as `ui-badge` with `--ui-tone: <color of picklistColorsMap>`. From ULiT: header, boxes, filters with Reset and Apply, card, group rows, first column fixed, empty message (`ui-page`, `ui-filters`, `ui-card` > `ui-scroll` > `ui-table`…).
- **Header, always:** a table that is its own page or tab of an app has the full `ui-header` (icon, object, name). A table inside a tab or a panel of a screen that already has a header has `<h2 class="ui-title">` with the name of the table; the full header there only when the user asks for it.
- **Filters of an existing template:** only its own filters can be offered (`FILTERS` with `userFilterable`). It has none: draw none, say it in the summary and offer a new template. Do not add filters to a shared template: every screen that uses it would change.
- The plugin's column style breaks words: give the cells an own class with `word-wrap: normal !important; overflow-wrap: normal !important;`.
- **Amounts:** in negOptim they are often number fields (the totals of an invoice), so `isCurrency` is false and the currency sign would be missing. List them in `properties.js` (`AMOUNT_FIELDS`, from the meaning of the columns: a total, a price, not a quantity) and use `formatPrice(value, currencyCode, column.scale)`, with the `fieldValue` of the record's `CurrencyIsoCode`; without that column in the template, `formatQuantity`.
- Decimals: `column.scale`. Dates: `formatLineDate`, with a time `formatLineDateTime`. Empty: `<span class="ui-empty-value">—</span>`. A record opens with `NavigationMixin`, which the plugin already includes.
- Filters come from the columns' `pickListValues`, never typed by hand. A box takes `column.total`.
- Groups: `buildGroupRows`, totals in the group row. They cover the loaded page only: say so on the screen when there are several pages. Never add amounts of different currencies.
- `displayedFields` and `records` are empty while loading: always `|| []`.
- Do not use names of the plugin for own members (`Labels`, `filters`, `records`, `loadData`…), or you replace them. Override `loadData` only for data the template cannot give, as Contract SellIn Approval does.

### 5. Keep the template as it is: the tag [lwh-grid]
```html
<Negoptim-grid-settings-plugin template-name="MyTemplate" is-read-only allow-filter show-sub-total display-show-hide-columns allow-open-record number-fixed-columns="1"></Negoptim-grid-settings-plugin>
```
- Write `allow-filter` unless the user declines filters; the title above it follows the header rule of section 4.
- It draws the whole table: no own `<table>`, Apex, filters or totals. It sends no event. Works with every version.
- Every option is off until written, and one that does not exist is ignored in silence. Reading: `allow-filter`, `show-sub-total`, `display-show-hide-columns`, `allow-export`, `allow-open-record`, `name-as-url`, `show-currency`, `show-currency-as-symbol`, `use-record-iso-currency`, `number-fixed-columns` (0 to 6), `cmp-height`, `include-in-list-view`. Changing: `display-new-button`, `display-new-inline-button`, `display-clone-button`, `allow-delete`, `allow-import`, `enable-mass-update`, `partial-save`, `display-list-view-actions`, `refresh-view-after-save`, `save-success-message`; `is-read-only` switches editing off. `record-id={recordId}` only when the template shows the children of a record.

### 6. New template [grid-template]
A custom metadata record, `customMetadata/Negoptim__Grid_Settings.<Name>.md-meta.xml`, without namespace in `<Name>`, in package.xml as `CustomMetadata`. **Copy the JSON of an existing template of the org** (section 3) and change it. Never edit or overwrite a template that exists: a change goes in a new one, unless the user names it.
| Field | Content |
|---|---|
| `Negoptim__Object_Name__c`, `Negoptim__Type__c` | API name of the object; `Detail` |
| `Negoptim__Columns__c` | JSON list, one per column: `label`, `FieldName`, `scale` (that of the field), `headerStyle` `{ style, color, bgColor }`, `nonConditional` (cell style), `picklistColorsMap` `{ value: color }`, `showInTotal` + `totalType` (`SUM`…), `isSortable`, `isDefaultSortable` + `defaultSortDirection`. The grouped field must be a column |
| `Negoptim__Filters__c` | JSON list `{ fieldName, values, userFilterable }`: `values` always limits the records, `userFilterable` offers the filter. The default filters of section 2 go here |
| `Negoptim__Grid_Configuration__c` | JSON: `Default_Page_Size` (50), `groupedField` + `gridTypeValue: "grouped"` |

ULiT colors by default: header `#007E75` with white text for the name and the totals, `#D9ECEA` with `#005A54` for the others; cells of a total column `#F2F8F7`. Picklist colors are **pale** ones, because the text on them is dark: green `#C9E7C4`, red `#FDCFCB`, orange `#F6E3B4`, blue `#CFE0F5`, violet `#DDD6F3`, cyan `#BFE7E3`, pink `#F6D5E2`, grey `#E5E7EB`. Never a saturated or dark color in a new template. On negOptim Core 2.73 a new template showed blank columns and no grouping: say it, and use an existing one there.

### 7. Before saying it works [grid-proof]
A successful deployment or a test with a stand-in for the plugin proves nothing about the plugin. Say that the table must be opened in the org, and what to look at: rows, colors, decimals, filters, totals. Name in the summary: template (existing or new), redraw or tag, version of negOptim Core, assumptions.

## Workflow
1. Section 1. No Grid Settings: `negoptim-lwc` only. 2. Section 3: version and templates. 3. Section 2: ask what is missing, once. 4. Template if new. 5. Redraw, or the tag. 6. Section 7.
