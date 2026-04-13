'use server';

import { revalidatePath } from 'next/cache';
import { books, ORG_ID } from '@/lib/zoho';

// All server actions take FormData so they can be bound directly to <form action={...}>
// in server components. Each revalidates '/' so the page refetches.

function str(fd: FormData, key: string): string {
  const v = fd.get(key);
  if (typeof v !== 'string' || !v.trim()) throw new Error(`Missing required field: ${key}`);
  return v.trim();
}

function optStr(fd: FormData, key: string): string | undefined {
  const v = fd.get(key);
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
}

function num(fd: FormData, key: string): number {
  const v = fd.get(key);
  const n = typeof v === 'string' ? parseFloat(v) : NaN;
  if (!Number.isFinite(n)) throw new Error(`Invalid number for ${key}: ${v}`);
  return n;
}

// ─── Organization ────────────────────────────────────────────────────────────

export async function updateOrganization(formData: FormData) {
  const body: Record<string, unknown> = {
    name: str(formData, 'name'),
  };

  const contact_name = optStr(formData, 'contact_name');
  const industry_type = optStr(formData, 'industry_type');
  if (contact_name !== undefined) body.contact_name = contact_name;
  if (industry_type !== undefined) body.industry_type = industry_type;

  // Address is nested. We always send a full address object if any field is filled,
  // because Zoho replaces it wholesale (missing fields become empty strings).
  const street_address1 = optStr(formData, 'street_address1') ?? '';
  const city = optStr(formData, 'city') ?? '';
  const state = optStr(formData, 'state') ?? '';
  const country = optStr(formData, 'country') ?? '';
  const zip = optStr(formData, 'zip') ?? '';

  if (street_address1 || city || state || country || zip) {
    body.address = { street_address1, city, state, country, zip };
  }

  await books(`/organizations/${ORG_ID}`, { method: 'PUT', body });
  revalidatePath('/');
}

// NOTE: Logo upload is NOT exposed through Zoho Books' public API. Attempts
// to POST /organizations/{id}/logo, /settings/logo, /settings/invoices/logo
// all return `{code: 5, message: "Invalid URL Passed"}`. Logo is a UI-only
// operation — users must upload via books.zoho.eu directly. The UI shows
// a <LogoUploadNotice> component pointing them there.

// ─── Taxes ───────────────────────────────────────────────────────────────────

export async function createTax(formData: FormData) {
  const tax_name = str(formData, 'tax_name');
  const tax_percentage = num(formData, 'tax_percentage');
  await books('/settings/taxes', {
    method: 'POST',
    body: {
      tax_name,
      tax_percentage,
      tax_type: 'tax',
    },
  });
  revalidatePath('/');
}

export async function deleteTax(formData: FormData) {
  const id = str(formData, 'tax_id');
  await books(`/settings/taxes/${id}`, { method: 'DELETE' });
  revalidatePath('/');
}

export async function markTaxInactive(formData: FormData) {
  const id = str(formData, 'tax_id');
  await books(`/settings/taxes/${id}/inactive`, { method: 'POST' });
  revalidatePath('/');
}

export async function markTaxActive(formData: FormData) {
  const id = str(formData, 'tax_id');
  await books(`/settings/taxes/${id}/active`, { method: 'POST' });
  revalidatePath('/');
}

// ─── Email invoice ───────────────────────────────────────────────────────────

export async function emailInvoice(formData: FormData) {
  const invoice_id = str(formData, 'invoice_id');
  const to = str(formData, 'to_mail_ids');
  const subject = optStr(formData, 'subject');
  const body = optStr(formData, 'body');

  const to_mail_ids = to
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  if (to_mail_ids.length === 0) {
    throw new Error('At least one recipient email required');
  }

  // Build payload — only include fields with values so Zoho falls back to
  // its default HTML template (with Pay-now button) when body is empty.
  // Important: do NOT pass `send_from_org_email_id` — the EU endpoint rejects it
  // with {code: 2, message: "Invalid value passed for to_mail_ids"} even though
  // the docs suggest it's valid. Found during form testing.
  const payload: Record<string, unknown> = { to_mail_ids };
  if (subject) payload.subject = subject;
  if (body) payload.body = body;

  await books(`/invoices/${invoice_id}/email`, {
    method: 'POST',
    body: payload,
  });
  revalidatePath(`/invoices/${invoice_id}`);
}

// ─── Contacts ────────────────────────────────────────────────────────────────

export async function createContact(formData: FormData) {
  const email = optStr(formData, 'email');
  const currency_id = optStr(formData, 'currency_id');

  await books('/contacts', {
    method: 'POST',
    body: {
      contact_name: str(formData, 'contact_name'),
      company_name: optStr(formData, 'company_name'),
      contact_type: 'customer',
      currency_id,
      contact_persons: email
        ? [{ email, is_primary_contact: true }]
        : undefined,
    },
  });
  revalidatePath('/');
}

