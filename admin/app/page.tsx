import { books, ORG_ID } from '@/lib/zoho';
import {
  EditOrganizationForm,
  LogoUploadNotice,
  NewContactForm,
  NewInvoiceForm,
  NewTaxForm,
} from './forms';
import {
  deleteContact,
  deleteDraftInvoice,
  deleteTax,
  markInvoiceSent,
  markTaxActive,
  markTaxInactive,
  payInvoiceInFull,
  voidInvoice,
} from './actions';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

type Contact = {
  contact_id: string;
  contact_name: string;
  company_name: string;
  email: string;
  contact_type: string;
  has_transaction: boolean;
  currency_id?: string;
  currency_code?: string;
  currency_symbol?: string;
};

type Invoice = {
  invoice_id: string;
  invoice_number: string;
  customer_id: string;
  customer_name: string;
  date: string;
  due_date: string;
  total: number;
  balance: number;
  status: string;
  currency_symbol: string;
  reference_number?: string;
};

type OrganizationAddress = {
  street_address1?: string;
  street_address2?: string;
  city?: string;
  state?: string;
  country?: string;
  zip?: string;
};

type Organization = {
  name: string;
  currency_code: string;
  currency_symbol: string;
  currency_id: string;
  country: string;
  email?: string;
  contact_name?: string;
  industry_type?: string;
  address?: OrganizationAddress;
};

type Currency = {
  currency_id: string;
  currency_code: string;
  currency_symbol: string;
  is_base_currency: boolean;
};

type Tax = {
  tax_id: string;
  tax_name: string;
  tax_percentage: number;
  tax_type: string;
  is_inactive?: boolean;
  status?: string;
};

