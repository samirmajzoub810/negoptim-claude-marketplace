---
name: negoptim-apex
description: negOptim company standard for writing or reviewing Apex classes, Aura/LWC controllers, triggers and trigger handlers, wrappers, exceptions and Apex naming. Use whenever you create or change any .cls or .trigger file in a negOptim project, including @AuraEnabled controllers and their test classes. Takes priority over generic Apex skills.
---

# negOptim Apex standard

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

Approved by the Senior Tech Lead. Ids in brackets are decision ids. "Approved" lists are closed: do not use options outside them. For queries and DML also load `negoptim-data-access`.

## MUST rules

1. **Header on every class and trigger** [apx-doc]:
   ```apex
   /**
    * @author ULiT
    * @date 07-12-2026
    * @description <what the class is for>
   **/
   ```
   Public methods get a `/** ... */` ApexDoc. Inline notes use `//`. No `/* */` block comments, no commented-out code.
2. **Naming** [apx-cstyle, apx-cname, apx-itype, apx-mname, apx-mbool]
   - Classes PascalCase, no underscores, no `Nego` prefix on new classes. Only trigger handlers use underscores: `Trg_<Object>_Handler`.
   - Suffix by role: UI controller `…Controller`; use `…Ctrl` **only** when `<Name>Controller` would exceed the 40-character class-name limit. Others: `…Batch`, `…Handler`, `…Invocable`, `…Helper`, `…Queueable`, `…DataSource`, `<Object>Services`, `<Object>Settings`.
   - Interfaces: plain noun, no `I` prefix. No shared base class, except for global settings. Custom exceptions: `<Domain>Exception` (`InvoiceServiceException`), not named after the error; never throw another class's exception (`Datatable.WrongSObjectFieldException`).
   - Methods lowerCamelCase starting with a verb (`get`, `load`, `save`, `check`, `build`, `generate`). Boolean methods and variables start with `is`/`has`/`can`.
