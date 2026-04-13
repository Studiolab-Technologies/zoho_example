'use client';

import { useFormStatus } from 'react-dom';
import {
  createContact,
  createInvoice,
  createTax,
  emailInvoice,
  updateOrganization,
} from './actions';

function SubmitButton({ label, className = 'primary' }: { label: string; className?: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={className} disabled={pending}>
      {pending ? '…' : label}
    </button>
  );
}

type OrgEditable = {
  name: string;
  email?: string;
  contact_name?: string;
  industry_type?: string;
  currency_code?: string;
  address?: {
    street_address1?: string;
    city?: string;
    state?: string;
    country?: string;
    zip?: string;
  };
};

export function LogoUploadNotice({ orgId }: { orgId: string }) {
  return (
    <div
      style={{
        padding: '10px 14px',
        background: '#fff8e6',
        border: '1px solid #ffd971',
        borderRadius: 4,
        marginBottom: 12,
        fontSize: 12,
        color: '#946200',
      }}
    >
      <strong>Logo upload:</strong> Zoho Books doesn&apos;t expose logo upload
      through its public API — it&apos;s UI-only. Upload/replace your logo directly
      at{' '}
      <a
        href={`https://books.zoho.eu/app/${orgId}#/settings/details`}
        target="_blank"
        rel="noreferrer"
        style={{ color: '#946200', textDecoration: 'underline' }}
      >
        books.zoho.eu → Settings → Profile
      </a>
      . The logo then appears automatically on every invoice PDF the admin
      creates.
    </div>
  );
}

export function EditOrganizationForm({ org }: { org: OrgEditable }) {
  return (
    <form className="create create-invoice" action={updateOrganization}>
      <div className="grid">
        <label>
          Organization name *
          <input name="name" defaultValue={org.name} required />
        </label>
        <label>
          Contact name
          <input name="contact_name" defaultValue={org.contact_name || ''} />
        </label>
        <label>
          Industry
          <input name="industry_type" defaultValue={org.industry_type || ''} />
        </label>
        <label>
          Email (managed in Zoho settings)
          <input value={org.email || ''} disabled />
        </label>
      </div>

      <fieldset>
        <legend>Billing / From address (appears on every invoice)</legend>
        <div className="grid">
          <label style={{ gridColumn: 'span 2' }}>
            Street
            <input
              name="street_address1"
              defaultValue={org.address?.street_address1 || ''}
            />
          </label>
          <label>
            City
            <input name="city" defaultValue={org.address?.city || ''} />
          </label>
          <label>
            State
            <input name="state" defaultValue={org.address?.state || ''} />
          </label>
          <label>
            Zip
            <input name="zip" defaultValue={org.address?.zip || ''} />
          </label>
          <label>
            Country
            <input name="country" defaultValue={org.address?.country || ''} />
          </label>
        </div>
      </fieldset>

      <div className="submit-row">
        <SubmitButton label="Save organization" />
      </div>
    </form>
  );
}

export function NewContactForm({
  currencies,
  baseCurrencyId,
}: {
  currencies?: { currency_id: string; currency_code: string; currency_symbol: string }[];
  baseCurrencyId?: string;
}) {
  const list = currencies ?? [];
  return (
    <form className="create" action={createContact}>
      <input name="contact_name" placeholder="Contact name *" required />
      <input name="company_name" placeholder="Company" />
      <input name="email" type="email" placeholder="Email" />
      <select
        name="currency_id"
        defaultValue={baseCurrencyId ?? ''}
        title="Invoice currency (locked per customer)"
      >
        {list.length === 0 ? (
          <option value="">Loading currencies…</option>
        ) : (
          list.map((c) => (
            <option key={c.currency_id} value={c.currency_id}>
              {c.currency_symbol} {c.currency_code}
            </option>
          ))
        )}
      </select>
      <SubmitButton label="Create contact" />
    </form>
  );
}

type ContactOption = {
  contact_id: string;
  contact_name: string;
  currency_code?: string;
  currency_symbol?: string;
};
type TaxOption = { tax_id: string; tax_name: string; tax_percentage: number };
type OrgInfo = {
  name: string;
  country: string;
  currency_code: string;
  email?: string;
};

