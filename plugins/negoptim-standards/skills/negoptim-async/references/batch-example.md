# Real negOptim batch patterns (from the approved decisions)

Constructor (GenerateInvoicesBatch):
```apex
public GenerateInvoicesBatch(String startedFrom, Set<Id> contractIds, Boolean isManualSource) {
    this.nb = new NegoptimBatch(GenerateInvoicesBatch.class.getName(), NegoptimBatch.BatchType.Stateful, startedFrom);
    this.query = 'SELECT Id, Contract__c FROM Invoice__c ';
    if (contractIds != null && !contractIds.isEmpty()) {
        this.query += ' AND Contract__c IN (\'' + String.join(new List<Id>(contractIds), '\', \'') + '\')';
    } else {
        this.query += ' AND Contract__r.Reference_Year__c = ' + Date.today().year();
    }
    nb.logParameter('query', this.query);
    nb.logParameter('contractIds', contractIds);
}
```

Factory method (APWToASDBatch):
```apex
public Database.Batchable<SObject> getBatchInstance(Map<String, Object> paramsMap) {
    String startedFrom = (String)paramsMap.get('startedFrom');
    Set<Id> assortmentIds = (Set<Id>)paramsMap.get('assortmentIds');
    return new APWToASDBatch(startedFrom, assortmentIds);
}
```

Launch (AdvancedContractSynchroBatch → InitContractSellInBatch):
```apex
Map<String, Object> paramsMap = new Map<String, Object> {
    'startedFrom' => AdvancedContractSynchroBatch.class.getName(),
    'contractIds' => this.contractIds
};
NegoptimBatch.executeBatch('InitContractSellInBatch', paramsMap, 1);
```

`BatchFactory` is `global interface BatchFactory { Database.Batchable<SObject> getBatchInstance(Map<String, Object> paramsMap); }`. In a subscriber org where negOptim is installed as a managed package, use `Negoptim.BatchFactory` and `Negoptim.NegoptimBatch` (global members only).
