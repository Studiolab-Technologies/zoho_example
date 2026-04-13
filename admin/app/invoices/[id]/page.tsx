import Link from 'next/link';
import { books } from '@/lib/zoho';
import { EmailInvoiceForm } from '../../forms';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

type LineItem = {
  name: string;
  description?: string;
  quantity: number;
  rate: number;
  item_total: number;
};

type Invoice = {
  invoice_id: string;
  invoice_number: string;
  customer_id: string;
  customer_name: string;
  email?: string;
  date: string;
  due_date: string;
  total: number;
  balance: number;
  payment_made: number;
  sub_total: number;
  status: string;
  currency_code: string;
  currency_symbol: string;
  reference_number?: string;
  notes?: string;
  terms?: string;
  line_items: LineItem[];
  invoice_url?: string;
};

export default async function InvoicePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  let invoice: Invoice;
  try {
    const data = await books<{ invoice: Invoice }>(`/invoices/${id}`);
    invoice = data.invoice;
  } catch (e) {
    const err = e as Error;
    return (
      <main>
        <header>
          <h1>
            <Link href="/">← Dashboard</Link>
          </h1>
        </header>
        <div className="error">
          <strong>Failed to load invoice {id}.</strong>
          <pre>{err.message}</pre>
        </div>
      </main>
    );
  }

  const sym = invoice.currency_symbol;
  const fmt = (n: number) =>
    `${sym}${n.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  const status = invoice.status.toLowerCase();

  return (
    <main>
      <header>
        <h1 style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <Link href="/" style={{ fontSize: 13, fontWeight: 500 }}>
            ← Dashboard
          </Link>
          <span style={{ color: '#d6dae2' }}>/</span>
          <span>Invoice {invoice.invoice_number}</span>
          <span className={`badge badge-${status}`} style={{ marginLeft: 'auto' }}>
            {invoice.status}
          </span>
        </h1>
      </header>

      <section>
        <h2>Summary</h2>
        <div className="summary-grid">
          <div>
            <div className="label">Customer</div>
            <div className="value">{invoice.customer_name}</div>
            {invoice.email ? <div className="hint">{invoice.email}</div> : null}
          </div>
          <div>
            <div className="label">Invoice date</div>
            <div className="value">{invoice.date}</div>
          </div>
          <div>
            <div className="label">Due date</div>
            <div className="value">{invoice.due_date || '—'}</div>
          </div>
          <div>
            <div className="label">Reference</div>
            <div className="value mono">{invoice.reference_number || '—'}</div>
          </div>
          <div>
            <div className="label">Currency</div>
            <div className="value">{invoice.currency_code}</div>
          </div>
          <div>
            <div className="label">Subtotal</div>
            <div className="value">{fmt(invoice.sub_total)}</div>
          </div>
          <div>
            <div className="label">Total</div>
            <div className="value">
              <strong>{fmt(invoice.total)}</strong>
            </div>
          </div>
          <div>
            <div className="label">Payment made</div>
            <div className="value">{fmt(invoice.payment_made)}</div>
          </div>
          <div>
            <div className="label">Balance</div>
            <div className="value">
              <strong>{fmt(invoice.balance)}</strong>
            </div>
          </div>
        </div>

        <div style={{ marginTop: 16, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <a href={`/invoices/${id}/pdf`} target="_blank" rel="noreferrer" className="btn">
            Open PDF in new tab
          </a>
          <a href={`/invoices/${id}/pdf?download=1`} className="btn">
            Download PDF
          </a>
        </div>
      </section>

      <section>
        <h2>Line items</h2>
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>Item</th>
              <th className="num">Qty</th>
              <th className="num">Rate</th>
              <th className="num">Amount</th>
            </tr>
          </thead>
          <tbody>
            {invoice.line_items.map((li, i) => (
              <tr key={i}>
                <td>{i + 1}</td>
                <td>
                  <strong>{li.name}</strong>
                  {li.description ? <div className="hint">{li.description}</div> : null}
                </td>
                <td className="num">{li.quantity}</td>
                <td className="num">{fmt(li.rate)}</td>
                <td className="num">{fmt(li.item_total)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        {invoice.notes ? (
          <div style={{ marginTop: 12 }}>
            <div className="label">Notes</div>
            <div>{invoice.notes}</div>
          </div>
        ) : null}
        {invoice.terms ? (
          <div style={{ marginTop: 8 }}>
            <div className="label">Terms</div>
            <div>{invoice.terms}</div>
          </div>
        ) : null}
      </section>

      <section>
        <h2>Email invoice to customer</h2>
        <EmailInvoiceForm
          invoiceId={id}
          defaultTo={invoice.email || 'muaaz+zoho_test_1@studiolab.ae'}
          defaultSubject={`Invoice ${invoice.invoice_number} from your provider`}
          defaultBody={
            `Hi ${invoice.customer_name},\n\n` +
            `Please find attached invoice ${invoice.invoice_number} for ${fmt(invoice.total)}.\n\n` +
            (invoice.invoice_url
              ? `You can view and pay the invoice here:\n${invoice.invoice_url}\n\n`
              : '') +
            `Thank you.`
          }
        />
        <div className="hint">
          Zoho sends the email with the PDF attached. <strong>Leave the Body blank</strong> to
          use Zoho&apos;s default HTML template (includes a clickable &quot;Pay now&quot; button).
          {invoice.invoice_url ? (
            <>
              {' '}Customer portal link:{' '}
              <a href={invoice.invoice_url} target="_blank" rel="noreferrer">
                {invoice.invoice_url}
              </a>
            </>
          ) : null}
        </div>
      </section>

      <section>
        <h2>PDF preview</h2>
        {/*
          Chrome's inline PDF viewer is unreliable inside <iframe> on localhost.
          <object> + <embed> fallback + a visible download link below gives us
          three layers of reliability.
        */}
        <object
          data={`/invoices/${id}/pdf#view=FitH&toolbar=1`}
          type="application/pdf"
          style={{
            width: '100%',
            height: 1000,
            border: '1px solid #e2e5ea',
            borderRadius: 4,
            background: '#fafbfc',
            display: 'block',
          }}
        >
          <embed
            src={`/invoices/${id}/pdf#view=FitH&toolbar=1`}
            type="application/pdf"
            width="100%"
            height="1000"
          />
          <div style={{ padding: 24, textAlign: 'center' }}>
            <p>
              Your browser can&apos;t display the PDF inline.{' '}
              <a href={`/invoices/${id}/pdf`} target="_blank" rel="noreferrer">
                Open it in a new tab
              </a>{' '}
              or{' '}
              <a href={`/invoices/${id}/pdf?download=1`}>download the file</a>.
            </p>
          </div>
        </object>
        <div className="hint" style={{ marginTop: 8 }}>
          Preview not rendering? Chrome sometimes blocks inline PDFs on localhost. Click{' '}
          <a href={`/invoices/${id}/pdf`} target="_blank" rel="noreferrer">
            Open PDF in new tab
          </a>{' '}
          above — that path always works.
        </div>
      </section>
    </main>
  );
}
