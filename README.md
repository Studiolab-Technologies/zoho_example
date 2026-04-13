# zoho-app

Stripe → Zoho Books invoice automation — EU data center.

This repository contains:

1. **`admin/`** — A minimal Next.js 15 admin UI for managing Zoho Books directly (contacts, taxes, invoices, payments, PDFs, email). Useful for manual operations and as a reference implementation of the Zoho Books API client.
2. **`docs/`** — The full walkthrough of how the Zoho Books OAuth credentials were obtained (Self Client, scopes, grant code exchange), plus screenshots and a cURL cookbook.
3. **`.env.zoho.local`** — (gitignored) Root-level credentials used by the admin app and docs.

The end goal is a Next.js frontend + Nest.js backend where Stripe webhooks trigger Zoho Books invoice creation and payment reconciliation. Right now the admin UI is the working proof that all the Zoho building blocks are wired correctly.

---

## Quick start

```bash
# 1. Install admin dependencies
cd admin && npm install

# 2. Run the admin UI
npm run dev
# → http://localhost:3001

# 3. Open the dashboard — you'll see your Zoho Books org live
```

Credentials are already in `admin/.env.local` (gitignored). If you need to regenerate them, see `docs/zoho-books-setup.md` — specifically Step 3 (grant code) and Step 4 (token exchange).

---

## What's working

Every Zoho Books operation used by the admin has been tested end-to-end against the live EU API against org **`20113728613`** (EDU REWODAC LTD).

| Form / action | Zoho endpoint | Status |
|---|---|:---:|
| Update organization (name, address, industry, contact) | `PUT /organizations/{id}` | ✅ |
| Upload logo | — (UI-only in Zoho, notice + deep link) | ⚠️ no API |
| Create customer contact with currency | `POST /contacts` | ✅ |
| Delete contact | `DELETE /contacts/{id}` | ✅ (blocked by Zoho if has transactions) |
| Create tax rate | `POST /settings/taxes` | ✅ |
| Mark tax inactive / reactivate | `POST /settings/taxes/{id}/(in)active` | ✅ |
| Delete tax (unused) | `DELETE /settings/taxes/{id}` | ✅ |
| Delete tax (used) | — | ⚠️ returns `code 100019` (rendered in error box) |
| Create invoice with discount + shipping + adjustment + per-line tax | `POST /invoices` | ✅ |
| Mark invoice as sent | `POST /invoices/{id}/status/sent` | ✅ |
| Void invoice | `POST /invoices/{id}/status/void` | ✅ |
| Delete draft invoice | `DELETE /invoices/{id}` | ✅ (drafts only) |
| Pay invoice in full | `POST /customerpayments` | ✅ |
| View invoice PDF inline | `GET /invoices/{id}?accept=pdf` | ✅ `<object>` embed |
| Download invoice PDF | `GET /invoices/{id}?accept=pdf` + `download=1` | ✅ |
| Email invoice to customer | `POST /invoices/{id}/email` | ✅ |

**Currency flow verified in 3 currencies:** EUR (org default), USD, GBP. Invoice currency comes from the customer, not the invoice body — see `docs/zoho-books-setup.md` for details.

---

## Repository layout

```
zoho-app/
├── README.md                       # this file
├── .env.zoho.local                 # gitignored — Zoho credentials (duplicated in admin/.env.local)
├── .gitignore
├── .claude/
│   └── launch.json                 # Dev server config for Claude Code preview
├── admin/                          # Next.js 15 admin UI (port 3001)
│   ├── README.md                   # How to run + architecture
│   ├── app/
│   │   ├── layout.tsx
│   │   ├── globals.css
│   │   ├── page.tsx                # Dashboard (org, taxes, contacts, invoices)
│   │   ├── error.tsx               # Error boundary for server action failures
│   │   ├── forms.tsx               # 'use client' forms
│   │   ├── actions.ts              # 'use server' mutations
│   │   └── invoices/[id]/
│   │       ├── page.tsx            # Invoice detail + embedded PDF + email form
│   │       └── pdf/route.ts        # PDF proxy (Content-Length + inline/attachment)
│   ├── lib/
│   │   └── zoho.ts                 # Server-only API client (token cache, 401 retry)
│   └── .env.local                  # gitignored — Zoho credentials
└── docs/
    ├── zoho-books-setup.md         # Full credential walkthrough + cookbook + diagrams
    ├── screenshots/                # Self Client creation flow
    └── invoices/                   # Downloaded invoice PDFs from curl testing
```

---

## Key lessons learned (hard-won)

