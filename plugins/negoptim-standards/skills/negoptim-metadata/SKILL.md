---
name: negoptim-metadata
description: negOptim company standard for Salesforce metadata - custom labels, permission sets, custom metadata types, objects, fields, picklists, relationships, record types, validation rules, field sets, Lightning pages, Flows, API version, English/French translations and the task's package.xml manifest. Use whenever you create or change any metadata XML (labels, objects, fields, permission sets, flows, tabs, translations) in a negOptim project. Takes priority over generic metadata skills.
---

# negOptim metadata standard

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

Decision ids in brackets. Closed lists.

## Custom labels [cfg-label]
- Names start with `LBL_` (UI text: titles, buttons, column headers) or `MSG_` (messages, errors, confirmations). Not approved: any other prefix or no prefix.
- Add every new label to `labels/CustomLabels.labels-meta.xml` with `<fullName>`, `<value>` (English), `<language>en_US</language>`, `<protected>false</protected>`, `<shortDescription>`, and a category if the project uses one.
- Example: `LBL_Invoice_Manager_Title`, `MSG_Invoice_Not_Found`.

### Label workflow and French translations (team rule)
Never hard-code user-facing text in HTML or JavaScript: visible UI text, button labels, placeholders, validation messages, notifications, tooltips and user-facing error messages. Technical identifiers, action names and developer-only messages are not user-facing labels.
1. **Check existing labels:** search `CustomLabels.labels-meta.xml` for a label with the same meaning before creating one, and the labels of negOptim (`@salesforce/label/Negoptim.LBL_Xxx` in an org with the package). With access to the target org, look there too (read only). A label that exists in the org is used, never deployed again: that would replace its text for everybody. Avoid duplicates with different names but the same meaning.
2. **Reuse:** if a suitable label exists, reuse it. Check its French translation in the translation metadata (normally `translations/fr.translation-meta.xml`); add it if missing. Keep existing translations in other languages.
3. **Create:** if none exists, create the label (descriptive API name with the `LBL_`/`MSG_` prefix, default value, meaningful description) and add its French translation.
4. **Import:** labels used by an LWC are imported and exported in its `properties.js` (see `negoptim-lwc`); do not import the same label separately in several component files.
5. **Verify before finishing:** all user-facing text uses labels, the French translations exist, the metadata is consistent, and any translation you could not verify is listed in your summary. Never assume a translation is missing without checking the metadata.

## New properties need confirmation [cx-mxn033u4stwx]
Never add a new property to the metadata XML of an LWC, Apex class, trigger or other code component (`js-meta.xml`, `cls-meta.xml`, …) until the developer confirms it. Say which property and why. New labels, fields, objects or permissions that the task asks for need no extra confirmation.

## Package.xml manifest (team rule)
Whenever metadata is added, modified, renamed or removed (Apex and LWC included), maintain a `package.xml` manifest for the task in the project's manifest folder.
- **Name:** the ticket number when given (e.g. `W-011923.xml`), otherwise a clear name for the task (e.g. `Contract_Print_Update.xml`).
- **New components:** add their metadata types and members. **Renamed or moved:** update the entries.
- **Deleted:** comment out the entry and add `DELETED` next to it; never remove it.
- Keep the existing API version and manifest structure unless a change is explicitly required.
- Before finishing, check that every metadata change of the task is in the manifest.
- Never deploy the manifest or use it to start a deployment.

## Naming
| Item | Approved | Not approved |
|---|---|---|
| Permission set [cfg-ps] | PascalCase (`ConditionManager`) | camelCase, `Underscore_Separated` |
| Custom metadata type [cfg-cmdt] | PascalCase | `Underscore_Separated` |
| Lightning page, value set [cfg-names] | PascalCase (`CPGBrandPage`, `BusinessOwners`) | with underscores |
| Object API name [obj-name] | PascalCase (`AssortmentDetail__c`) | `Underscore_Separated` |
| Field API name [fld-name] | PascalCase (`BusinessUnitSource__c`) | `Underscore_Separated`, `lower_snake`, camelCase start |
| Field label [fld-label] | Title Case (`Gross Price`) + French translation (`Prix brut`) | one word, sentence case |
| Picklist values [fld-pick] | PascalCase, no underscores; global value set or local values | — |
| Relationship name [fld-rel] | PascalCase, no underscores: child abbreviation + parent (`INVDContractDiscount`); abbreviate to stay within 40 characters | with underscores |
| Record type [obj-misc] | PascalCase | with underscores |
| Validation rule [obj-misc] | `Underscore_Separated` describing the rule (`Begin_Date_Inferior_Or_Equal_End_Date`) | — |
| Field set [obj-misc] | `FS_` prefix (`FS_Regular`) | — |
| API version [cfg-api] | `67.0` on new files | older versions |

## Objects and fields
- Every object and field has a description; fields users edit also get help text [fld-doc].
- Relationships: Lookup with delete option "Clear the value" (`SetNull`) [fld-reltype, fld-rel]. Master-detail and `Restrict` are not approved.
- Calculated values: formula field or Apex calculation [fld-calc]. Roll-up summary is not approved.
- Org-wide default: any of Private, Public Read Only, Public Read/Write, Controlled by Parent [obj-owd]. Choose deliberately.
- Translate every metadata label (object, plural, fields, picklist values, record types) to English and French [cx Metadata label translation].

## Flows [flw-*]
| Topic | Approved | Not approved |
|---|---|---|
| Name [flw-name] | `SCREEN_` prefix for screen flows (`SCREEN_Generate_Invoices`); `Object_Action` for autolaunched/record-triggered flows | plain PascalCase |
| Types [flw-type] | screen, autolaunched, record-triggered | schedule-triggered, platform-event-triggered, Process Builder |
| Elements [flw-elem] | PascalCase verb + object, no underscores (`GetContractDiscounts`); variables camelCase (`isActive`) | — |
| Fault paths [flw-fault] | every data element and action has a fault path to an error screen or log | none |
| Description [flw-doc] | always filled | empty |
| Run mode [flw-mode] | user context (default), system context with sharing | system context without sharing |
| Actions [flw-blocks] | Apex action (`@InvocableMethod`), subflow, standard screen components, Send Email / custom notification, custom LWC screen components | — |

## Permission sets
Grant what the feature needs: Apex class access, tab visibility, custom permissions, object and field permissions. Use the PascalCase name for new permission sets; keep the existing name when you change an existing one.
