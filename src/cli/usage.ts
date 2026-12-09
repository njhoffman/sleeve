// A mistake in how a command was called (an option, an argument, a pairing of them): exits 2, as commander's own
// usage errors do, and nothing retried will change it. Anything else that fails exits 1 (sleeved not running, 3).
export class UsageError extends Error {
  override name = 'UsageError';
}
