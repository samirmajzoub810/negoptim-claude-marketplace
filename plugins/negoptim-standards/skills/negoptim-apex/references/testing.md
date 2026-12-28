# negOptim Apex tests: the Testing decisions

Approved by the Senior Tech Lead (decision snapshot 2026-12-17). Closed lists: use only the approved options.

| Decision | Approved | Not approved |
|---|---|---|
| Test class [apx-tcls, apx-share] | `@isTest private class <Name>Test`, no sharing keyword | `public` test class, `with sharing` / `without sharing` on a test class |
| Test methods [apx-testm] | `/** <case and expected result> **/` right above `@isTest static void case1_validateInvoice()` | `testXxx` names, no description |
| Assertions [apx-assert] | `Assert` class: `Assert.areEqual(expected, actual, 'msg')`, `Assert.isTrue`, `Assert.isNotNull`, `Assert.fail` | `System.assertEquals()`, `System.assert()`, `System.assertNotEquals()` |
| Test data [apx-tdata] | `TestDataFactory.createXxx(...)`; `@TestSetup` for data shared by several methods | records built inline in the test (`new Invoice__c(...)` + `insert`) |
| Coverage cases [apx-tcov] | a bulk case (200+ records), a negative case (`Assert.fail()` in the `try`), a `System.runAs(user)` case | `@isTest(SeeAllData=true)` |
| Callouts [apx-calltest] | `Test.setMock(HttpCalloutMock.class, new XMock())`; `Test.isRunningTest()` bypass | Stub API (`System.StubProvider`, `Test.createStub`) |
| Async [tst-async] | `Test.startTest()` / `Test.stopTest()` around enqueue, batch and schedule calls, so the job runs before the asserts | `Test.getEventBus().deliver()` |

## Notes
- `TestDataFactory` is the one exception to `private`: `@isTest public class TestDataFactory`, because the test classes call it.
- The class template `assets/Test.cls.template` follows the Tech Lead's boilerplate: shared records are created in a private `static void init()` called by each method. `@TestSetup` is also approved; use it when several methods need the same records and they do not change them.
- When `TestDataFactory` has no builder for the object, add one there rather than building the record inside the test.
- Records from the factory may be changed and updated in the test (`buCountry.Status__c = 'Open'; update buCountry;` in the boilerplate).
- Platform events published between `Test.startTest()` and `Test.stopTest()` are delivered by `Test.stopTest()`.
- Batches in negOptim start through `NegoptimBatch.executeBatch(name, params, size)` (see `negoptim-async`); in a test, call it between `Test.startTest()` and `Test.stopTest()`.

## Example
```apex
/**
 * @author ULiT
 * @date 17-12-2026
 * @description Unit test class to test all cases of InvoiceServices
 **/
@isTest
private class InvoiceServicesTest {
    @TestSetup
    static void setup() {
        BusinessUnit__c region = TestDataFactory.createBusinessUnitRegion(true, 'EU');
    }

    /**
     * 201 invoices are validated in one call; all end with status Validated
     **/
    @isTest
    static void case1_validateInvoicesInBulk() {
        // 201 invoices from TestDataFactory
        Test.startTest();
        Integer validatedCount = 0; // = the result of the code under test
        Test.stopTest();
        Assert.areEqual(201, validatedCount, 'all invoices are validated');
    }

    /**
     * a missing contract raises InvoiceServiceException
     **/
    @isTest
    static void case2_validateWithoutContractFails() {
        try {
            // call the code under test
            Assert.fail('an InvoiceServiceException is expected');
        } catch (InvoiceServiceException e) {
            Assert.isNotNull(e.getMessage(), 'the exception has a message');
        }
    }
}
```
