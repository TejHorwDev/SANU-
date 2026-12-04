/**
 * Validate that an external URL uses http:// or https:// and can be parsed cleanly.
 */
export function isValidHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Normalize an arbitrary name into a clean lowercase slug (a-z, 0-9, hyphens).
 */
export function toSlug(raw: string): string {
  return raw
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Truncate text safely for Discord component limits.
 */
export function truncateText(text: string, maxLength: number): string {
  if (text.length <= maxLength) {
    return text;
  }
  if (maxLength <= 3) {
    return text.slice(0, maxLength);
  }
  return `${text.slice(0, maxLength - 3)}...`;
}

export type OptionalUrlResult =
  | { readonly ok: true; readonly value: string | null }
  | { readonly ok: false; readonly error: string };

/**
 * Resolve an optional Discord URL input where "clear" removes the value.
 */
export function resolveOptionalUrl(
  raw: string | null,
  previousValue?: string | null,
): OptionalUrlResult {
  if (raw === null) {
    return { ok: true, value: previousValue ?? null };
  }
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed.toLowerCase() === 'clear') {
    return { ok: true, value: null };
  }
  if (!isValidHttpUrl(trimmed)) {
    return {
      ok: false,
      error: 'Provide a valid `https://` or `http://` URL (or type `clear` to remove it).',
    };
  }
  return { ok: true, value: trimmed };
}
