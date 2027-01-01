// A candidate by its provider and id, and as text. Apart from prefs.ts so that a command can name one without loading
// the database.

export interface CandidateRef {
  provider: string;
  id: string;
}

// "provider:id", the form `sleeve pick` takes and `sleeve lyrics --all` prints
export function formatRef(ref: { provider: string; id?: string }): string {
  return `${ref.provider}:${ref.id ?? ''}`;
}

// Splits at the first colon, since ids may hold colons of their own
export function parseRef(text: string): CandidateRef | null {
  const colon = text.indexOf(':');
  if (colon <= 0 || colon === text.length - 1) return null;
  return { provider: text.slice(0, colon).toLowerCase(), id: text.slice(colon + 1) };
}