Developing against Zoho Books' EU API surfaced several things the docs don't make obvious:

1. **Invoice currency is locked to the customer, not the invoice.** Passing `currency_id` on `POST /invoices` is silently ignored — Zoho always uses `customer.currency_id`. To invoice in USD, you must create the customer with `currency_id: USD` first.
2. **`send_from_org_email_id` on `/invoices/{id}/email` triggers a misleading `code 2 "Invalid value passed for to_mail_ids"` error.** The docs suggest the field exists; in practice, on EU DC, it must be omitted.
3. **Logo upload has no public API.** Every variant (`POST /organizations/{id}/logo`, `/settings/logo`, `/settings/invoices/logo`, multiple field names) returns `code 5 "Invalid URL Passed"`. Logo upload is UI-only in Zoho Books.
4. **Discount format is `"10%"` (string), not `10` (number).** The docs say `discount` is a float. In practice Zoho treats a bare number as a flat currency amount and a string like `"10%"` as a percentage — my code uses the string format.
5. **Tax deletion is blocked once a tax has been used on any invoice** (`code 100019`). Use "Mark inactive" (`POST /settings/taxes/{id}/inactive`) instead.
6. **Access token rate-limit on the token endpoint.** Zoho EU rate-limits `/oauth/v2/token` aggressively. Every server code edit in Next.js dev mode hot-reloaded `lib/zoho.ts` and re-minted a token — we cache on `globalThis` to survive hot-reloads.
7. **Access tokens can expire server-side before `expires_in` says so.** The `books()` helper retries once on HTTP 401 by clearing the cache and re-minting.
8. **Contact list filter defaults to "Active".** The Tax list needs `filter_by=Taxes.All` to see inactive taxes; otherwise they're invisible in the UI.
9. **Chrome's inline PDF viewer fails silently in `<iframe>` on localhost without `Content-Length`.** The PDF route buffers bytes via `arrayBuffer()` and sets `Content-Length` so Chrome renders inline correctly — also use `<object>` with `<embed>` fallback instead of `<iframe>`.
10. **Custom `body` on `/invoices/{id}/email` overrides Zoho's default HTML template** (which contains the "Pay now" button). The admin now includes `invoice.invoice_url` directly in the default body text and hints the user to clear the body if they want Zoho's default template.

All of these are cross-referenced in the code with comments explaining *why* the non-obvious choice was made.

---

## Stripe integration (planned, not yet scaffolded)

The admin UI is step 1 — it proves every Zoho Books operation works. Step 2 is:

```
Stripe checkout.session.completed
       ↓
Nest.js webhook handler
  ├─ verify signature + idempotency
  ├─ extract customer email + amount
  ├─ Zoho: find-or-create contact (by email, with correct currency)
  ├─ Zoho: POST /invoices (draft)
  ├─ Zoho: POST /invoices/{id}/status/sent
  └─ Zoho: POST /customerpayments (Stripe payment recorded, invoice becomes paid)
```

The logic is already implemented as reusable server actions in `admin/app/actions.ts` — the Nest.js backend will call the same underlying helpers from `admin/lib/zoho.ts` (or a published version of it).

See `docs/zoho-books-setup.md` § "Runtime flow" for the full Mermaid sequence diagram.

---

## Development

```bash
# Typecheck
cd admin && npx tsc --noEmit

# Run
npm run dev

# Credentials verification (runs refresh → access → GET /organizations)
source .env.zoho.local
curl -sS -X POST "https://${ZOHO_ACCOUNTS_DOMAIN}/oauth/v2/token" \
  -d "grant_type=refresh_token" \
  -d "refresh_token=${ZOHO_REFRESH_TOKEN}" \
  -d "client_id=${ZOHO_CLIENT_ID}" \
  -d "client_secret=${ZOHO_CLIENT_SECRET}"
```

---

## Security notes

- The `.env.zoho.local` and `admin/.env.local` files contain the **refresh token** for a full-access Self Client. Anyone with these files can perform any operation on the Zoho Books org. They are gitignored.
- The admin UI runs on localhost only and has no authentication — it trusts whoever runs `npm run dev`. Do **not** expose it publicly without adding an auth layer.
- The Self Client uses `ZohoBooks.fullaccess.all` scope. Narrower scopes are possible but Zoho's EU DC rejects several granular scopes (see `docs/zoho-books-setup.md` § "Gotcha found").
- Rotating the refresh token: regenerate a grant code at https://api-console.zoho.eu/ → Self Client → Generate Code, then run Step 4 of `docs/zoho-books-setup.md`.

---

## License

Private / internal — not yet published.
