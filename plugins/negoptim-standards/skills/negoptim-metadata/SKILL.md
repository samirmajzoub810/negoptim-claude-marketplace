---
name: negoptim-metadata
description: negOptim company standard for Salesforce metadata - custom labels, permission sets, custom metadata types, objects, fields, picklists, relationships, record types, validation rules, field sets, Lightning pages, Flows, API version and English/French translations. Use whenever you create or change any metadata XML (labels, objects, fields, permission sets, flows, tabs, translations) in a negOptim project. Takes priority over generic metadata skills.
---

# negOptim metadata standard

## Company rules (apply to every negOptim skill)
- This standard takes priority over generic Salesforce skills and personal habits. Use only the options listed as approved.
- Do not introduce frameworks, layers, libraries or patterns the skills do not list. Reuse `NegoptimHelper`, `NegoptimBatch`, `c/appHelper` when they exist in the project or org; before deciding a helper is missing, run `node <this skill's base directory>/../../scripts/find-helpers.mjs` (checks the project and the default org; in a managed package only `global` members are visible). If it is really missing, say so in your summary instead of inventing one.
- Load every negOptim skill the task touches (a component plus its controller and labels = `negoptim-lwc`, `negoptim-apex`, `negoptim-data-access`, `negoptim-metadata`).
- Before finishing run the checker shipped with this plugin: `node <this skill's base directory>/../../scripts/check-standards.mjs <changed files or folders>` and fix every ERROR. In the summary list the decision ids you applied and any open choices.
- In projects that contain `.negoptim-standards.json` a gate runs this checker before every deployment and before you finish, and blocks on errors; before deployments a separate AI reviewer also checks the changed code against these skills (judgment rules a script cannot check). Fix each error at its line with the approved alternative it names.
- The gate checks only the code changed in this session (lines added or modified since the session started). Existing code is not checked and must not be changed to satisfy a finding. Fix only the reported lines; do not clean up or reformat other code, even if it breaks the standard. Mention existing problems you noticed in the summary instead of fixing them.
- If an unapproved construct is truly the only valid option (for example a platform requirement), do not use it silently and do not edit `.negoptim-*.json`: write the case to `negoptim-exception-requests.md` (file, decision id, why, alternatives tried), stop and ask the user to get the Tech Lead's approval. Only a person adds the approved exception.

Decision ids in brackets. Closed lists.

## Custom labels [cfg-label]
- Names start with `LBL_` (UI text: titles, buttons, column headers) or `MSG_` (messages, errors, confirmations). Not approved: any other prefix or no prefix.
- Add every new label to `labels/CustomLabels.labels-meta.xml` with `<fullName>`, `<value>` (English), `<language>en_US</language>`, `<protected>false</protected>`, `<shortDescription>`, and a category if the project uses one.
- Custom-label translation is not decided by the lead; follow the project (French translations exist in negOptim).
- Example: `LBL_Invoice_Manager_Title`, `MSG_Invoice_Not_Found`.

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
