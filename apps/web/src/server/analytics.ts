// The Worker's side of analytics: the events only the server sees (a plan
// changing under a webhook, a reader's first visit). Same payload as the
// browser, sent with fetch; silent unless POSTHOG_KEY is set.

import { env } from "cloudflare:workers";
import {
  type AnalyticsEvent,
  capturePayload,
  captureUrl,
  DEFAULT_POSTHOG_HOST,
  type EventProperties,
} from "#/lib/analytics";

const SEND_TIMEOUT_MS = 2000;

function optional(name: string): string | null {
  const value = (env as unknown as Record<string, unknown>)[name];
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** True when the Worker has a key to send its events with. */
export function analyticsConfigured(): boolean {
  return optional("POSTHOG_KEY") !== null;
}

/** Sends one event for a reader. Never throws; a lost event is not worth a 500. */
export async function trackServer(
  userId: string,
  event: AnalyticsEvent,
  properties: EventProperties = {}
): Promise<void> {
  const key = optional("POSTHOG_KEY");
  if (!key) {
    return;
  }
  const url = captureUrl(optional("POSTHOG_HOST") ?? DEFAULT_POSTHOG_HOST);
  try {
    await fetch(url, {
      body: JSON.stringify(capturePayload(key, userId, event, properties)),
      headers: { "content-type": "application/json" },
      method: "POST",
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
  } catch {
    // Analytics never gets in the way of the journal.
  }
}
