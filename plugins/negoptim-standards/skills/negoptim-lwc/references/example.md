# Real negOptim LWC (invoiceDeletionRules, shortened)

`properties.js`
```js
import LBL_InvoiceDeletionRules_Settings from "@salesforce/label/c.LBL_InvoiceDeletionRules_Settings";
import LBL_InvoiceDeletionRules_PageTitle from "@salesforce/label/c.LBL_InvoiceDeletionRules_PageTitle";
import LBL_Save from "@salesforce/label/c.LBL_Save";

const Labels = {
    LBL_InvoiceDeletionRules_Settings,
    LBL_InvoiceDeletionRules_PageTitle,
    LBL_Save
}

const API_NAMES = {
    InvoiceSettings__mdt: {}
}

export {Labels, API_NAMES}
```

`invoiceDeletionRules.js`
```js
import { LightningElement, track } from 'lwc';
import { Labels, API_NAMES } from './properties';
import initData from '@salesforce/apex/InvoiceDeletionRulesCtrl.initData'
import { showNotification } from 'c/appHelper';

export default class InvoiceDeletionRules extends LightningElement {
    @track isLoading = true;
    @track labels = Labels;
    API_NAMES = API_NAMES;

    connectedCallback() {
        this.initData();
    }

    initData() {
        initData().then(response => {
            const parsedResult = JSON.parse(response);
            // map parsedResult into component state
            this.isLoading = false;
        }).catch(error => {
            showNotification(this, this.labels.LBL_Error, error?.body?.message || error?.message || error, 'error');
        })
    }
}
```

What the approved standard changes compared with this older component:
- export the label object as `labels` (camelCase), not `Labels`;
- no `console.log` in the catch block (it was removed here);
- single quotes in imports.
