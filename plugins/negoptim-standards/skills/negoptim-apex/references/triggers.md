# Triggers and handlers (negOptim)

Decisions: apx-trigger, apx-tguard, trg-ctx, trg-args, trg-hname, trg-phase, apx-cstyle.

## Rules
- One trigger per object, named `Trg_<Object>` (object name without `__c`).
- First statement: the bypass guard driven by custom metadata, `if (NegoptimHelper.isTriggerDisabled('Trg_<Object>')) return;`. No static recursion flag (not approved).
- Route with `Trigger.isBefore` / `Trigger.isAfter` and `Trigger.isInsert` / `isUpdate` / `isDelete`. Write `Trigger` with a capital T. `switch on Trigger.operationType` is **not approved**.
- All logic lives in `Trg_<Object>_Handler` static methods named in lowerCamelCase: `onBeforeInsert`, `onBeforeUpdate`, `onAfterInsert`, `onAfterUpdate`, `onAfterDelete`… (`OnBeforeInsert` PascalCase is legacy and not approved).
- Pass context as arguments: `Trigger.new`, `Trigger.oldMap`, `Trigger.newMap`, `Trigger.old`. Handlers do not read `Trigger.*` themselves.
- Before events: defaults, derivations and validation on the same records, no DML. Use `addError()` for validation. After events: related records, events, async work. A record-triggered flow is also approved where it fits.

## Example (real negOptim code, Trg_Assortment)
```apex
/**
 * @author ULiT
 * @date 07-12-2026
 * @description Trigger on Assortment__c
**/
trigger Trg_Assortment on Assortment__c (before insert, before update, after insert, after update, after delete) {
    // Prevent to enter in the trigger business rules if administrator want to disable it.
    if (NegoptimHelper.isTriggerDisabled('Trg_Assortment')) return;
    if (Trigger.isBefore) {
        if (Trigger.isInsert) {
            Trg_Assortment_Handler.onBeforeInsert(Trigger.new);
        }
        if (Trigger.isUpdate) {
            Trg_Assortment_Handler.onBeforeUpdate(Trigger.newMap, Trigger.oldMap);
        }
    }
    if (Trigger.isAfter) {
        if (Trigger.isInsert) {
            Trg_Assortment_Handler.onAfterInsert(Trigger.new);
        }
        if (Trigger.isUpdate) {
            Trg_Assortment_Handler.onAfterUpdate(Trigger.new, Trigger.oldMap);
        }
    }
}
```

Handler skeleton:
```apex
/**
 * @author ULiT
 * @date 07-12-2026
 * @description Trigger handler on Assortment__c
**/
public with sharing class Trg_Assortment_Handler {
    public static void onBeforeInsert(List<Assortment__c> newAssortments) {
        for (Assortment__c item : newAssortments) {
            if (String.isBlank(item.Name)) {
                item.addError(Label.MSG_Name_Required);
            }
        }
    }
}
```

Not approved: `trigger AssortmentTrigger …`, logic inside the trigger body, `switch on Trigger.operationType`, handler base classes or trigger frameworks, `OnBeforeInsert`.