async function load() {
  const [contactsRes, invoicesRes, orgRes, currenciesRes, taxesRes] = await Promise.all([
    books<{ contacts: Contact[] }>('/contacts', {
      query: { per_page: 100, sort_column: 'created_time', sort_order: 'D' },
    }),
    books<{ invoices: Invoice[] }>('/invoices', {
      query: { per_page: 100, sort_column: 'created_time', sort_order: 'D' },
    }),
    books<{ organization: Organization }>(`/organizations/${ORG_ID}`),
    books<{ currencies: Currency[] }>('/settings/currencies'),
    // filter_by=Taxes.All returns both active + inactive; default only returns active
    books<{ taxes: Tax[] }>('/settings/taxes', { query: { filter_by: 'Taxes.All' } }).catch(
      () => ({ taxes: [] as Tax[] }),
    ),
  ]);
  return {
    contacts: contactsRes.contacts,
    invoices: invoicesRes.invoices,
    org: orgRes.organization,
    currencies: currenciesRes.currencies,
    taxes: taxesRes.taxes,
  };
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function inDays(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
}

function fmtMoney(sym: string, amount: number) {
  return `${sym}${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export default async function Page() {
  let data: Awaited<ReturnType<typeof load>>;
  try {
    data = await load();
  } catch (e) {
    const err = e as Error;
    return (
      <main>
        <header>
          <h1>Zoho Books Admin</h1>
        </header>
        <div className="error">
          <strong>Failed to load data from Zoho Books.</strong>
          <pre>
            {err.name}: {err.message}
          </pre>
          <p className="hint">
            Check <code>admin/.env.local</code> — the refresh token may be revoked or the scopes
            may not include what the page needs. Restart the dev server after editing env vars.
          </p>
        </div>
      </main>
    );
  }

  const { contacts, invoices, org, currencies, taxes } = data;
  const baseCurrency =
    currencies.find((c) => c.is_base_currency) ??
    currencies[0] ?? { currency_id: '', currency_code: org.currency_code, currency_symbol: '' };

  return (
    <main>
      <header>
        <h1>Zoho Books Admin</h1>
        <div className="org">
          <strong>{org.name}</strong> · {org.country} · {org.currency_code} · org_id{' '}
          <code>{ORG_ID}</code>
        </div>
      </header>

      <section>
        <h2>Organization (&quot;From&quot; info on every invoice)</h2>
        <LogoUploadNotice orgId={ORG_ID} />
        <EditOrganizationForm
          org={{
            name: org.name,
            email: org.email,
            contact_name: org.contact_name,
            industry_type: org.industry_type,
            currency_code: org.currency_code,
            address: org.address,
          }}
        />
      </section>

      <section>
        <h2>
          Tax rates <span className="count">{taxes.length}</span>
        </h2>
        <NewTaxForm />
        {taxes.length === 0 ? (
          <div className="hint">
            No tax rates defined. Add one above (e.g. &ldquo;VAT 19%&rdquo;) to enable
            per-line tax on invoices.
          </div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th className="num">%</th>
                <th>Type</th>
                <th>Status</th>
                <th className="mono">ID</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {taxes.map((t) => {
                const isInactive = t.is_inactive === true;
                return (
                  <tr key={t.tax_id} style={isInactive ? { opacity: 0.6 } : undefined}>
                    <td>
                      <strong>{t.tax_name}</strong>
                    </td>
                    <td className="num">{t.tax_percentage}%</td>
                    <td>{t.tax_type}</td>
                    <td>
                      <span className={`badge badge-${isInactive ? 'draft' : 'paid'}`}>
                        {isInactive ? 'Inactive' : 'Active'}
                      </span>
                    </td>
                    <td className="mono">{t.tax_id}</td>
                    <td className="row-actions">
                      {isInactive ? (
                        <form action={markTaxActive}>
                          <input type="hidden" name="tax_id" value={t.tax_id} />
                          <button type="submit" className="primary">
                            Reactivate
                          </button>
                        </form>
                      ) : (
                        <form action={markTaxInactive}>
                          <input type="hidden" name="tax_id" value={t.tax_id} />
                          <button type="submit" className="secondary">
                            Mark inactive
                          </button>
                        </form>
                      )}
                      <form action={deleteTax}>
                        <input type="hidden" name="tax_id" value={t.tax_id} />
                        <button
                          type="submit"
                          className="danger"
                          title="Hard delete — fails (code 100019) if this tax has ever been used on an invoice. Use 'Mark inactive' for taxes in use."
                        >
                          Delete
                        </button>
                      </form>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>

      <section>
        <h2>
          Contacts <span className="count">{contacts.length}</span>
        </h2>
        <NewContactForm
          currencies={currencies.map((c) => ({
            currency_id: c.currency_id,
            currency_code: c.currency_code,
            currency_symbol: c.currency_symbol,
          }))}
          baseCurrencyId={baseCurrency.currency_id}
        />
        {contacts.length === 0 ? (
          <div className="empty">No contacts yet. Create one above.</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Company</th>
                <th>Email</th>
                <th>Currency</th>
                <th>Type</th>
                <th className="mono">ID</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {contacts.map((c) => (
                <tr key={c.contact_id}>
                  <td>{c.contact_name}</td>
                  <td>{c.company_name || '—'}</td>
                  <td>{c.email || '—'}</td>
                  <td>
                    {c.currency_code ? (
                      <span className="badge badge-draft">
                        {c.currency_symbol || ''}
                        {c.currency_code}
                      </span>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td>{c.contact_type}</td>
                  <td className="mono">{c.contact_id}</td>
                  <td className="row-actions">
                    <form action={deleteContact}>
                      <input type="hidden" name="contact_id" value={c.contact_id} />
                      <button
                        type="submit"
                        className="danger"
                        title={
                          c.has_transaction
                            ? 'Has transactions — delete will fail (code 3062)'
                            : 'Hard delete'
                        }
                      >
                        Delete
                      </button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section>
        <h2>
          Invoices <span className="count">{invoices.length}</span>
        </h2>
        {contacts.length === 0 ? (
          <div className="hint">Create a contact first, then you can invoice them.</div>
        ) : (
          <NewInvoiceForm
            contacts={contacts.map((c) => ({
              contact_id: c.contact_id,
              contact_name: c.contact_name,
              currency_code: c.currency_code,
              currency_symbol: c.currency_symbol,
            }))}
            taxes={taxes
              .filter((t) => t.is_inactive !== true)
              .map((t) => ({
                tax_id: t.tax_id,
                tax_name: t.tax_name,
                tax_percentage: t.tax_percentage,
              }))}
            org={{
              name: org.name,
              country: org.country,
              currency_code: org.currency_code,
              email: org.email,
            }}
            today={today()}
            dueInTwoWeeks={inDays(14)}
          />
        )}
        {invoices.length === 0 ? (
          <div className="empty">No invoices yet.</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>Customer</th>
                <th>Date</th>
                <th>Due</th>
                <th className="num">Total</th>
                <th className="num">Balance</th>
                <th>Status</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {invoices.map((inv) => {
                const status = inv.status.toLowerCase();
                return (
                  <tr key={inv.invoice_id}>
                    <td>
                      <strong>{inv.invoice_number}</strong>
                      {inv.reference_number ? (
                        <div className="hint">ref {inv.reference_number}</div>
                      ) : null}
                    </td>
                    <td>{inv.customer_name}</td>
                    <td>{inv.date}</td>
                    <td>{inv.due_date || '—'}</td>
                    <td className="num">{fmtMoney(inv.currency_symbol, inv.total)}</td>
                    <td className="num">{fmtMoney(inv.currency_symbol, inv.balance)}</td>
                    <td>
                      <span className={`badge badge-${status}`}>{inv.status}</span>
                    </td>
                    <td className="row-actions">
                      <a href={`/invoices/${inv.invoice_id}`} className="btn">
                        View
                      </a>
                      <a
                        href={`/invoices/${inv.invoice_id}/pdf?download=1`}
                        className="btn"
                      >
                        PDF
                      </a>
                      {status === 'draft' && (
                        <>
                          <form action={markInvoiceSent}>
                            <input type="hidden" name="invoice_id" value={inv.invoice_id} />
                            <button type="submit" className="primary">
                              Mark sent
                            </button>
                          </form>
                          <form action={deleteDraftInvoice}>
                            <input type="hidden" name="invoice_id" value={inv.invoice_id} />
                            <button type="submit" className="danger">
                              Delete
                            </button>
                          </form>
                        </>
                      )}
                      {(status === 'sent' ||
                        status === 'viewed' ||
                        status === 'overdue' ||
                        status === 'partially_paid') && (
                        <>
                          <form action={payInvoiceInFull}>
                            <input type="hidden" name="invoice_id" value={inv.invoice_id} />
                            <button type="submit" className="primary">
                              Pay in full
                            </button>
                          </form>
                          <form action={voidInvoice}>
                            <input type="hidden" name="invoice_id" value={inv.invoice_id} />
                            <button type="submit" className="danger">
                              Void
                            </button>
                          </form>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>

      <section>
        <h2>Notes</h2>
        <ul style={{ marginTop: 0, fontSize: 13, color: '#5a6272', lineHeight: 1.7 }}>
          <li>
            Every button here calls the real Zoho Books API — there&apos;s no local cache. Data
            reloads on every page render.
          </li>
          <li>
            &quot;Pay in full&quot; uses <code>payment_mode: &quot;Stripe&quot;</code> and a stub
            reference number. In the real webhook this will be the Stripe{' '}
            <code>payment_intent.id</code>.
          </li>
          <li>
            Draft invoices can be deleted outright. Once sent, they can only be voided (preserves
            audit trail).
          </li>
          <li>
            Contacts with any transaction cannot be hard-deleted — Zoho returns code 3062. Mark
            inactive in the Books UI instead.
          </li>
          <li>
            The server process caches the Zoho access token in memory; each access token is good
            for ~1h. Restart <code>npm run dev</code> to force a refresh.
          </li>
        </ul>
      </section>
    </main>
  );
}