export function NewInvoiceForm({
  contacts,
  taxes,
  org,
  today,
  dueInTwoWeeks,
}: {
  contacts: ContactOption[];
  taxes: TaxOption[];
  org: OrgInfo;
  today: string;
  dueInTwoWeeks: string;
}) {
  return (
    <form className="create create-invoice" action={createInvoice}>
      <div className="from-box">
        <strong>From:</strong> {org.name} &middot; {org.country}
        <div className="meta">
          {org.email ? `${org.email} · ` : ''}Base currency: {org.currency_code}
        </div>
        <div className="meta" style={{ marginTop: 4, fontStyle: 'italic' }}>
          Edit these in the &ldquo;Organization&rdquo; section above. Applies to every invoice.
        </div>
      </div>

      <div className="grid">
        <label style={{ gridColumn: 'span 2' }}>
          Customer *
          <select name="customer_id" required defaultValue="">
            <option value="" disabled>
              Select customer…
            </option>
            {contacts.map((c) => (
              <option key={c.contact_id} value={c.contact_id}>
                {c.contact_name}
                {c.currency_code ? ` · ${c.currency_symbol || ''}${c.currency_code}` : ''}
              </option>
            ))}
          </select>
          <span className="hint">
            Invoice currency is locked to the customer. To invoice in another currency,
            create a new customer with that currency.
          </span>
        </label>

        <label>
          Invoice date
          <input type="date" name="date" defaultValue={today} />
        </label>

        <label>
          Due date
          <input type="date" name="due_date" defaultValue={dueInTwoWeeks} />
        </label>

        <label>
          Reference (e.g. Stripe PI)
          <input name="reference_number" placeholder="stripe_pi_…" />
        </label>

        <label>
          Terms
          <input name="terms" defaultValue="Net 14" />
        </label>
      </div>

      <fieldset>
        <legend>Line item</legend>
        <div className="grid">
          <label style={{ gridColumn: 'span 2' }}>
            Name *
            <input name="line_item_name" required defaultValue="Service" />
          </label>
          <label style={{ gridColumn: 'span 2' }}>
            Description
            <input name="line_item_description" placeholder="Optional" />
          </label>
          <label>
            Rate *
            <input name="rate" type="number" step="0.01" min="0" required defaultValue="100" />
          </label>
          <label>
            Quantity *
            <input name="quantity" type="number" step="1" min="1" required defaultValue="1" />
          </label>
          <label style={{ gridColumn: 'span 2' }}>
            Tax
            <select name="line_tax_id" defaultValue="">
              <option value="">No tax</option>
              {taxes.map((t) => (
                <option key={t.tax_id} value={t.tax_id}>
                  {t.tax_name} ({t.tax_percentage}%)
                </option>
              ))}
            </select>
          </label>
        </div>
      </fieldset>

      <fieldset>
        <legend>Adjustments (optional)</legend>
        <div className="grid">
          <label>
            Discount %
            <input
              name="discount"
              type="number"
              step="0.01"
              min="0"
              max="100"
              defaultValue="0"
            />
          </label>
          <label style={{ flexDirection: 'row', alignItems: 'center', gap: 6, textTransform: 'none', fontSize: 12 }}>
            <input name="is_discount_before_tax" type="checkbox" defaultChecked style={{ width: 'auto' }} />
            Apply before tax
          </label>
          <label>
            Shipping charge
            <input
              name="shipping_charge"
              type="number"
              step="0.01"
              min="0"
              defaultValue="0"
            />
          </label>
          <label>
            Adjustment (+/−)
            <input
              name="adjustment"
              type="number"
              step="0.01"
              defaultValue="0"
              placeholder="e.g. -5 or 10"
            />
          </label>
          <label style={{ gridColumn: 'span 2' }}>
            Adjustment description
            <input name="adjustment_description" placeholder="e.g. Loyalty discount" />
          </label>
        </div>
      </fieldset>

      <div className="grid">
        <label style={{ gridColumn: '1 / -1' }}>
          Notes (appears on the invoice PDF)
          <textarea name="notes" rows={2} defaultValue="Thank you for your business." />
        </label>
      </div>

      <div className="submit-row">
        <SubmitButton label="Create draft invoice" />
      </div>
    </form>
  );
}

export function NewTaxForm() {
  return (
    <form className="create" action={createTax}>
      <input name="tax_name" placeholder="Tax name (e.g. VAT 19%) *" required />
      <input
        name="tax_percentage"
        type="number"
        step="0.01"
        min="0"
        max="100"
        placeholder="Percentage *"
        required
      />
      <SubmitButton label="Add tax rate" />
    </form>
  );
}

export function EmailInvoiceForm({
  invoiceId,
  defaultTo,
  defaultSubject,
  defaultBody,
}: {
  invoiceId: string;
  defaultTo: string;
  defaultSubject: string;
  defaultBody: string;
}) {
  return (
    <form className="create create-invoice" action={emailInvoice}>
      <input type="hidden" name="invoice_id" value={invoiceId} />
      <div className="grid">
        <label style={{ gridColumn: '1 / -1' }}>
          To (comma-separated) *
          <input name="to_mail_ids" defaultValue={defaultTo} required />
        </label>
        <label style={{ gridColumn: '1 / -1' }}>
          Subject
          <input name="subject" defaultValue={defaultSubject} />
        </label>
        <label style={{ gridColumn: '1 / -1' }}>
          Body
          <textarea name="body" rows={4} defaultValue={defaultBody} />
        </label>
      </div>
      <div className="submit-row">
        <SubmitButton label="Send email via Zoho" />
      </div>
    </form>
  );
}