3. **Sharing** [apx-share]: every class declares `with sharing` or `without sharing`, except test classes, which declare none. `inherited sharing` is not approved.
4. **Labels** [apx-label]: user-facing text (including exception messages shown to users) comes from custom labels via `Label.LBL_Xxx` / `Label.MSG_Xxx`. `System.Label.X` is not approved. Create the label in metadata (see `negoptim-metadata`).
5. **@AuraEnabled** [apx-aura, apx-aurar]: methods are `static`; `@AuraEnabled(cacheable=true)` for read-only methods used with `@wire`. Wrapper properties and fields may carry `@AuraEnabled`. Return either a wrapper class or a JSON `String` (`JSON.serialize(wrapper)`): both approved.
6. **Exceptions** [apx-exc]: at an `@AuraEnabled` boundary catch and rethrow as `AuraHandledException`. On `QueryException` call `NegoptimHelper.getInaccessibleFields(qe)` when that method is available. `catch (Exception)`, `catch (DmlException)` and custom `<Domain>Exception` classes are allowed. Never leave a catch block empty.
7. **Helpers first** [apx-helper]: reuse `NegoptimHelper` for cross-cutting utilities and put domain logic in `<Domain>Services`. Do not create a parallel helper class.
8. **Permission checks** [apx-perm]: the approved option is `UserInfo` checks. `FeatureManagement.checkPermission` is not approved; grant access through permission sets (class access) instead of code checks where possible.
9. **Bulk** [apx-limits]: collect ids in a `Set<Id>`, query once, group in maps. No SOQL or DML inside loops, no `Limits.get*` checks.
10. **Triggers**: follow `references/triggers.md` exactly (one trigger per object, guard, handler).
11. **Layout** [apx-ctor]: properties/variables, then all constructors together, then methods.
12. **Null safety** [apx-null, apx-map]: check a value that can be null before using it: `!= null`, `?.`, `??`, `String.isBlank()`, `x != null && !x.isEmpty()`, `containsKey()` before `get()`.
13. **`global`** [apx-access]: only after the developer confirms (the gate asks).
14. **Tests** [apx-tcls, apx-testm, apx-share]: `@isTest private class <Name>Test`, no sharing keyword. Each test method: `/** <case and expected result> **/` right above, then `@isTest static void case1_validateInvoice()` (`case<N>_<camelCase>`). Template: `assets/Test.cls.template`; detail `references/testing.md`.
   - [apx-assert] `Assert.areEqual/isTrue/isNotNull/fail(…, 'message')`; not `System.assert*`.
   - [apx-tdata, apx-tcov] Records from `TestDataFactory` (in `@TestSetup` or the template's `init()`), not built inline; no `SeeAllData=true`. Cases: bulk (200+ records), negative, `System.runAs()`.
   - [apx-calltest, tst-async] `HttpCalloutMock` or `Test.isRunningTest()`, not `StubProvider`. Async work between `Test.startTest()`/`stopTest()`; not `Test.getEventBus().deliver()`.

## Approved choices (closed lists)

| Topic | Approved | Not approved |
|---|---|---|
| Access [apx-access] | `public`, `private`, `global` (global only for deliberate package API) | — |
| Static vs instance [apx-mstatic] | public/private static, public/private instance | — |
| Return types [apx-mret] | typed class/collection, `String` (JSON), `void` | — |
| Wrappers [apx-inner] | inner `<Purpose>Wrapper` class; inner `Request`/`Response` class | top-level DTO class |
| Members [apx-props] | `{ get; set; }` properties; public fields; always `this.x` for instance members inside the class | instance member without `this.` |
| Inheritance [apx-oop] | `implements` platform or custom interface, `extends` virtual/abstract, `override` | `System.Callable` |
| Annotations [apx-ann] | `@TestVisible`, `@TestSetup` | `@NamespaceAccessible`, `@Deprecated` |
| Conditionals [apx-branch] | `if/else if/else`, ternary, `switch on`, `??` | — |
| Null checks [apx-null] | `String.isBlank/isNotBlank`, `isEmpty()` (collections), `?.`, `!= null`, `== ''` | `size() > 0` / `size() == 0` |
| Loops [apx-loop] | for-each, index `for`, `while` | SOQL-for loop |
| Collections [apx-coll] | `new List<X>()`, `{ }` literal, `new Map<Id, X>(records)`, copy constructor | — |
| Map access [apx-map] | `containsKey()` + `get()`, `get() != null` | — |
| Strings [apx-str, apx-strcmp] | `+`, `String.join`, `String.format`; compare with `==` (case-insensitive) or `equals()` | — |
| Conversion [apx-conv] | `String.valueOf`, `Integer/Decimal.valueOf`, `'' + value` | — |
| Dates [apx-date] | `Date.today()`, `System.today()`, `Datetime.now()`/`System.now()`, `Date.newInstance`, `Date.valueOf/parse` | — |
| Decimal [apx-dec] | `setScale(n, RoundingMode.X)`, `Math.round()` | `Double` |
| JSON [apx-json] | `JSON.serialize`, `JSON.deserialize` (typed), `JSON.deserializeUntyped` | `JSONGenerator`/`JSONParser` |
| Constants [apx-enum] | `enum`, `static final` constant, string literal | — |
| Field access [apx-sobj] | `record.Field__c`, `SObjectType.X.fields.Y`, `get()/put()` | — |
| Caching [apx-static] | private static map cache, singleton | Platform Cache |
| Sorting [apx-sort] | SOQL `ORDER BY`, `Comparable`, `Comparator` | — |
| Test seams [apx-testprod] | `@TestVisible` seams/mocks, `Test.isRunningTest()` | — |
| Invocable [apx-inv] | `@InvocableMethod(label[, description][, category])` + `@InvocableVariable` | — |
| Session id [apx-session] | session id via the Visualforce page helper (`NegoptimHelper.getSessionId()`) | `UserInfo.getSessionId()`, Named Credential |

## Variable naming [apx-names]
- Lists: plural noun (`assortmentsToUpdate`) or `…List` for read-only data such as query results (`channelBUList`).
- Maps: `…Map` (`oldAssortmentMap`) or value-by-key + Map (`accountsByIdMap`). Sets: `…Set` (`budgetIdSet`).
- Loop variable: `item` for the outer loop; inner loops use the object name (`for (Contact contact : item.Contacts)`).
- Constants: `UPPER_SNAKE_CASE` (preferred) or camelCase.

## Logging [apx-log]
No company decision yet. Do not add a new logging framework. Follow the surrounding code.

## Workflow
1. Load this skill plus `negoptim-data-access` for any query or DML.
2. Start from `assets/Controller.cls.template` (UI controller) or `references/triggers.md` (triggers).
3. Write the test class `<ClassName>Test` from `assets/Test.cls.template` (MUST rule 14; `@TestVisible` seams).
4. Run `node <this skill's base directory>/../../scripts/check-standards.mjs <files>` and fix every ERROR.

## References
- `references/triggers.md`: trigger + handler pattern with real negOptim example.
- `references/examples.md`: approved vs not-approved snippets.
- `assets/Controller.cls.template`: UI controller skeleton.
- `assets/Test.cls.template`: test class skeleton.
- `references/testing.md`: the Testing decisions with examples.
