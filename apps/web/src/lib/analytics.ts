// Product analytics, the few events the playbook names, sent to PostHog
// over its capture endpoint. Nothing is sent unless a project key is set,
// and nothing written in a page is ever in an event: counts, kinds, sizes
// and plans only. Works in the browser; the Worker has its own sender in
// server/analytics.ts that shares the payload shape.

export const ANALYTICS_EVENTS = [
  "signed_up",
  "import_started",
  "import_finished",
  "page_written",
  "shelf_reshelved",
  "cover_edited",
  "media_uploaded",
  "quota_hit",
  "share_image_created",
  "export_started",
  "plan_upgraded",
  "plan_cancelled",
] as const;

export type AnalyticsEvent = (typeof ANALYTICS_EVENTS)[number];

export type EventProperties = Record<string, string | number | boolean | null>;

export const DEFAULT_POSTHOG_HOST = "https://us.i.posthog.com";

export interface CapturePayload {
  api_key: string;
  distinct_id: string;
  event: AnalyticsEvent;
  properties: EventProperties & { $lib: string };
  timestamp: string;
}

/** The body PostHog's `/i/v0/e/` endpoint takes for one event. */
export function capturePayload(
  key: string,
  distinctId: string,
  event: AnalyticsEvent,
  properties: EventProperties = {},
  now: Date = new Date()
): CapturePayload {
  return {
    api_key: key,
    distinct_id: distinctId,
    event,
    properties: { ...properties, $lib: "life-on-a-shelf" },
    timestamp: now.toISOString(),
  };
}

const TRAILING_SLASHES = /\/+$/;

export function captureUrl(host: string): string {
  return `${host.replace(TRAILING_SLASHES, "")}/i/v0/e/`;
}

export interface TrackerOptions {
  /** Who the events belong to; the anonymous id until someone signs in. */
  distinctId: () => string;
  host?: string;
  key: string | null;
  send: (url: string, body: string) => void;
}

export interface Tracker {
  enabled: boolean;
  track: (event: AnalyticsEvent, properties?: EventProperties) => void;
}

/** A tracker that does nothing without a key, so local builds stay silent. */
export function createTracker(options: TrackerOptions): Tracker {
  const { key } = options;
  if (!key) {
    return { enabled: false, track: () => undefined };
  }
  const url = captureUrl(options.host ?? DEFAULT_POSTHOG_HOST);
  return {
    enabled: true,
    track: (event, properties) => {
      try {
        options.send(
          url,
          JSON.stringify(
            capturePayload(key, options.distinctId(), event, properties)
          )
        );
      } catch {
        // Analytics never gets in the way of the journal.
      }
    },
  };
}

// ---------------------------------------------------------------- browser

const ANONYMOUS_KEY = "loas-anonymous-id";
let identified: string | null = null;

function anonymousId(): string {
  try {
    const stored = window.localStorage.getItem(ANONYMOUS_KEY);
    if (stored) {
      return stored;
    }
    const fresh = crypto.randomUUID();
    window.localStorage.setItem(ANONYMOUS_KEY, fresh);
    return fresh;
  } catch {
    return "anonymous";
  }
}

function sendFromBrowser(url: string, body: string) {
  const blob = new Blob([body], { type: "application/json" });
  if (
    typeof navigator.sendBeacon === "function" &&
    navigator.sendBeacon(url, blob)
  ) {
    return;
  }
  fetch(url, { body, keepalive: true, method: "POST" }).catch(() => undefined);
}

let browserTracker: Tracker | null = null;

function tracker(): Tracker {
  if (typeof window === "undefined") {
    return { enabled: false, track: () => undefined };
  }
  browserTracker ??= createTracker({
    distinctId: () => identified ?? anonymousId(),
    host: import.meta.env.VITE_POSTHOG_HOST || undefined,
    key: import.meta.env.VITE_POSTHOG_KEY || null,
    send: sendFromBrowser,
  });
  return browserTracker;
}

/** Ties the browser's events to the signed-in reader; null on sign-out. */
export function identify(userId: string | null): void {
  identified = userId;
}

/** Records one of the named events. Silent unless VITE_POSTHOG_KEY is set. */
export function track(
  event: AnalyticsEvent,
  properties?: EventProperties
): void {
  tracker().track(event, properties);
}
