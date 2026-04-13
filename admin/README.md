# zoho-admin

Next.js 15 admin dashboard for Zoho Books (EU data center). Drives the real Zoho Books API — every button here fires an actual HTTP request to `www.zohoapis.eu`. No mocks, no stubs.

**Port:** 3001
**Org:** `20113728613` (EDU REWODAC LTD)
**Scope:** `ZohoBooks.fullaccess.all`

---

## Run

```bash
npm install
npm run dev
# → http://localhost:3001
```

Requires `.env.local` with Zoho credentials (gitignored — see parent `README.md`).

---

## What's on the page

### Dashboard (`/`)

Five sections, loaded in parallel via `lib/zoho.books()`:

1. **Organization** — edit org name, contact name, industry type, billing address (street, city, state, zip, country). Email is read-only (tied to admin Zoho account). Yellow notice explains logo upload has to be done in the Zoho Books UI directly (no public API).
2. **Tax rates** — create new tax rates with name + percentage. List shows active + inactive (filter `Taxes.All`). Per row: Mark inactive / Reactivate toggle + Delete. Inactive taxes are hidden from the invoice line-item dropdown but still visible in the table with an `Inactive` badge.
3. **Contacts** — create a customer with name, company, email, and **currency** (locked per customer). Table shows currency as a pill badge. Delete button with tooltip warning about transaction-linked deletions.
4. **Invoices** — create an invoice with a full body: customer (dropdown showing each customer's currency), invoice date, due date, reference number, terms, single line item (name, description, rate, quantity, **tax**), **discount %**, **discount before tax toggle**, **shipping charge**, **adjustment +/−**, **adjustment description**, notes. Table with status-aware row actions:
   - `draft` → Mark sent, Delete
   - `sent` / `viewed` / `overdue` / `partially_paid` → Pay in full, Void
   - All rows → View (detail page) + PDF (direct download)
5. **Notes** — operational reminders about the UI.

### Invoice detail (`/invoices/[id]`)

- Header with status badge and back link
- Summary grid: customer, dates, reference, currency, subtotal, total, payment made, balance
- Action buttons: Open PDF in new tab, Download PDF
- Line items table
- Notes + Terms
- **Email invoice to customer** form — prefilled with customer email (or `muaaz+zoho_test_1@studiolab.ae` fallback), prefilled subject + body containing `invoice.invoice_url`. Hint says "leave body blank to use Zoho's default HTML template".
- **Embedded PDF preview** via `<object>` + `<embed>` + link fallback (three-layer reliability for Chrome's flaky inline PDF viewer).

### PDF routes (`/invoices/[id]/pdf`)

- Default: `Content-Type: application/pdf`, `Content-Disposition: inline`, `Content-Length: {bytes}` — buffered via `arrayBuffer()` because Chrome's inline viewer needs the length.
- `?download=1` → `Content-Disposition: attachment` → force browser download dialog.

---

## Architecture

```
admin/
├── lib/
│   └── zoho.ts              # Server-only API client
│                            #   • getAccessToken() — globalThis cache survives hot reloads
│                            #   • mintAccessToken() — refresh_token → access_token
│                            #   • books() — JSON fetch wrapper with 401-retry-once
│                            #   • booksPdf() — PDF binary fetch with 401-retry-once
│                            #   • ZohoBooksError — throws with code, message, path
│
├── app/
│   ├── layout.tsx           # Minimal shell
│   ├── globals.css          # All styling (light theme, tables, badges, forms)
│   ├── error.tsx            # Error boundary — catches server action errors and renders inline
│   ├── page.tsx             # Dashboard (server component, load() fetches 5 resources in parallel)
│   ├── forms.tsx            # 'use client' forms: EditOrganizationForm, LogoUploadNotice,
│   │                        #   NewContactForm, NewTaxForm, NewInvoiceForm, EmailInvoiceForm
│   ├── actions.ts           # 'use server' mutations: 14 actions, all take FormData
│   └── invoices/[id]/
│       ├── page.tsx         # Invoice detail + PDF embed + email form
│       └── pdf/route.ts     # PDF proxy handler (inline/attachment)
│
├── .env.local               # gitignored — Zoho credentials
├── package.json             # Next.js 15, React 19, TypeScript
├── tsconfig.json
└── next.config.mjs
```

---

## Server actions (mutations)

All live in `app/actions.ts` as `'use server'` functions that accept `FormData`:

| Action | Endpoint | Purpose |
|---|---|---|
| `updateOrganization` | `PUT /organizations/{id}` | Edit org name/address/industry — wholesale address replacement |
| `createContact` | `POST /contacts` | Create customer with `currency_id` (locked at creation) |
| `deleteContact` | `DELETE /contacts/{id}` | Hard delete — fails if has transactions (code 3062) |
| `createTax` | `POST /settings/taxes` | Create tax rate (name + percentage) |
| `markTaxInactive` | `POST /settings/taxes/{id}/inactive` | Hide from invoice form but keep in DB |
| `markTaxActive` | `POST /settings/taxes/{id}/active` | Re-enable |
| `deleteTax` | `DELETE /settings/taxes/{id}` | Hard delete — fails if used (code 100019) |
| `createInvoice` | `POST /invoices` | Full body: dates, line item (+tax), discount %, shipping, adjustment |
| `markInvoiceSent` | `POST /invoices/{id}/status/sent` | draft → sent |
| `voidInvoice` | `POST /invoices/{id}/status/void` | sent → void (terminal) |
| `deleteDraftInvoice` | `DELETE /invoices/{id}` | Only works on drafts |
| `payInvoiceInFull` | `POST /customerpayments` | Records full-balance payment as `Stripe` payment mode → invoice status → paid |
| `emailInvoice` | `POST /invoices/{id}/email` | Send via Zoho mail (PDF attached). Omits `send_from_org_email_id` (EU DC rejects it) |

---

## Verified test matrix

Every form was exercised in the real browser via Playwright/preview automation on **2026-04-10**:

| # | Form / Action | What was tested | Result |
|---|---|---|:---:|
| T1 | `EditOrganizationForm` | Set zip=1086, city=Nicosia; state/country preserved | ✅ |
| T2 | `LogoUploadNotice` | Yellow info box + deep link to books.zoho.eu settings | ✅ |
| T3 | `NewContactForm` | `QA Customer USD` with `muaaz+zoho_test_2@studiolab.ae` and USD currency | ✅ currency locked |
| T4 | `NewTaxForm` | `QA Tax 7` at 7% → appears with Active badge | ✅ |
| T5a | `markTaxInactive` | Status flips, buttons swap to Reactivate, row dimmed, dropdown filter hides it | ✅ |
| T5b | `markTaxActive` | Status back to Active, reappears in invoice dropdown | ✅ |
| T5c | `deleteTax` (unused) | Row removed, count 3→2 | ✅ |
| T6 | `NewInvoiceForm` full body | Customer QA USD, rate=200, qty=2, VAT 19%, discount=5%, shipping=10 → **$462.20 USD** draft | ✅ math correct |
| T7 | `markInvoiceSent` | Draft → Sent, buttons swap to Pay/Void | ✅ |
| T8 | `payInvoiceInFull` | Sent → **Paid**, balance $0.00, payment via `/customerpayments` | ✅ |
| T9 | PDF preview `<object>` | Detail page shows 660×1000 embed with type=application/pdf | ✅ |
| T10 | `EmailInvoiceForm` | Submit with default (customer email + prefilled subject + body with invoice_url) → 200 | ✅ email sent |
| T11 | `deleteDraftInvoice` | Create fresh $1 draft → Delete → count back to previous | ✅ |
| T12 | `voidInvoice` | Create $99 draft → Mark sent → Void → status `Void` | ✅ |

---

## Scopes

The admin uses `ZohoBooks.fullaccess.all` — covers everything. If you want to narrow it, run the Self Client → Generate Code with:

```
ZohoBooks.contacts.{READ,CREATE,UPDATE,DELETE}
ZohoBooks.invoices.{READ,CREATE,UPDATE,DELETE}
ZohoBooks.customerpayments.{READ,CREATE}
ZohoBooks.settings.{READ,UPDATE}
```

**Warning:** when I tried this granular set on Zoho EU, the `multiorgprompt` endpoint returned 400 — one of the module names is not recognized on the EU DC. `fullaccess.all` worked instantly. See parent `docs/zoho-books-setup.md` § "Scope widening note".

---

## Dev tips

- **Hot reload and token cache:** `lib/zoho.ts` caches the access token on `globalThis` so Next.js module reloads don't force a mint on every edit. Without this, dev iteration hits Zoho's token endpoint rate limit quickly.
- **401 retry:** `books()` retries once on 401 by clearing the cache and re-minting. Covers the case where Zoho expires a token server-side before our local `expires_in` counter.
- **Errors:** any Zoho error propagates to `app/error.tsx` which shows the `code` + `message` inline with a Retry button. If you see a red box, the Zoho message tells you exactly what's wrong.
- **PDF not rendering inline?** Use the **Download PDF** or **Open PDF in new tab** buttons on the invoice detail page — those always work. Chrome's inline `<object>` PDF viewer is fussy on localhost.
- **Missing "Pay now" button in sent emails?** Clear the Body field in the email form. Zoho then uses its default HTML template, which includes the Pay-now button.

---

## See also

- **Parent README**: `../README.md` — project-wide overview + planned Stripe integration
- **Credential walkthrough**: `../docs/zoho-books-setup.md` — Self Client creation, OAuth flow, cURL cookbook, invoice lifecycle diagrams
- **Screenshots**: `../docs/screenshots/` — Self Client creation flow captured via Playwright
