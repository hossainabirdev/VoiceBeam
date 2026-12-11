export async function apiFetch(
  input: string,
  init: RequestInit = {}
): Promise<Response> {
  const headers = new Headers(init.headers || {});
  headers.set('X-Requested-With', 'VoiceBeam');
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  return fetch(input, {
    ...init,
    headers,
    credentials: 'same-origin',
  });
}

/** Weak-network resilient fetch: retries network failures and 5xx with
 *  backoff. Safe for idempotent-by-id requests (voice send dedupes by
 *  message id on the server). */
export async function apiFetchRetry(
  input: string,
  init: RequestInit = {},
  attempts = 3
): Promise<Response> {
  let lastError: unknown = null;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await apiFetch(input, init);
      if (res.status < 500 || i === attempts - 1) return res;
    } catch (err) {
      lastError = err;
      if (i === attempts - 1) throw err;
    }
    await new Promise((r) => setTimeout(r, i === 0 ? 800 : 2000));
  }
  throw lastError instanceof Error ? lastError : new Error('Request failed');
}
