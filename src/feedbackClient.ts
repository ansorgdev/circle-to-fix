export type FeedbackSubmitMode = 'save' | 'send';

export interface FeedbackCapabilities {
  canSend: boolean;
}

/**
 * Derives the `/capabilities` endpoint URL from a configured feedback endpoint
 * (e.g. `http://127.0.0.1:4545/feedback` -> `http://127.0.0.1:4545/capabilities`).
 * Preserves query parameters such as `?token=...`.
 */
export function resolveCapabilitiesEndpoint(feedbackEndpoint: string): string | null {
  const trimmed = typeof feedbackEndpoint === 'string' ? feedbackEndpoint.trim() : '';
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    const pathname = parsed.pathname.replace(/\/+$/, '');
    if (pathname.endsWith('/feedback')) {
      parsed.pathname = pathname.slice(0, -'/feedback'.length) + '/capabilities';
    } else if (pathname.endsWith('/send')) {
      parsed.pathname = pathname.slice(0, -'/send'.length) + '/capabilities';
    } else {
      parsed.pathname = `${pathname}/capabilities`;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Formats a T3 thread id into a concise label for toast confirmations.
 */
export function formatShortThreadId(threadId: string | null | undefined): string {
  if (typeof threadId !== 'string') return '';
  const trimmed = threadId.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 12) return trimmed;
  return trimmed.slice(0, 8);
}

/**
 * Merges a typed note with committed and interim speech-recognition text,
 * inserting a single space between non-empty segments when needed.
 */
export function mergeDictationTranscript(
  baseNote: string,
  finalTranscript: string,
  interimTranscript: string = ''
): string {
  const parts = [baseNote, finalTranscript, interimTranscript]
    .map((s) => (typeof s === 'string' ? s.trim() : ''))
    .filter(Boolean);
  return parts.join(' ');
}

/**
 * Fetches server capabilities (`{ canSend }`) from the local feedback receiver.
 * Never throws; returns `{ canSend: false }` when the server is unreachable or
 * does not support `/capabilities`.
 */
export async function fetchFeedbackCapabilities(
  feedbackEndpoint: string,
  token?: string
): Promise<FeedbackCapabilities> {
  const capUrl = resolveCapabilitiesEndpoint(feedbackEndpoint);
  if (!capUrl || typeof fetch !== 'function') {
    return { canSend: false };
  }
  try {
    const headers: Record<string, string> = {};
    if (token) {
      headers['X-Feedback-Token'] = token;
    }
    const resp = await fetch(capUrl, {
      method: 'GET',
      headers,
    });
    if (!resp.ok) {
      return { canSend: false };
    }
    const data = (await resp.json().catch(() => null)) as {
      canSend?: unknown;
    } | null;
    return { canSend: data?.canSend === true };
  } catch {
    return { canSend: false };
  }
}
