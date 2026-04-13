import 'server-only';

// Server-only Zoho Books API client.
// - Holds the refresh_token (env var, never shipped to the browser)
// - Caches access tokens in-process (invalidated 60s before expiry)
// - Exposes `books()` for JSON APIs and `booksPdf()` for PDF downloads
//
// Every Books call automatically gets:
//   Authorization: Zoho-oauthtoken <access_token>
//   organization_id=<env> as a query param
// These are the two most common footguns — see docs/zoho-books-setup.md § "Request anatomy".

const {
  ZOHO_CLIENT_ID,
  ZOHO_CLIENT_SECRET,
  ZOHO_REFRESH_TOKEN,
  ZOHO_ORG_ID,
  ZOHO_ACCOUNTS_DOMAIN = 'accounts.zoho.eu',
  ZOHO_API_DOMAIN = 'www.zohoapis.eu',
} = process.env;

if (!ZOHO_CLIENT_ID || !ZOHO_CLIENT_SECRET || !ZOHO_REFRESH_TOKEN || !ZOHO_ORG_ID) {
  throw new Error(
    'Missing Zoho env vars. Required: ZOHO_CLIENT_ID, ZOHO_CLIENT_SECRET, ZOHO_REFRESH_TOKEN, ZOHO_ORG_ID',
  );
}

export const ORG_ID = ZOHO_ORG_ID;

type CachedToken = { token: string; expiresAt: number };

// Cache on globalThis so it survives Next.js dev hot-reloads of this module.
// Without this, every file edit resets the cache and we hit Zoho's token endpoint
// rate limit ("too many requests continuously") within a few minutes of development.
const globalForZoho = globalThis as unknown as {
  __zohoTokenCache?: CachedToken | null;
  __zohoTokenInFlight?: Promise<string> | null;
};

async function getAccessToken(): Promise<string> {
  const now = Date.now();
  const cached = globalForZoho.__zohoTokenCache;
  if (cached && cached.expiresAt > now + 60_000) return cached.token;

  // Coalesce concurrent refreshes so we don't mint N tokens at once
  if (globalForZoho.__zohoTokenInFlight) return globalForZoho.__zohoTokenInFlight;

  globalForZoho.__zohoTokenInFlight = (async () => {
    try {
      return await mintAccessToken();
    } finally {
      globalForZoho.__zohoTokenInFlight = null;
    }
  })();

  return globalForZoho.__zohoTokenInFlight;
}

async function mintAccessToken(): Promise<string> {
  const now = Date.now();

  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: ZOHO_REFRESH_TOKEN!,
    client_id: ZOHO_CLIENT_ID!,
    client_secret: ZOHO_CLIENT_SECRET!,
  });

  const res = await fetch(`https://${ZOHO_ACCOUNTS_DOMAIN}/oauth/v2/token`, {
    method: 'POST',
    body,
    cache: 'no-store',
  });

  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Zoho token refresh failed: ${res.status} ${text}`);
  }

  const json = JSON.parse(text) as { access_token: string; expires_in: number };
  globalForZoho.__zohoTokenCache = {
    token: json.access_token,
    expiresAt: now + json.expires_in * 1000,
  };
  return json.access_token;
}

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

type BooksRequestInit = {
  method?: Method;
  query?: Record<string, string | number | undefined>;
  body?: unknown;
};

export class ZohoBooksError extends Error {
  constructor(
    public status: number,
    public code: number | null,
    public zohoMessage: string,
    public path: string,
  ) {
    super(`Zoho Books ${path} failed: ${status} code=${code} ${zohoMessage}`);
    this.name = 'ZohoBooksError';
  }
}

async function doBooksFetch(
  path: string,
  init: BooksRequestInit,
  token: string,
): Promise<Response> {
  const url = new URL(`https://${ZOHO_API_DOMAIN}/books/v3${path}`);
  url.searchParams.set('organization_id', ZOHO_ORG_ID!);
  for (const [k, v] of Object.entries(init.query ?? {})) {
    if (v !== undefined) url.searchParams.set(k, String(v));
  }

  return fetch(url, {
    method: init.method ?? 'GET',
    headers: {
      Authorization: `Zoho-oauthtoken ${token}`,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
    cache: 'no-store',
  });
}

export async function books<T = unknown>(path: string, init: BooksRequestInit = {}): Promise<T> {
  let token = await getAccessToken();
  let res = await doBooksFetch(path, init, token);

  // On 401 (expired/revoked access token), force-refresh the cached token
  // and retry exactly once. Zoho sometimes expires tokens server-side before
  // our local expires_in counter says so (clock drift or session churn).
  if (res.status === 401) {
    globalForZoho.__zohoTokenCache = null;
    token = await getAccessToken();
    res = await doBooksFetch(path, init, token);
  }

  const text = await res.text();
  let json: any = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    // non-JSON response
  }

  const code = typeof json?.code === 'number' ? json.code : null;
  if (!res.ok || (code !== null && code !== 0)) {
    throw new ZohoBooksError(res.status, code, json?.message ?? text, path);
  }
  return json as T;
}

export async function booksPdf(path: string): Promise<Response> {
  const doFetch = async (token: string) => {
    const url = new URL(`https://${ZOHO_API_DOMAIN}/books/v3${path}`);
    url.searchParams.set('organization_id', ZOHO_ORG_ID!);
    url.searchParams.set('accept', 'pdf');
    return fetch(url, {
      headers: {
        Authorization: `Zoho-oauthtoken ${token}`,
        Accept: 'application/pdf',
      },
      cache: 'no-store',
    });
  };

  let token = await getAccessToken();
  let res = await doFetch(token);
  if (res.status === 401) {
    globalForZoho.__zohoTokenCache = null;
    token = await getAccessToken();
    res = await doFetch(token);
  }
  return res;
}
