---
name: negoptim-legacy-ui
description: negOptim company standard for Visualforce pages and components and for the Aura vs LWC choice. Use whenever you create or change a .page, .component or Aura bundle in a negOptim project, or decide which UI technology to use. New UI is built in LWC. Takes priority over generic Visualforce skills.
---

# negOptim Visualforce and Aura standard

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

## MUST rules
1. **New UI is LWC** [vfa-aura]. Do not create new Aura components; use the `negoptim-lwc` skill. Visualforce is for cases LWC cannot cover (for example `renderAs="pdf"` output or existing pages).
2. **Controllers** [vfa-ctrl]: a custom controller class (`<apex:page controller="XxxController">`) or a standard controller with an extension. Controller classes follow `negoptim-apex` (header, sharing, naming).
3. **Encoding** [vfa-sec]: use `{!JSENCODE(x)}`, `{!HTMLENCODE(x)}`, `{!URLENCODE(x)}` for values placed in scripts, unescaped HTML or URLs; plain merge fields `{!x}` only in normal HTML text.
4. **Messages** [vfa-apexpages]: `ApexPages.addMessage(new ApexPages.Message(ApexPages.Severity.ERROR, Label.MSG_Xxx));`. URL parameters with `ApexPages.currentPage().getParameters().get('id')`. Redirect with `PageReference`.
5. Text shown to users comes from custom labels (`{!$Label.LBL_Xxx}`).

## Approved choices
| Topic | Approved |
|---|---|
| Page attributes [vfa-attr] | `showHeader="false"`, `sidebar="false"`, `lightningStylesheets="true"`, `docType="html-5.0"`, `applyHtmlTag`/`applyBodyTag="false"` |
| Markup [vfa-markup] | `<apex:slds />` with SLDS classes, `apex:outputText`/`apex:outputPanel`, `apex:pageBlock`, inline `style` |
| Scripts and styles [vfa-assets] | `<apex:includeScript value="{!$Resource.X}"/>` / `$Resource`, inline `<script>`/`<style>` |

## Example
```html
<apex:page controller="InvoicePrintController" renderAs="pdf" showHeader="false" sidebar="false" applyHtmlTag="false" applyBodyTag="false">
    <html>
        <body>
            <h1>{!$Label.LBL_Invoice_Print_Title}</h1>
            <apex:outputText value="{!invoiceName}"/>
        </body>
    </html>
</apex:page>
```
