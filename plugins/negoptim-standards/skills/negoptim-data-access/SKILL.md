---
name: negoptim-data-access
description: negOptim company standard for SOQL, dynamic queries, query security mode, DML statements vs Database methods, partial success, savepoints, upsert and Apex managed sharing. Use whenever Apex code in a negOptim project reads or writes records (any SELECT, Database.query, insert/update/upsert/delete). Takes priority over generic SOQL skills.
---

# negOptim data access standard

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

Decision ids in brackets. Closed lists: use only approved options. Load together with `negoptim-apex`.

## MUST rules
1. **Security mode on every query and DML** [sq-sec, apx-crud]
   - Static SOQL: `WITH USER_MODE`. Dynamic SOQL and `Database.*` DML: `AccessLevel.USER_MODE`.
   - USER_MODE queries go inside `try { … } catch (QueryException qe) { NegoptimHelper.getInaccessibleFields(qe); }`.
   - `WITH SYSTEM_MODE` / `AccessLevel.SYSTEM_MODE` **only** for system objects that cannot be granted through permission sets (for example `User`, `AsyncApexJob`, `CronTrigger`). Write the reason in a `//` comment.
   - Outside tests, wrap `Database.insert/update/upsert` in `if (NegoptimHelper.checkFLS(AccessType.CREATABLE|UPDATABLE|UPSERTABLE, rows)) { … }` where the project has it (not via the managed package).
   - Not approved: `WITH SECURITY_ENFORCED`, `Security.stripInaccessible()`.
2. **DML style** [dml-style]
   - Production classes: `Database.insert(rows)` / `Database.update(rows)` (all-or-none), or `Database.insert(rows, false)` when partial success is wanted.
   - Plain DML statements (`insert rows;`) **only in test classes**.
3. **Partial success** [dml-partial]: loop over `Database.SaveResult` and handle failures, or catch `DmlException`. Never ignore results.
4. **No queries or DML inside loops** [apx-limits]. Query once with `IN :idSet` and map the results. In queries write `TRUE`/`FALSE` in upper case [sq-filter].
5. **Injection** [sq-dyn]: bind variables (`Database.queryWithBinds`, `:var`) or `String.escapeSingleQuotes()`. Plain concatenation only for non-text values (Ids, numbers, dates).

## Approved choices
| Topic | Approved | Not approved |
|---|---|---|
| Query form [sq-form] | static SOQL, `Database.queryWithBinds()`, `Database.query()` | — |
| Fields [sq-fields] | explicit field list; list built from describe | `FIELDS(ALL)` |
| Filters [sq-filter] | `IN :list`, `= :var`, date literals, `LIKE :pattern`, `Active__c = TRUE` | lower-case `true` / `false` |
| Order/limit [sq-order] | `ORDER BY`, `LIMIT`, `OFFSET` | `FOR UPDATE` |
| Relationships [sq-rel] | parent `__r.Field`, child subquery, separate queries + Map | — |
| Results [sq-result] | `List<SObject>`, `new Map<Id, SObject>([…])`, single SObject with `LIMIT 1` | `[…][0]` index |
| Aggregates [sq-agg] | `AggregateResult` + `GROUP BY`, `COUNT()` / `Database.countQuery` | summing in Apex |
| Search [sq-search] | SOQL `LIKE` | SOSL |
| Config [sq-config] | `X__mdt.getAll()`, SOQL on `__mdt`, custom setting `getInstance()` | `X__mdt.getInstance()` |
| Describe [sq-schema] | `SObjectType.X.fields.Y`, `getDescribe().fields.getMap()`, `getDescribe()`, `Schema.getGlobalDescribe()` | — |
| Savepoint [dml-sp] | `Database.setSavepoint()` / `Database.rollback(sp)` around multi-step writes | — |
| Upsert [dml-upsert] | `Database.upsert(rows, X__c.ExternalId__c, false)` | query then insert/update |
| Sharing [dml-share] | `__Share` records for Apex managed sharing | sharing rules or org-wide defaults instead |

## Examples
```apex
// Approved
try {
    List<Invoice__c> invoiceList = [
        SELECT Id, Name, Contract__r.Name
        FROM Invoice__c
        WHERE Contract__c IN :contractIdSet
        WITH USER_MODE
        ORDER BY Name
    ];
    List<SObject> rows = Database.queryWithBinds(query, new Map<String, Object>{ 'contractIdSet' => contractIdSet }, AccessLevel.USER_MODE);
} catch (QueryException qe) {
    NegoptimHelper.getInaccessibleFields(qe);
}
if (NegoptimHelper.checkFLS(AccessType.UPDATABLE, invoicesToUpdate)) {
    List<Database.SaveResult> saveResults = Database.update(invoicesToUpdate, false, AccessLevel.USER_MODE);
    for (Database.SaveResult item : saveResults) {
        if (!item.isSuccess()) { /* collect item.getErrors() */ }
    }
}

// Not approved
Invoice__c inv = [SELECT Id FROM Invoice__c][0];          // [0] index, no security mode
update invoiceList;                                       // statement DML in production class
Database.insert(rows, true, AccessLevel.USER_MODE);       // no checkFLS before it
[SELECT FIELDS(ALL) FROM Invoice__c LIMIT 200];           // FIELDS(ALL)
```

## Workflow
Write the query with its security mode first, then the code around it. Run `node <this skill's base directory>/../../scripts/check-standards.mjs <files>` before finishing.