export async function deleteContact(formData: FormData) {
  const id = str(formData, 'contact_id');
  await books(`/contacts/${id}`, { method: 'DELETE' });
  revalidatePath('/');
}

// ─── Invoices ────────────────────────────────────────────────────────────────

export async function createInvoice(formData: FormData) {
  const customer_id = str(formData, 'customer_id');
  const name = str(formData, 'line_item_name');
  const description = optStr(formData, 'line_item_description');
  const rate = num(formData, 'rate');
  const quantity = num(formData, 'quantity');
  const line_tax_id = optStr(formData, 'line_tax_id');

  const date = optStr(formData, 'date');
  const due_date = optStr(formData, 'due_date');
  // NOTE: currency_id is intentionally NOT read here. Zoho Books ignores
  // currency_id on POST /invoices and uses the customer's currency instead.
  // Currency must be set at contact-creation time. See NewContactForm.
  const reference_number = optStr(formData, 'reference_number');
  const notes = optStr(formData, 'notes');
  const terms = optStr(formData, 'terms');

  const discountRaw = formData.get('discount');
  const discount =
    typeof discountRaw === 'string' && discountRaw.trim() !== ''
      ? parseFloat(discountRaw)
      : 0;
  const is_discount_before_tax = formData.get('is_discount_before_tax') === 'on';

  const shippingRaw = formData.get('shipping_charge');
  const shipping_charge =
    typeof shippingRaw === 'string' && shippingRaw.trim() !== ''
      ? parseFloat(shippingRaw)
      : 0;

  const adjustmentRaw = formData.get('adjustment');
  const adjustment =
    typeof adjustmentRaw === 'string' && adjustmentRaw.trim() !== ''
      ? parseFloat(adjustmentRaw)
      : 0;
  const adjustment_description = optStr(formData, 'adjustment_description');

  type LineItem = {
    name: string;
    description?: string;
    rate: number;
    quantity: number;
    tax_id?: string;
  };
  const line_item: LineItem = { name, rate, quantity };
  if (description) line_item.description = description;
  if (line_tax_id) line_item.tax_id = line_tax_id;

  const body: Record<string, unknown> = {
    customer_id,
    date,
    due_date,
    line_items: [line_item],
    reference_number,
    notes,
    terms,
  };

  if (discount > 0) {
    // Percentage discount at invoice level (simpler than per-line)
    body.discount = `${discount}%`;
    body.discount_type = 'entity_level';
    body.is_discount_before_tax = is_discount_before_tax;
  }
  if (shipping_charge > 0) body.shipping_charge = shipping_charge;
  if (adjustment !== 0) {
    body.adjustment = adjustment;
    if (adjustment_description) body.adjustment_description = adjustment_description;
  }

  await books('/invoices', { method: 'POST', body });
  revalidatePath('/');
}

export async function markInvoiceSent(formData: FormData) {
  const id = str(formData, 'invoice_id');
  await books(`/invoices/${id}/status/sent`, { method: 'POST' });
  revalidatePath('/');
}

export async function voidInvoice(formData: FormData) {
  const id = str(formData, 'invoice_id');
  await books(`/invoices/${id}/status/void`, { method: 'POST' });
  revalidatePath('/');
}

export async function deleteDraftInvoice(formData: FormData) {
  const id = str(formData, 'invoice_id');
  await books(`/invoices/${id}`, { method: 'DELETE' });
  revalidatePath('/');
}

// Pay the full outstanding balance of an invoice via a stub "Stripe" payment entry.
// In production this would be called from the Stripe webhook with the real PI id.
export async function payInvoiceInFull(formData: FormData) {
  const invoice_id = str(formData, 'invoice_id');

  // Refetch the invoice to get current balance + customer_id (source of truth)
  const { invoice } = await books<{
    invoice: { balance: number; customer_id: string; invoice_number: string };
  }>(`/invoices/${invoice_id}`);

  if (invoice.balance <= 0) {
    throw new Error(`Invoice ${invoice.invoice_number} already has zero balance`);
  }

  await books('/customerpayments', {
    method: 'POST',
    body: {
      customer_id: invoice.customer_id,
      payment_mode: 'Stripe',
      amount: invoice.balance,
      date: new Date().toISOString().slice(0, 10),
      reference_number: `admin_ui_${Date.now()}`,
      description: 'Paid from Zoho Books Admin UI',
      invoices: [{ invoice_id, amount_applied: invoice.balance }],
    },
  });
  revalidatePath('/');
}
