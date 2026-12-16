# Armodilo FedEx Dispute Form Builder

Fills in FedEx Ground's **Clearance Charges Dispute Notification Form** from a FedEx commercial
invoice, the same way the Commercial Invoice Builder works.

1. Upload the FedEx commercial invoice (.txt or PDF), or start a blank form.
2. Check and edit every field. The preview on the right is the real PDF that downloads.
3. Download the PDF. You're asked to sign first: draw a signature, type your name, or unlock
   Armodilo's saved shipping signature with its password. Then send it to FedEx
   (dutytaxdisputes@fedex.com or fax 1-800-901-2285).

The signature is only kept while the page is open; it isn't saved in the browser.

## What fills in from the invoice

| Form field | From the invoice |
| --- | --- |
| Contact information | The recipient: the importer (or the consignee if there's no importer) |
| Billing company name | The importer's company (or consignee's) |
| Relationship | Consignee (recipient) is ticked |
| Tracking ID # | Tracking number (or Air Waybill Nbr / the number in the file name) |
| Ship Date | Export date |

The **Explanation of dispute** text (Tablet Display Stands classified under 9403.20.0050 /
9403.70.8020, should be 8473.30.5100) is part of the FedEx form PDF and is never changed.

Both FedEx's own invoices (.txt or PDF) and the Armodilo-format PDF from the Commercial Invoice
Builder can be uploaded.

FedEx Account #, FedEx Invoice #, Entry # and Shipment Number aren't on the commercial invoice:
type them from the FedEx duty/tax bill. The page warns when they are empty, and when the invoice
itself declares the HS code being disputed.

## Files

| File | What it is |
| --- | --- |
| `index.html` | The page |
| `dispute-core.js` | Maps invoice values to the form and writes them onto the FedEx PDF. Starting choices (relationship, reasons) are in `DEFAULTS` at the top. |
| `ci-core.js` | Invoice reader, the same file as in the Commercial Invoice Builder |
| `assets.js` | Logo image only (unlike the Commercial Invoice Builder's copy, it has no signature) |
| `sig-locked.js` | Armodilo's saved signature, encrypted (AES-GCM, key from the password by PBKDF2). The password isn't stored anywhere in the site. To change the signature or password, re-encrypt it the same way. |
| `fedex-ground-dispute-form.pdf` | FedEx's blank form that the values are written onto |

## Updating

On GitHub, choose **Add file → Upload files** and upload the changed files. If `ci-core.js` changes in the
Commercial Invoice Builder, copy it here too. Don't copy `assets.js` over: it would bring back the
unlocked signature.

## Publishing

Settings → Pages → Deploy from a branch → `main` / root.
