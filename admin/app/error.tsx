'use client';

import { useEffect } from 'react';

// Catches errors thrown during server-side render AND server actions.
// Shows them inline with a Retry button instead of the generic Next.js error screen.

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('Admin UI error:', error);
  }, [error]);

  return (
    <main>
      <header>
        <h1>Zoho Books Admin</h1>
      </header>
      <div className="error">
        <strong>Something went wrong.</strong>
        <pre>
          {error.name}: {error.message}
        </pre>
        {error.digest ? (
          <p className="hint">Error digest: {error.digest}</p>
        ) : null}
        <div style={{ marginTop: 12, display: 'flex', gap: 8 }}>
          <button type="button" onClick={() => reset()} className="primary">
            Retry
          </button>
          <a href="/" className="btn">
            Back to dashboard
          </a>
        </div>
      </div>
    </main>
  );
}
