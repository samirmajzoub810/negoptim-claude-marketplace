# Apex: approved vs not approved

| Approved | Not approved | Decision |
|---|---|---|
| `throw new AuraHandledException(Label.MSG_Load_Failed);` | `throw new AuraHandledException('Could not load');` (hard-coded text) | apx-label |
| `Label.LBL_Title` | `System.Label.LBL_Title` | apx-label |
| `public with sharing class InvoiceManagerController`; test class `@isTest private class InvoiceManagerControllerTest` | `public class InvoiceManagerController` (no sharing keyword), `inherited sharing`, `private with sharing class …Test` | apx-share |
| `InvoiceManagerController`; `InvoiceCreditNoteSupplierAmountCtrl` (because `…Controller` = 41 chars) | `InvoiceManagerCtrl` (short name, must use Controller) | apx-cname |
| `public interface BatchFactory` | `public interface IBatchFactory` | apx-itype |
| `if (String.isNotBlank(name))`, `if (rows != null && !rows.isEmpty())`, `acc?.Name ?? ''` | `if (rows.size() > 0)` | apx-null |
| `for (Invoice__c item : invoices)` | `for (Invoice__c inv : [SELECT …])` (SOQL-for loop) | apx-loop, apx-names |
| `Map<Id, Account> accountsByIdMap`, `Set<Id> contractIdSet`, `List<Invoice__c> invoiceList` (query result) | `Map<Id, Account> accs`, `Set<Id> ids2` | apx-names |
| `private static final String STATUS_OPEN = 'Open';` | — | apx-enum, apx-names |
| `private static Map<Id, Account> accountCacheMap;` | `Cache.Org.get(…)` (Platform Cache) | apx-static |
| Inner `public class RowWrapper { @AuraEnabled public String name; }` | top-level `InvoiceDTO` class | apx-inner |
| `this.nb.setSuccessLogResultsTable(this.successTable);` | `nb.setSuccessLogResultsTable(successTable);` | apx-props |
| `@AuraEnabled public String name { get; set; }` in a wrapper | — | apx-aura |
| `Set<Id>` + `Map<Id, List<Line__c>>`, one query | `if (Limits.getQueries() > 90)`, a query or DML per record | apx-limits |
| `JSON.serialize(wrapper)` / typed wrapper return | `JSONGenerator` | apx-aurar, apx-json |
| `catch (QueryException qe) { NegoptimHelper.getInaccessibleFields(qe); }` | `catch (Exception e) {}` (empty) | apx-exc |
| `throw new DatatableException(…)` (`public class DatatableException extends Exception {}`) | `throw new Datatable.WrongSObjectFieldException(…)` | apx-itype |
| `@isTest static void case1_validateInvoice()` with `/** … **/` above | `static testMethod void testValidate()` | apx-testm |

## A real negOptim UI controller (InvoiceDeletionRulesCtrl, shortened)
```apex
public with sharing class InvoiceDeletionRulesCtrl {
    @AuraEnabled
    public static String initData() {
        try {
            ResultWrapper resultWrapper = new ResultWrapper(InvoiceSettings.loadInvoiceSettings().invoiceDeletionRulesAccDoc);
            return JSON.serialize(resultWrapper);
        } catch (Exception ex) {
            throw new AuraHandledException(ex.getMessage() + ' - Line ' + ex.getLineNumber());
        }
    }

    public class ResultWrapper {
        public String prefix {get; set;}
        public Map<String, String> statusPicklist {get; set;}
        …
    }
}
```
Pattern: one `initData()` returning everything the component needs at start (metadata, options), then `loadData()`/`save…()` methods. Our standard adds the header comment and label-based messages that this older class lacks.
