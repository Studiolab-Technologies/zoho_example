import { booksPdf } from '@/lib/zoho';

// GET /invoices/:id/pdf         → inline (for <iframe> embed or new tab preview)
// GET /invoices/:id/pdf?download=1 → attachment (forces browser download dialog)
//
// Zoho returns the PDF as a chunked stream; we buffer it and re-serve with a
// known Content-Length. Streaming the ReadableStream through worked for curl
// but Chrome's PDF viewer can misbehave when Content-Length is absent, which
// is why "can't see PDF" sometimes shows a blank tab.

export async function GET(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;
  const url = new URL(req.url);
  const download = url.searchParams.get('download') === '1';

  const zRes = await booksPdf(`/invoices/${id}`);

  if (!zRes.ok) {
    const text = await zRes.text();
    return new Response(
      `Zoho PDF fetch failed: ${zRes.status}\n${text}`,
      { status: zRes.status, headers: { 'Content-Type': 'text/plain' } },
    );
  }

  // Buffer the whole PDF so we can set Content-Length — Chrome's inline
  // PDF viewer sometimes renders blank when the length is unknown.
  const bytes = new Uint8Array(await zRes.arrayBuffer());

  return new Response(bytes, {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Length': String(bytes.byteLength),
      'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="invoice-${id}.pdf"`,
      'Cache-Control': 'no-store',
      // Allow the PDF to be embedded in our own origin's iframe (no external sites)
      'X-Frame-Options': 'SAMEORIGIN',
    },
  });
}
