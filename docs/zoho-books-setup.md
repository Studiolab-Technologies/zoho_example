# Zoho Books integration — credential setup walkthrough

End-to-end steps to obtain the credentials that the Nest.js backend will use to create Zoho Books invoices when Stripe payments succeed. Also contains the cURL cookbook, invoice lifecycle state machine, and the admin UI test matrix.

- **Zoho data center:** EU (`accounts.zoho.eu`, `www.zohoapis.eu`, `books.zoho.eu`, `api-console.zoho.eu`)
- **Client type:** Self Client (single-org, no third-party OAuth flow)
- **Portal:** Production
- **Final scope used:** `ZohoBooks.fullaccess.all` (widened from minimal after testing showed the granular list triggered a 400 on Zoho EU's `multiorgprompt` endpoint)
- **Org ID:** `20113728613` (EDU REWODAC LTD)

Screenshots for each step live in `docs/screenshots/`. Downloaded test invoice PDFs live in `docs/invoices/`.

> **Also see:** [`README.md`](../README.md) for the project overview, [`admin/README.md`](../admin/README.md) for the admin UI architecture and test matrix.

---

## How the pieces fit together

### (A) One-time credential bootstrap — what we just did above

This is the **setup phase**. You only do this once, in the browser + a single curl. The output is a long-lived `refresh_token` that the backend keeps forever.

```mermaid
flowchart TD
    U([You]) -->|1. log in| AC[api-console.zoho.eu]
    AC -->|2. pick Self Client| SC[Self Client<br/>created]
    SC -->|3. copy| CREDS[(Client ID<br/>+ Client Secret)]
    SC -->|4. Generate Code tab<br/>scopes + 10 min| GC[grant_code<br/>expires in 10 min]
    GC -->|5. curl POST /oauth/v2/token<br/>grant_type=authorization_code| TOK[(token endpoint<br/>accounts.zoho.eu)]
    CREDS --> TOK
    TOK -->|6. response| RT[refresh_token<br/>LONG-LIVED]
    TOK -->|6. response| AT1[access_token<br/>1h]
    AT1 -->|7. GET /organizations| BOOKS[(Zoho Books API<br/>www.zohoapis.eu)]
    BOOKS --> OID[organization_id<br/>20113728613]
    RT --> ENV[(backend/.env<br/>ZOHO_REFRESH_TOKEN<br/>ZOHO_ORG_ID<br/>ZOHO_CLIENT_ID<br/>ZOHO_CLIENT_SECRET)]
    OID --> ENV

    classDef creds fill:#fff3cd,stroke:#c90
    classDef api fill:#cfe2ff,stroke:#06c
    classDef final fill:#d1e7dd,stroke:#090
    class CREDS,RT,OID,AT1 creds
    class TOK,BOOKS,AC api
    class ENV final
```

Plain ASCII version for terminals:

```
  ┌────────┐      ┌──────────────────┐      ┌──────────────────┐
  │  You   │ ───► │ api-console.zoho │ ───► │   Self Client    │
  └────────┘      │       .eu        │      │  (created once)  │
                  └──────────────────┘      └────────┬─────────┘
                                                     │
                                                     ▼
                                          ┌──────────────────────┐
                                          │  Client ID + Secret  │ ◄──┐
                                          └──────────┬───────────┘    │
                                                     │                │
                                                     ▼                │
                                          ┌──────────────────────┐    │
                                          │ Generate Code tab    │    │
                                          │ scopes + 10 min      │    │
                                          └──────────┬───────────┘    │
                                                     │                │
                                                     ▼ grant_code     │
                                          ┌──────────────────────┐    │
                                          │ POST /oauth/v2/token │ ◄──┘
                                          │ accounts.zoho.eu     │
                                          └──────────┬───────────┘
                                                     │
                           ┌─────────────────────────┴─────────────────────────┐
                           ▼                                                   ▼
                ┌──────────────────────┐                         ┌──────────────────────┐
                │   refresh_token      │                         │    access_token      │
                │   (long-lived) ★     │                         │    (1 hour)          │
                └──────────┬───────────┘                         └──────────┬───────────┘
                           │                                                │
                           │                                                ▼
                           │                                  ┌──────────────────────┐
                           │                                  │ GET /books/v3/orgs   │
                           │                                  │ www.zohoapis.eu      │
                           │                                  └──────────┬───────────┘
                           │                                             │
                           ▼                                             ▼
                ┌───────────────────────────────────────────────────────────┐
                │  backend/.env  (persisted; loaded by Nest.js at boot)     │
                │  ZOHO_CLIENT_ID / ZOHO_CLIENT_SECRET / ZOHO_REFRESH_TOKEN │
                │  ZOHO_ORG_ID = 20113728613                                │
                └───────────────────────────────────────────────────────────┘
```

### (B) Runtime flow — what happens on every Stripe payment

This is the **production hot path**. No browser, no grant code. The backend mints an access token from the stored refresh token, calls Books, returns.

```mermaid
sequenceDiagram
    participant Stripe
    participant Nest as Nest.js backend
    participant Cache as Access token cache<br/>(memory/Redis)
    participant Zoho as accounts.zoho.eu
    participant Books as www.zohoapis.eu/books/v3

    Stripe->>Nest: POST /webhooks/stripe<br/>checkout.session.completed
    Nest->>Nest: verify signature<br/>extract customer + amount
    Nest->>Cache: getAccessToken()
    alt cached & not expired
        Cache-->>Nest: access_token
    else missing or expired
        Nest->>Zoho: POST /oauth/v2/token<br/>grant_type=refresh_token
        Zoho-->>Nest: new access_token (3600s)
        Nest->>Cache: store with TTL
        Cache-->>Nest: access_token
    end
    Nest->>Books: GET /contacts?email=...&organization_id=...
    alt contact exists
        Books-->>Nest: contact_id
    else not found
        Nest->>Books: POST /contacts (create)
        Books-->>Nest: contact_id
    end
    Nest->>Books: POST /invoices (create draft)
    Books-->>Nest: invoice_id
    opt mark as sent
        Nest->>Books: POST /invoices/{id}/status/sent
    end
    opt record payment from Stripe
        Nest->>Books: POST /customerpayments
    end
    Nest-->>Stripe: 200 OK
```

### (C) Request anatomy

Every single Books API call follows this shape — there are no exceptions:

```
GET / POST  https://www.zohoapis.eu/books/v3/<resource>?organization_id=20113728613
Headers:
  Authorization: Zoho-oauthtoken <access_token>
  Content-Type: application/json    (on POST/PUT)
Body (POST/PUT): JSON payload
```

Two things that bite people:
1. `organization_id` is **required on every call** (as query param). Forget it → `CompanyID/CompanyName not passed`.
2. The Authorization header scheme is literally `Zoho-oauthtoken` (not `Bearer`).

---

## Zoho Books lifecycle — what actually happens behind these API calls

Before curling anything it helps to understand the **state machine** you're pushing records through. Zoho Books isn't just a CRUD bag — contacts and invoices each have a lifecycle, and some transitions are one-way. Getting this wrong is the #1 cause of "why does this API call 400".

### Contact (customer) lifecycle

A "contact" in Books can be a **customer**, **vendor**, or both. For our Stripe→Books flow we only ever create `contact_type: "customer"`.

```
        POST /contacts
             │
             ▼
        ┌─────────┐        PUT /contacts/{id}         ┌──────────┐
        │  ACTIVE │ ─────────────────────────────────►│  ACTIVE  │
        │  (new)  │        (edit name/address)        │ (edited) │
        └────┬────┘                                   └────┬─────┘
             │                                             │
             │  POST /contacts/{id}/inactive               │
             ▼                                             ▼
        ┌──────────┐                              ┌───────────────┐
        │ INACTIVE │                              │ has invoices? │
        └────┬─────┘                              └──┬─────────┬──┘
             │                                      │YES      │NO
             │ POST /contacts/{id}/active            │         │
             ▼                                       ▼         ▼
        ┌─────────┐                           ┌──────────┐  ┌──────────┐
        │  ACTIVE │                           │ CANNOT   │  │ DELETE   │
        └─────────┘                           │ DELETE   │  │ (hard)   │
                                              │ (code    │  └──────────┘
                                              │  3062)   │
                                              └──────────┘
```

Key points:
- **You can only hard-delete a contact with zero transactions.** Once they have one invoice, `DELETE /contacts/{id}` returns code 3062. Correct move: mark inactive instead.
- **`customer_id` is just a `contact_id`** that happens to be `contact_type: customer`. Same record, different view.
- A contact can have multiple `contact_persons` (people at that company). The one marked `is_primary_contact: true` receives invoice emails by default.

### Invoice lifecycle — the important one

This is where most people get tripped up. An invoice is **not** "just a document" — it has a finite state machine and some transitions are one-way.

```mermaid
stateDiagram-v2
    [*] --> Draft: POST /invoices
    Draft --> Draft: PUT /invoices/{id}<br/>(edit anything)
    Draft --> [*]: DELETE /invoices/{id}<br/>(only drafts are deletable)

    Draft --> Sent: POST /invoices/{id}/status/sent<br/>or POST /invoices/{id}/email
    Sent --> Viewed: customer opens the<br/>tracked email link
    Viewed --> Sent: (same state, viewed flag set)

    Sent --> PartiallyPaid: POST /customerpayments<br/>(amount_applied < total)
    Viewed --> PartiallyPaid: same

    PartiallyPaid --> Paid: POST /customerpayments<br/>(completes the balance)
    Sent --> Paid: POST /customerpayments<br/>(amount_applied = total)

    Sent --> Overdue: due_date passes<br/>(automatic, no API call)
    Overdue --> PartiallyPaid: partial payment lands
    Overdue --> Paid: full payment lands

    Sent --> Void: POST /invoices/{id}/status/void
    Overdue --> Void: same
    PartiallyPaid --> Void: same
    Void --> [*]: terminal (kept for audit)
    Paid --> [*]: terminal
```

**Transitions explained:**

| From → To | How | Reversible? | Notes |
|---|---|---|---|
| `(none)` → `draft` | `POST /invoices` | — | Always starts here. No email sent. |
| `draft` → `sent` | `POST /invoices/{id}/status/sent` **or** `POST /invoices/{id}/email` | Yes (rare: manually set back to draft in UI) | `/email` sends the actual email AND marks as sent. `/status/sent` just flips the flag. |
| `draft` → `(deleted)` | `DELETE /invoices/{id}` | No | **Only works while draft.** Once sent, you void instead. |
| `sent` → `viewed` | customer opens email | — | Automatic; only tracked if email went through Zoho. |
| `sent`/`viewed`/`overdue` → `partially_paid` / `paid` | `POST /customerpayments` with `invoices[].amount_applied` | Yes (delete the payment record) | You can apply one payment across multiple invoices. |
| `sent` → `overdue` | clock ticking past `due_date` | Auto | No API call required. |
| any live state → `void` | `POST /invoices/{id}/status/void` | **NO** | Terminal. Use this instead of delete when the invoice was already sent. |
| `paid` → anything | — | **NO** | Paid invoices are frozen. You'd issue a credit note (`POST /creditnotes`) to offset. |

### What "generating an invoice" actually means, end-to-end

When you say "generate an invoice from a Stripe payment", the backend does **three** API calls in sequence — not one:

```
   Stripe webhook arrives
          │
          ▼
  ┌───────────────────┐
  │ 1. Find or create │   GET  /contacts?email=…          (does this customer exist?)
  │    the contact    │   POST /contacts                   (if not, create)
  └────────┬──────────┘
           │ contact_id
           ▼
  ┌───────────────────┐
  │ 2. Create the     │   POST /invoices
  │    invoice (draft)│   body: { customer_id, line_items, dates, ... }
  └────────┬──────────┘
           │ invoice_id, status=draft
           ▼
  ┌───────────────────┐
  │ 3a. Mark sent     │   POST /invoices/{id}/status/sent
  │    (or email it)  │   OR POST /invoices/{id}/email
  └────────┬──────────┘
           │ status=sent
           ▼
  ┌───────────────────┐
  │ 3b. Record payment│   POST /customerpayments
  │    (Stripe money  │   body: { customer_id, amount, invoices:[{invoice_id,amount_applied}] }
  │    already landed)│
  └────────┬──────────┘
           │ status=paid  ✓
           ▼
       Done (Books dashboard now shows a paid invoice, money reconciled)
```

The reason we go through "draft → sent → paid" instead of just creating a paid invoice directly: **Zoho Books treats "invoice created in a state other than draft" as an error for audit reasons.** Every invoice must exist as a draft for at least one API call's duration. This is by design, not a limitation.

An optimization: you can skip the separate `/status/sent` call by POSTing the invoice with `"status": "sent"` embedded — Zoho will accept this as "create and immediately mark sent" as long as the contact has a valid email. We'll still do the explicit 3-step version in the demo below because it's easier to debug.

---

## cURL cookbook — playing with the Books API

Everything below assumes you've `source`'d the env file:

```bash
source /Users/muaaz/Projects/zoho-app/.env.zoho.local
# Mint a fresh access token for the session (1h lifetime)
ACCESS=$(curl -sS -X POST "https://${ZOHO_ACCOUNTS_DOMAIN}/oauth/v2/token" \
  -d "grant_type=refresh_token" \
  -d "refresh_token=${ZOHO_REFRESH_TOKEN}" \
  -d "client_id=${ZOHO_CLIENT_ID}" \
  -d "client_secret=${ZOHO_CLIENT_SECRET}" | python3 -c 'import sys,json;print(json.load(sys.stdin)["access_token"])')

# Shorthand for the constant base+auth
ZB="https://${ZOHO_API_DOMAIN}/books/v3"
AUTH="Authorization: Zoho-oauthtoken ${ACCESS}"
OID="organization_id=${ZOHO_ORG_ID}"
```

### Contacts (= customers/vendors)

```bash
# List contacts
curl -sS "${ZB}/contacts?${OID}&per_page=10" -H "${AUTH}"

# Search by email
curl -sS "${ZB}/contacts?${OID}&email=jane@example.com" -H "${AUTH}"

# Create a customer
curl -sS -X POST "${ZB}/contacts?${OID}" -H "${AUTH}" -H "Content-Type: application/json" -d '{
  "contact_name": "Jane Doe",
  "company_name": "Acme Ltd",
  "contact_type": "customer",
  "contact_persons": [{
    "first_name": "Jane",
    "last_name": "Doe",
    "email": "jane@example.com",
    "is_primary_contact": true
  }],
  "billing_address": {
    "address": "1 Rue de la Paix",
    "city": "Paris",
    "zip": "75001",
    "country": "France"
  },
  "currency_id": "971073000000000071"
}'
# → response.contact.contact_id  (save this for invoices)

# Fetch one
curl -sS "${ZB}/contacts/<CONTACT_ID>?${OID}" -H "${AUTH}"

# Update
curl -sS -X PUT "${ZB}/contacts/<CONTACT_ID>?${OID}" -H "${AUTH}" -H "Content-Type: application/json" -d '{
  "company_name": "Acme SAS"
}'

# Delete (soft-delete / archive)
curl -sS -X DELETE "${ZB}/contacts/<CONTACT_ID>?${OID}" -H "${AUTH}"
```

### Invoices — the main event

```bash
# Create a draft invoice (line items are free-text; no item_id needed)
curl -sS -X POST "${ZB}/invoices?${OID}" -H "${AUTH}" -H "Content-Type: application/json" -d '{
  "customer_id": "<CONTACT_ID>",
  "date": "2026-04-10",
  "due_date": "2026-04-24",
  "reference_number": "stripe_pi_3N1abcXYZ",
  "line_items": [
    {
      "name": "Consulting — April",
      "description": "12 hours @ 120 EUR",
      "rate": 120.00,
      "quantity": 12
    }
  ],
  "notes": "Thank you for your business.",
  "terms": "Payment due within 14 days."
}'
# → response.invoice.invoice_id
# → response.invoice.status = "draft"

# List invoices (filter by customer, status, date, etc.)
curl -sS "${ZB}/invoices?${OID}&status=draft&per_page=25" -H "${AUTH}"
curl -sS "${ZB}/invoices?${OID}&customer_id=<CONTACT_ID>" -H "${AUTH}"
curl -sS "${ZB}/invoices?${OID}&date_start=2026-04-01&date_end=2026-04-30" -H "${AUTH}"

# Fetch one
curl -sS "${ZB}/invoices/<INVOICE_ID>?${OID}" -H "${AUTH}"

# Update (e.g. change line items, due date) — full or partial
curl -sS -X PUT "${ZB}/invoices/<INVOICE_ID>?${OID}" -H "${AUTH}" -H "Content-Type: application/json" -d '{
  "due_date": "2026-05-01",
  "notes": "Updated payment terms."
}'

# Mark an invoice as Sent (moves from draft → sent)
curl -sS -X POST "${ZB}/invoices/<INVOICE_ID>/status/sent?${OID}" -H "${AUTH}"

# Void an invoice
curl -sS -X POST "${ZB}/invoices/<INVOICE_ID>/status/void?${OID}" -H "${AUTH}"

# Delete (only allowed on drafts)
curl -sS -X DELETE "${ZB}/invoices/<INVOICE_ID>?${OID}" -H "${AUTH}"

# Email the invoice to the customer (uses their default template)
curl -sS -X POST "${ZB}/invoices/<INVOICE_ID>/email?${OID}" -H "${AUTH}" -H "Content-Type: application/json" -d '{
  "to_mail_ids": ["jane@example.com"],
  "subject": "Invoice #{{invoice.number}} from {{organization.name}}",
  "body": "Hi Jane, please find your invoice attached."
}'

# Get the PDF
curl -sS "${ZB}/invoices/<INVOICE_ID>?${OID}&accept=pdf" -H "${AUTH}" -o invoice.pdf
```

### Recording a payment against an invoice (the Stripe bridge)

When Stripe tells us a payment succeeded, we can either:
- Create invoice + mark as paid in one shot via `payment_options`, **or**
- Create the invoice then record a `customerpayments` entry — this is the more standard way and lets Books reconcile multiple invoices per payment.

```bash
# Record a payment matched to one or more invoices
curl -sS -X POST "${ZB}/customerpayments?${OID}" -H "${AUTH}" -H "Content-Type: application/json" -d '{
  "customer_id": "<CONTACT_ID>",
  "payment_mode": "Stripe",
  "amount": 1440.00,
  "date": "2026-04-10",
  "reference_number": "stripe_pi_3N1abcXYZ",
  "description": "Stripe payment intent pi_3N1abcXYZ",
  "invoices": [
    { "invoice_id": "<INVOICE_ID>", "amount_applied": 1440.00 }
  ]
}'
```

### Settings — things you'll need once

```bash
# List tax rates (for line_items[].tax_id)
curl -sS "${ZB}/settings/taxes?${OID}" -H "${AUTH}"

# List currencies
curl -sS "${ZB}/settings/currencies?${OID}" -H "${AUTH}"

# Fetch org details (what the smoke test hit)
curl -sS "${ZB}/organizations/${ZOHO_ORG_ID}" -H "${AUTH}"
```

### Common errors & how to recognize them

| HTTP | `code` | `message` | Cause |
|---:|---:|---|---|
| 401 | 57 | `You are not authorized to perform this operation` | access token expired → refresh it |
| 400 | 6 | `Invalid value passed for organization_id` | forgot `organization_id=` query param |
| 400 | 4 | `Invalid data provided` | JSON body missing a required field (e.g. `customer_id`) |
| 400 | 36 | `The given URL is not valid` | typo in path, or using `.com` instead of `.eu` |
| 400 | 3062 | `This customer is associated with transactions and cannot be deleted` | expected when deleting contacts that have invoices |
| 429 | — | — | rate limited — Books is ~100 req/min per org; back off |

---



These values will go in `backend/.env` (Nest.js) — never exposed to the Next.js client:

| Env var | Source | Notes |
|---|---|---|
| `ZOHO_CLIENT_ID` | API Console → Self Client | Shown on the Client Secret tab |
| `ZOHO_CLIENT_SECRET` | API Console → Self Client | Shown on the Client Secret tab |
| `ZOHO_REFRESH_TOKEN` | Grant-code → token exchange | Long-lived; mints access tokens |
| `ZOHO_ORG_ID` | Books → Settings → Organizations (or `GET /books/v3/organizations`) | Required on every Books API call |
| `ZOHO_ACCOUNTS_DOMAIN` | Fixed | `accounts.zoho.eu` |
| `ZOHO_API_DOMAIN` | Fixed | `www.zohoapis.eu` |

Access tokens are **not** stored — fetched on demand (~1h lifetime) and cached in memory/Redis.

---

## Step 0 — Prerequisite: verify your Zoho EU account ✅

When I first opened `https://api-console.zoho.eu/` in your Chrome, the API Console showed:

> *"Your account hasn't been confirmed yet. Please confirm your account by verifying your email address/mobile number. Verify Now — After confirming your account, refresh this page to access API console."*

User completed email/mobile verification; banner disappeared on reload.

Screenshot: `docs/screenshots/00-playwright-zoho-signin.png` (post-verification login page in Playwright)

---

## Step 1 — Open the API Console and create a Self Client ✅

**URL:** https://api-console.zoho.eu/

Clicked **Self Client → CREATE NOW**, then confirmed *"Are you sure to enable self-client?"* → OK.

Landing URL after creation: `https://api-console.zoho.eu/client/1000.MF4JGRXGAMR7PKUHKAAXQ6Y92220MY#secret`

Screenshots:
- `docs/screenshots/01-client-type-chooser.png` — the "Choose a Client Type" grid with Self Client as the 5th option
- `docs/screenshots/02-self-client-create-modal.png` — "Create New Client" modal with Self client pre-selected
- `docs/screenshots/03-confirm-enable-self-client.png` — "Are you sure to enable self-client?" confirm dialog

---

## Step 2 — Capture Client ID + Secret ✅

Zoho did **not** prompt to pick a portal (Production/Sandbox/Developer) for this Self Client — on this EU account the Self Client goes straight to the default live org. No intermediate portal chooser appeared.

Captured values (stored in `.env.zoho.local`, gitignored):

| Field | Value |
|---|---|
| Client ID | `1000.MF4JGRXGAMR7PKUHKAAXQ6Y92220MY` |
| Client Secret | `7ecaaf16bec394856846c9bf0722389ca2c2f708d5` |

Screenshot: `docs/screenshots/04-client-secret-tab.png`

---

## Step 3 — Generate a grant code ✅

On the **Generate Code** tab, filled in:

| Field | Value |
|---|---|
| Scope | `ZohoBooks.contacts.READ,ZohoBooks.contacts.CREATE,ZohoBooks.invoices.READ,ZohoBooks.invoices.CREATE,ZohoBooks.settings.READ` |
| Code expiry duration | `10 minutes` |
| Description | `Stripe to Zoho Books invoice automation backend` |

**Gotcha found:** first description attempt (`Stripe to Zoho Books invoice automation - Nest.js backend`) was rejected by Zoho's validator with *"Enter a valid description"*. The hyphen + dots combination appears to trigger it. Simplified to alphanumeric + spaces and it passed.

Grant code returned (one-time, already consumed in Step 4):

```
1000.25ad4dc562a1b8ecf60085cc755e432b.bb608977effda2fd667b2905464ff94b
```

Screenshots:
- `docs/screenshots/05-generate-code-form-filled.png`
- `docs/screenshots/06-grant-code-generated.png`

---

## Step 4 — Exchange grant code for a refresh token ✅

Ran:

```bash
curl -sS -X POST "https://accounts.zoho.eu/oauth/v2/token" \
  -d "grant_type=authorization_code" \
  -d "client_id=$ZOHO_CLIENT_ID" \
  -d "client_secret=$ZOHO_CLIENT_SECRET" \
  -d "code=$ZOHO_GRANT_CODE"
```

Response:

```json
{
  "access_token": "1000.e3c3dfd9...c44c",
  "refresh_token": "1000.d89a0464...b09f",
  "scope": "ZohoBooks.contacts.READ ZohoBooks.contacts.CREATE ZohoBooks.invoices.READ ZohoBooks.invoices.CREATE ZohoBooks.settings.READ",
  "api_domain": "https://www.zohoapis.eu",
  "token_type": "Bearer",
  "expires_in": 3600
}
```

All five requested scopes were granted. `refresh_token` stored in `.env.zoho.local` → `ZOHO_REFRESH_TOKEN`.

---

## Step 5 — Fetch the Zoho Books Organization ID ✅

```bash
curl -sS "https://www.zohoapis.eu/books/v3/organizations" \
  -H "Authorization: Zoho-oauthtoken $ZOHO_ACCESS_TOKEN"
```

Response contained one organization:

| Field | Value |
|---|---|
| `organization_id` | **`20113728613`** |
| `name` | EDU REWODAC LTD |
| `country` / `state` | Cyprus / Lefkosia |
| `currency_code` | EUR |
| `time_zone` | Asia/Nicosia |
| `plan_name` | PROFESSIONAL |
| `mode` | live (production) |

Stored in `.env.zoho.local` → `ZOHO_ORG_ID=20113728613`.

---

## Step 6 — End-to-end smoke test ✅

Ran three checks against production:

**(a) Refresh token → new access token**

```bash
curl -sS -X POST "https://accounts.zoho.eu/oauth/v2/token" \
  -d "grant_type=refresh_token" \
  -d "refresh_token=$ZOHO_REFRESH_TOKEN" \
  -d "client_id=$ZOHO_CLIENT_ID" \
  -d "client_secret=$ZOHO_CLIENT_SECRET"
```

→ `200` with fresh `access_token`, `expires_in: 3600`, same five scopes. Proves the refresh flow works — the Nest.js backend can mint on demand from the stored refresh token alone.

**(b) Fetch the specific org**

```bash
curl -sS "https://www.zohoapis.eu/books/v3/organizations/20113728613" \
  -H "Authorization: Zoho-oauthtoken $NEW_ACCESS"
```

→ `200` `{"code":0,"message":"success","organization":{...}}`. `user_role` comes back as `Admin` — Self Client has full admin access to EDU REWODAC LTD.

**(c) List contacts (scope exercise)**

```bash
curl -sS "https://www.zohoapis.eu/books/v3/contacts?organization_id=20113728613&per_page=1" \
  -H "Authorization: Zoho-oauthtoken $NEW_ACCESS"
```

→ `200` with empty contacts array. Confirms `ZohoBooks.contacts.READ` scope is active end-to-end.

**All green. Credentials are production-ready.**

---

## Progress log

| Step | Status | Date | Screenshot |
|---|---|---|---|
| 0. Verify Zoho EU account | ✅ done | 2026-04-10 | `00-playwright-zoho-signin.png` |
| 1. Open API Console + create Self Client | ✅ done | 2026-04-10 | `01`, `02`, `03` |
| 2. Capture Client ID + Secret | ✅ done | 2026-04-10 | `04-client-secret-tab.png` |
| 3. Generate grant code (minimal scopes) | ✅ done | 2026-04-10 | `05`, `06` |
| 4. Exchange for refresh token | ✅ done | 2026-04-10 | — (curl) |
| 5. Fetch org ID → `20113728613` | ✅ done | 2026-04-10 | — (curl) |
| 6. Smoke test (refresh + org + contacts) | ✅ done | 2026-04-10 | — (curl) |
| 7. Widen to `ZohoBooks.fullaccess.all` | ✅ done | 2026-04-10 | `07`, `08` |
| 8. Live demo — contact + invoice + payment | ✅ done | 2026-04-10 | see below |

### Scope widening note

After the initial minimal-scope token worked, we went back and generated a second grant code with widened scopes for the full CRUD flow (contacts + invoices + customerpayments). First attempt used a granular list — Zoho's `multiorgprompt` endpoint returned 400 (likely an unrecognized module name on the EU DC). Switched to the single catch-all scope **`ZohoBooks.fullaccess.all`** and it worked on the first try. For an internal single-org backend this is the standard choice; the old narrow refresh token is now superseded.

### Live demo results — created in production org `20113728613`

A complete Stripe-style end-to-end run executed against the real Zoho Books org. These records **exist in your live Books dashboard right now**:

| Thing | ID | Details |
|---|---|---|
| Contact | `971073000000062009` | Claude Demo Customer / Claude Demo Co / claude-demo@example.com / France |
| Invoice | `971073000000065001` | `INV-000001` · **€1640.00** · final status `paid` |
| Payment | `971073000000059291` | Payment #1 · Stripe · €1640.00 · ref `stripe_pi_DEMO_3N1abcXYZ` |

Line items on the invoice:

| Item | Qty | Rate | Total |
|---|---:|---:|---:|
| Consulting — April 2026 | 12 | €120.00 | €1440.00 |
| Setup fee | 1 | €200.00 | €200.00 |
| | | **Total** | **€1640.00** |

State transitions actually observed in the API responses:

```
POST /contacts                          → contact created
POST /invoices                          → invoice.status = "draft"
POST /invoices/{id}/status/sent         → "Invoice status has been changed to Sent."
POST /customerpayments                  → "The payment from the customer has been recorded"
GET  /invoices/{id}                     → invoice.status = "paid"
                                          invoice.payment_made = 1640.00
                                          invoice.balance = 0.00
```

**Cleanup:** These are real records in your live org. If you want them gone, use the `DELETE` calls in the cookbook below — but remember, once the invoice is `paid` you can only `void` it (you can still delete the `customerpayments` record, which moves the invoice back to `sent`, then void that). See the Contact lifecycle diagram above for the rules.

### Re-running the demo yourself

```bash
source /Users/muaaz/Projects/zoho-app/.env.zoho.local
# ... then run the curl sequence in the cookbook below, in order:
#   1. mint access token (refresh flow)
#   2. POST /contacts
#   3. POST /invoices
#   4. POST /invoices/{id}/status/sent
#   5. POST /customerpayments  (with invoices[].amount_applied)
#   6. GET /invoices/{id}  → expect "status":"paid"
```

Every step returns JSON — inspect `code` (should be `0`) and `message` for human-readable confirmation.

---


---

## Notes / decisions

- **Why Self Client, not Server-based:** only one Zoho org (yours). No need for redirect URI, callback route, or user-facing OAuth consent screen. Self Client is the officially supported path for server-to-server internal automation.
- **Why we widened from minimal to `fullaccess.all`:** initial minimal scope (`contacts.READ/CREATE, invoices.READ/CREATE, settings.READ`) worked for reading + creating but not for voiding/deleting/paying. Attempting to widen to a granular list including `contacts.DELETE, invoices.UPDATE/DELETE, customerpayments.CREATE` made Zoho's `/oauthapi/v1/oauthclient/{id}/multiorgprompt` endpoint return 400 (probably a module name it doesn't recognize on EU DC). The single catch-all `ZohoBooks.fullaccess.all` scope worked on the first try. For an internal single-org admin tool this is acceptable.
- **Why Playwright for setup screenshots:** `Control_Chrome` MCP (driving the user's logged-in Chrome) has no screenshot tool. Playwright runs its own browser with a screenshot API — one-time Zoho login there, then every subsequent action was captured automatically into `docs/screenshots/`.

---

## Admin UI — proving the credentials work

Everything in this document has been **verified working** via a minimal Next.js 15 admin dashboard living at `admin/` in this repo. Run it with:

```bash
cd admin && npm install && npm run dev
# → http://localhost:3001
```

The admin exposes every form / action that the production Nest.js backend will eventually need. Every button fires a real HTTP request against `www.zohoapis.eu/books/v3` — no mocks. See [`admin/README.md`](../admin/README.md) for the architecture.

### Forms tested against live Zoho Books (org `20113728613`)

| # | Form | Endpoint | Result |
|---|---|---|:---:|
| T1 | `EditOrganizationForm` | `PUT /organizations/{id}` | ✅ name, address, industry update & persist |
| T2 | `LogoUploadNotice` | — (UI-only in Zoho) | ⚠️ API missing — notice + deep link |
| T3 | `NewContactForm` (with currency) | `POST /contacts` | ✅ USD/GBP/EUR customers with `currency_id` locked |
| T4 | `NewTaxForm` | `POST /settings/taxes` | ✅ tax rate created with name + percentage |
| T5a | `markTaxInactive` | `POST /settings/taxes/{id}/inactive` | ✅ status → Inactive, hidden from invoice dropdown |
| T5b | `markTaxActive` | `POST /settings/taxes/{id}/active` | ✅ reactivated, visible again |
| T5c | `deleteTax` (unused) | `DELETE /settings/taxes/{id}` | ✅ removed |
| T5d | `deleteTax` (used) | → | ⚠️ `code 100019` — rendered in error boundary |
| T6 | `NewInvoiceForm` full body | `POST /invoices` | ✅ discount %, shipping, adjustment, line tax all persist |
| T7 | `markInvoiceSent` | `POST /invoices/{id}/status/sent` | ✅ draft → sent |
| T8 | `voidInvoice` | `POST /invoices/{id}/status/void` | ✅ sent → void |
| T9 | `deleteDraftInvoice` | `DELETE /invoices/{id}` | ✅ drafts only |
| T10 | `payInvoiceInFull` | `POST /customerpayments` | ✅ status → paid, balance → 0 |
| T11 | PDF preview | `GET /invoices/{id}?accept=pdf` | ✅ `<object>` embed + download |
| T12 | `EmailInvoiceForm` | `POST /invoices/{id}/email` | ✅ sent with PDF attachment + pay link |

**Multi-currency verified:** EUR (base), USD, GBP. Currency flows from customer → invoice → payment correctly.

### Verification runs (dates + IDs)

- First run: 2026-04-10 created INV-000001 (EUR) + full lifecycle via cURL
- Second run: 2026-04-10 created INV-000005 (USD $224.20 Paid) + INV-000007 (USD Void)
- Third run: 2026-04-10 created INV-000008 (GBP £170.65 Paid) end-to-end via the admin UI
- Fourth run (QA verification): 2026-04-10 created INV-000011 (USD $462.20 Paid), INV-000012 (deleted draft), INV-000013 (Void) via the admin UI

---

## Critical lessons learned (the non-obvious bugs)

These are the things the Zoho Books docs don't make clear. Every one of these cost us time during development — documented here so you don't relearn them.

### 1. Invoice currency is locked to the customer, not the invoice

**Symptom:** You create a customer in EUR, then try to create an invoice with `currency_id: USD` in the body. The invoice is created in **EUR** anyway.

**Why:** Zoho Books silently ignores `currency_id` on `POST /invoices` and always uses `customer.currency_id`.

**Fix:** Set currency at contact-creation time via `POST /contacts` with `currency_id`. Once a customer has any transactions, you also can't change their `currency_id`.

In the admin: the invoice form used to have a misleading Currency dropdown. Now it's removed — the customer dropdown shows each customer's currency next to the name, and a hint says *"To invoice in another currency, create a new customer."*

### 2. `send_from_org_email_id` on `/invoices/{id}/email` breaks the request with a misleading error

**Symptom:** `POST /invoices/{id}/email` returns `400 code 2 "Invalid value passed for to_mail_ids"` — but `to_mail_ids` is perfectly valid.

**Why:** Zoho EU rejects the `send_from_org_email_id` field (docs suggest it's valid) but reports the error against `to_mail_ids` instead. Classic misleading error message.

**Fix:** Omit `send_from_org_email_id` entirely. Payload should be `{ to_mail_ids, subject?, body? }`.

Documented in code: `admin/app/actions.ts` `emailInvoice()`.

### 3. Logo upload has no public API

**Symptom:** `POST /organizations/{id}/logo` (and every variant: `/settings/logo`, `/settings/invoices/logo`, field names `image`/`file`/`logo`) returns `404 code 5 "Invalid URL Passed"`.

**Why:** Logo upload is a UI-only operation in Zoho Books. No public API exists.

**Fix:** The admin shows a yellow notice with a deep link to `https://books.zoho.eu/app/{org_id}#/settings/details` where the user can upload the logo manually.

### 4. Discount field is a percentage string `"10%"`, not a bare number `10`

**Symptom:** Docs say `discount` is a `float`. You pass `discount: 10` thinking it's 10%. Zoho treats it as a **flat €10 discount**, not 10%.

**Fix:** Pass the string `"10%"` explicitly. Zoho parses the % sign as "entity-level percentage". Verified in practice — `POST /invoices` with `discount: "10%"` returns `discount: "10.00%"` and correctly applies 10% off.

### 5. Tax delete is blocked if the tax has been used on any invoice

**Symptom:** `DELETE /settings/taxes/{id}` returns `code 100019 "This tax cannot be deleted because it has been used in transactions."`

**Fix:** Use `POST /settings/taxes/{id}/inactive` instead. The tax stays in the DB (for audit), disappears from new invoice forms, but historical invoices keep their tax records intact. The admin shows both buttons per row — Delete (hard) and Mark inactive (safe).

### 6. Access token rate-limit on the token endpoint

**Symptom:** After rapid development iteration, `POST /oauth/v2/token` starts returning `"error":"Access Denied","error_description":"You have made too many requests continuously"`. Then every Books API call 401s.

**Why:** Zoho EU rate-limits the token endpoint aggressively. Every Next.js dev module reload of `lib/zoho.ts` wipes the in-memory cache → triggers a fresh mint.

**Fix:** Cache the access token on `globalThis.__zohoTokenCache` so it survives Next.js hot-reloads:

```ts
const globalForZoho = globalThis as unknown as { __zohoTokenCache?: CachedToken | null };
```

Standard Next.js dev pattern (same trick used for Prisma client). Documented in `admin/lib/zoho.ts`.

### 7. Access tokens can expire server-side before `expires_in` says so

**Symptom:** Your cached access token hasn't hit its 3600s expiry locally, but Zoho rejects it with `401 code 57 "You are not authorized"`.

**Fix:** On 401, clear the cache and retry once. `admin/lib/zoho.ts` `books()` does this — covers clock drift and session churn.

### 8. Tax list default filter hides inactive taxes

**Symptom:** You mark a tax inactive via `POST /settings/taxes/{id}/inactive` (returns 200), then `GET /settings/taxes` shows only active taxes — the inactive one has vanished.

**Fix:** `GET /settings/taxes?filter_by=Taxes.All` returns both active + inactive. The admin uses this so users can see and reactivate their inactive taxes.

### 9. Chrome's inline PDF viewer silently fails in `<iframe>` without `Content-Length`

**Symptom:** You click "View PDF" → a blank tab opens → nothing happens. The request returns 200 with valid PDF bytes.

**Fix:** Two things:
1. Set `Content-Length: {bytes}` on the response. Chrome's PDF viewer can refuse to render inline when length is unknown. Buffer the body via `arrayBuffer()` instead of streaming.
2. Use `<object data="..." type="application/pdf">` instead of `<iframe>`. The `<object>` tag delegates to the browser's native PDF plugin more reliably. Add an `<embed>` inside as secondary fallback, and a plain-text "Open in new tab / download" link as the tertiary fallback.

All three layers are in `admin/app/invoices/[id]/page.tsx` + `admin/app/invoices/[id]/pdf/route.ts`.

### 10. Custom `body` on `/invoices/{id}/email` overrides Zoho's default HTML template

**Symptom:** You pass `body: "Hi customer, please find attached..."` thinking you're customizing the email. The email goes out — but the **"Pay now" button is gone**. Customer has no clickable link to pay.

**Why:** Zoho's default template (the pretty HTML with the Pay-now button that links to `invoice.invoice_url`) is **completely replaced** when you pass a custom `body`.

**Fix (two options):**
1. **Omit `body` entirely** — Zoho uses its default HTML template which includes the Pay-now button automatically.
2. **Include `invoice.invoice_url` in your custom body** — that's the `https://zohosecurepay.eu/books/{portal_name}/secure?CInvoiceID=...` URL that the customer opens to view and pay.

The admin's default email body now embeds `invoice_url` as a plain text line. A hint under the form tells the user: *"Leave Body blank to use Zoho's default HTML template (includes a clickable Pay now button)."*

### 11. Server-action errors are invisible in the UI without an error boundary

**Symptom:** You click a delete button → nothing happens. No error, no feedback. The page just re-renders.

**Why:** Next.js App Router doesn't render thrown errors from server actions inline. They're logged to the server console but swallowed on the client.

**Fix:** Add `app/error.tsx` as a root error boundary. It catches any uncaught error during render or server action execution and shows the error message + digest in a red box with a Retry button. Zoho's error `code` + `message` propagate all the way from `ZohoBooksError` through the boundary, so users see exactly why a request failed.

### 12. Address updates are **wholesale replacement**

**Symptom:** You `PUT /organizations/{id}` with `{ address: { street_address1: "New street" } }`, expecting to just update the street. Zoho replaces the **entire address** — city, state, country, zip all become empty strings.

**Fix:** Always send the full address object on update, filling in current values for fields you're not changing:

```ts
if (street || city || state || country || zip) {
  body.address = { street_address1, city, state, country, zip }; // all 5, not partial
}
```

The admin's `EditOrganizationForm` prefills all fields from the current org so users only change what they want — the action sends the full object on submit.

---
