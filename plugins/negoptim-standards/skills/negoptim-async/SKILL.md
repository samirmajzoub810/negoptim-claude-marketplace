---
name: negoptim-async
description: negOptim company standard for asynchronous Apex - Batch Apex with NegoptimBatch and BatchFactory, Queueable, Schedulable, @future, platform events and Change Data Capture. Use whenever you create or change a batch, queueable, scheduled job, event publisher or subscriber in a negOptim project. Takes priority over generic async Apex skills.
---

# negOptim async standard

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

Decision ids in brackets. Closed lists. Load with `negoptim-apex` and `negoptim-data-access`.

## Choosing the tool [apx-async]
Approved: Batch Apex (large volumes), Queueable, Schedulable (to start jobs on a schedule), `@future`. Not approved: Apex Cursor, scheduled flows.

## Batch Apex: MUST follow the negOptim structure [apx-batch, as-batchops]
1. Class implements `Database.Batchable<SObject>` **and** `BatchFactory` (add `Database.Stateful` when state is kept). Name ends with `Batch`.
2. Standard members: `private NegoptimBatch nb;` and `private String query;`.
3. An empty constructor (needed by `BatchFactory`) plus the working constructor. Working constructor order: (a) create `nb`, (b) build the query, adding each condition only when its parameter is not empty, (c) log the parameters with `this.nb.logParameter(...)`. Load custom metadata settings here, once, into an instance variable (`this.invoiceValidationRules = InvoiceSettings.loadInvoiceSettings()?.invoiceValidationRules;`), not in `start()` or `execute()`.
4. `getBatchInstance(Map<String, Object> paramsMap)` reads the parameters and returns the configured batch.
5. `start()` returns `Database.getQueryLocator(query)` (or an Iterable when the source is not a query).
6. `execute()` uses the boilerplate: savepoint, try, `catch (DmlException e)` with rollback and `this.nb.logError(...)`, `catch (Exception e)` with rollback and `this.nb.logError(e)`, then `this.nb.incrementBatchIndex()` (stateful) or `this.nb.saveLog(bc)` (stateless).
7. `finish()` calls `this.nb.saveLog(bc)`; chain the next batch here when needed; notify the user with a custom notification when useful. Not approved: following the job with `AsyncApexJob` queries, `Database.RaisesPlatformEvents`.
8. **Launch** through `NegoptimBatch.executeBatch('<BatchClassName>', paramsMap, batchSize)`, never `Database.executeBatch(new X())` directly.
   - **Unmanaged code in an org where negOptim is a managed package** (classes prefixed `Negoptim.`): the by-name call cannot find classes outside the package (it fails with `NullPointerException: Argument 'batchable' cannot be null`). Use the instance overload instead: `Negoptim.NegoptimBatch.executeBatch(new XBatch(startedFrom, …), batchSize)`. It is still the NegoptimBatch launcher.
   - **Tests:** `NegoptimBatch` writes to the negOptim log object. Give the run-as test user the package's `Log` permission set (`[SELECT Id FROM PermissionSet WHERE Name = 'Log' AND NamespacePrefix = 'Negoptim' WITH SYSTEM_MODE]`, or with no namespace inside the negOptim package); otherwise the batch fails with `NoAccessException … Log__c`.

Full skeleton: `assets/Batch.cls.template`. Real example: `references/batch-example.md`.

## Queueable [as-queue]
Approved: data passed through the constructor; `AsyncOptions` with a delay. Not approved: Queueable chaining, Transaction Finalizer.

## Scheduling [as-sched]
Approved: a separate `<Name>Schedulable` class whose `execute()` starts the batch; `System.scheduleBatch()` for one-off delayed runs; a batch that also `implements Schedulable`. Not approved: cron expression built inline in code (keep it a named constant), scheduled flows.

## Platform events and CDC [as-pe-pub, as-pe-sub, as-cdc]
- Publish with `EventBus.publish()` and check every `Database.SaveResult`. Publishing from Flow is not approved.
- Subscribe with `lightning/empApi` (LWC), an Apex platform-event trigger, or CometD. Not approved: platform-event-triggered flows.
- CDC: change event channels only. Not approved: change event triggers.
