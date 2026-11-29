// What a provider said about a request, for the take that comes of it.
//
// A take records `provider: { requestId, seed, modelVersion, endpoint }`, and
// "unknown" is an honest value for any of them. Until now it was the only
// value: the adapters knew a request id (Fal's `request_id`, an Atlas
// prediction id, a Kling task id) and sometimes a seed, and the hosts threw
// them away, returning only the path of the file.
//
// The adapters still return the path of the file — that is their contract and
// a great many call sites rely on it. What they learn on the way goes out
// through the host's `ctx`: an adapter calls `reportProvider(ctx, facts)`
// whenever it learns something, and a host that wants to know wraps its ctx
// with `withProviderReport` and reads the result afterwards. A host that does
// not care passes a plain ctx and nothing changes.

const FIELDS = ['requestId', 'seed', 'modelVersion', 'endpoint'];

/** Say what is now known about the request in flight. Unknown facts are simply left out. */
export function reportProvider(ctx, facts = {}) {
  if (typeof ctx?.report !== 'function') return;
  const known = {};
  for (const field of FIELDS) {
    const value = facts[field];
    if (value !== undefined && value !== null && value !== '') known[field] = value;
  }
  if (Object.keys(known).length > 0) ctx.report(known);
}

/**
 * A ctx that collects what the adapter reports.
 *
 * Returns `{ ctx, provider }`. `provider` starts with every field null and is
 * filled in as the request runs; read it after the generation settles. A
 * later report of a field replaces an earlier one, so a retry that went to a
 * second endpoint is recorded as the request that actually produced the file.
 *
 * A host that wants each fact the moment it is known (the server writes a
 * request id to its job ledger at once, so it survives the server) passes a
 * `report` of its own on the ctx; it is called with every report as well.
 */
export function withProviderReport(ctx) {
  const provider = Object.fromEntries(FIELDS.map(field => [field, null]));
  const upstream = typeof ctx?.report === 'function' ? ctx.report : null;
  return {
    provider,
    ctx: {
      ...ctx,
      report: (facts) => {
        Object.assign(provider, facts);
        if (upstream) upstream(facts);
      }
    }
  };
}
