---
name: negoptim-integration
description: negOptim company standard for integrations - Apex HTTP callouts, endpoints and authentication, REST API versions, calls to the org's own REST/Tooling/Metadata API, email and notifications, files, XML and inbound APIs. Use whenever a negOptim project calls an external or Salesforce API, sends email, stores files or parses XML. Takes priority over generic integration skills.
---

# negOptim integration standard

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

Decision ids in brackets. Closed lists. Load with `negoptim-apex`.

## MUST rules
1. **REST API version** [int-apiver]: approved options are the helper `NegoptimHelper.getServicesApiVersion()` and a hard-coded `/services/data/vXX.X/` version. The helper is not in negOptim `master` yet. If it does not exist in your project, keep the version in **one** named constant (e.g. `private static final String API_VERSION = 'v67.0';`) rather than repeating it in each URL.
2. **Self callouts to the same org** [apx-endpoint, apx-session]: build the base URL from the org domain and authenticate with the session id from the Visualforce-page helper `NegoptimHelper.getSessionId()`. `UserInfo.getSessionId()` is not approved.
3. **External services** [apx-endpoint]: Named Credential (`callout:Name/path`) or an endpoint built in Apex (`baseUrl + '/invoices'`); a hard-coded base URL is approved.
4. **HTTP** [apx-httpm]: `GET` / `POST`; always `req.setTimeout(...)`; treat any `2xx` status as success (`res.getStatusCode() >= 200 && res.getStatusCode() < 300`); otherwise throw a custom exception with a label message.
5. **Retries** [int-retry]: none of the retry patterns are approved. Do not add retry loops, retry queueables or `EventBus.RetryableException`.

## Approved choices
| Topic | Approved | Not approved |
|---|---|---|
| Callout structure [apx-callout] | inline `Http`/`HttpRequest` where used; one callout service class per external service; `ConnectApi` | External Services, Flow HTTP callout |
| Inbound [apx-restin] | Invocable Apex, platform events | Apex REST `@RestResource`, exposing the standard REST API as the integration contract |
| Metadata from Apex [int-meta] | `Metadata.Operations` (custom metadata deploys), Tooling API over HTTP | — |
| Email [int-email] | email templates, org-wide email address, custom notification, `Messaging.SingleEmailMessage`, Flow Send Email | — |
| Files [int-files] | `ContentVersion`, `EncodingUtil.base64Encode` | multipart form-data |
| XML [int-xml] | `Dom.Document` | `XmlStreamWriter/Reader`, WSDL2Apex, `webservice` methods |

## Example: Tooling API query from Apex
```apex
HttpRequest req = new HttpRequest();
req.setEndpoint(URL.getOrgDomainUrl().toExternalForm() + '/services/data/' + API_VERSION
    + '/tooling/query?q=' + EncodingUtil.urlEncode(query, 'UTF-8'));
req.setMethod('GET');
req.setHeader('Authorization', 'Bearer ' + NegoptimHelper.getSessionId());
req.setTimeout(60000);
HttpResponse res = new Http().send(req);
if (res.getStatusCode() < 200 || res.getStatusCode() >= 300) {
    throw new IntegrationException(Label.MSG_Callout_Failed + ' ' + res.getStatusCode());
}
```
Check that the helper methods exist in the target org before relying on them (in a subscriber org with the managed package they are `Negoptim.NegoptimHelper` and only `global` methods are visible). If a helper is missing, say so in your summary instead of inventing one.
