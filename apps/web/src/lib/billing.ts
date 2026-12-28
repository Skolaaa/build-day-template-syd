// The parts of Stripe billing that do not touch the network: reading the
// signed webhook, deciding what an event means for the plan, and shaping
// the checkout request. Kept pure so they can be tested without a Stripe
// account; the Hono routes in server.ts call them.

import type { Plan } from "@repo/mongo/shared";

/** How old a signed webhook can be before it is refused, in seconds. */
export const WEBHOOK_TOLERANCE_SECONDS = 300;

const encoder = new TextEncoder();

function hex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function hmacSha256(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { hash: "SHA-256", name: "HMAC" },
    false,
    ["sign"]
  );
  return hex(await crypto.subtle.sign("HMAC", key, encoder.encode(message)));
}

/** The `t=...,v1=...` header Stripe sends, pulled apart. */
export function parseSignatureHeader(header: string): {
  signatures: string[];
  timestamp: number;
} | null {
  let timestamp = Number.NaN;
  const signatures: string[] = [];
  for (const part of header.split(",")) {
    const [key, value] = part.trim().split("=");
    if (key === "t" && value) {
      timestamp = Number(value);
    } else if (key === "v1" && value) {
      signatures.push(value);
    }
  }
  if (!Number.isFinite(timestamp) || signatures.length === 0) {
    return null;
  }
  return { signatures, timestamp };
}

/** Signs a payload the way Stripe does, for tests and for checking. */
export async function signWebhook(
  payload: string,
  secret: string,
  timestamp: number
): Promise<string> {
  return await hmacSha256(secret, `${timestamp}.${payload}`);
}

function sameHex(a: string, b: string): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff += a.charCodeAt(i) === b.charCodeAt(i) ? 0 : 1;
  }
  return diff === 0;
}

/**
 * True when the webhook body was signed with our secret recently enough.
 * A replayed or forged call fails here before anything is read from it.
 */
export async function verifyWebhook(
  payload: string,
  header: string | undefined,
  secret: string,
  nowSeconds: number = Math.floor(Date.now() / 1000)
): Promise<boolean> {
  if (!header) {
    return false;
  }
  const parsed = parseSignatureHeader(header);
  if (!parsed) {
    return false;
  }
  if (Math.abs(nowSeconds - parsed.timestamp) > WEBHOOK_TOLERANCE_SECONDS) {
    return false;
  }
  const expected = await signWebhook(payload, secret, parsed.timestamp);
  return parsed.signatures.some((signature) => sameHex(signature, expected));
}

export interface StripeEvent {
  data?: { object?: Record<string, unknown> };
  id?: string;
  type?: string;
}

export interface PlanDecision {
  customerId: string | null;
  plan: Plan;
  subscriptionId: string | null;
  /** The reader, when the event names them (checkout does; later events do not). */
  userId: string | null;
}

/** Subscription states that keep the reader on Bound. */
const ACTIVE_STATUSES = new Set(["active", "trialing", "past_due"]);

function stringOf(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/**
 * What an event means for the plan, or null when it means nothing. A
 * completed checkout puts the reader on Bound; a subscription that ends
 * or lapses puts them back on the free plan.
 */
export function decidePlan(event: StripeEvent): PlanDecision | null {
  const object = event.data?.object ?? {};
  const customerId = stringOf(object.customer);
  switch (event.type) {
    case "checkout.session.completed": {
      const metadata = object.metadata as Record<string, unknown> | undefined;
      return {
        customerId,
        plan: "bound",
        subscriptionId: stringOf(object.subscription),
        userId:
          stringOf(object.client_reference_id) ?? stringOf(metadata?.userId),
      };
    }
    case "customer.subscription.updated":
    case "customer.subscription.created": {
      const status = stringOf(object.status) ?? "";
      return {
        customerId,
        plan: ACTIVE_STATUSES.has(status) ? "bound" : "free",
        subscriptionId: stringOf(object.id),
        userId: null,
      };
    }
    case "customer.subscription.deleted":
      return {
        customerId,
        plan: "free",
        subscriptionId: null,
        userId: null,
      };
    default:
      return null;
  }
}

export type BillingInterval = "month" | "year";

export function isBillingInterval(value: unknown): value is BillingInterval {
  return value === "month" || value === "year";
}

/** The form body for a Checkout Session, as Stripe's REST API takes it. */
export function checkoutParams(options: {
  cancelUrl: string;
  customerId: string | null;
  price: string;
  successUrl: string;
  userId: string;
}): URLSearchParams {
  const params = new URLSearchParams({
    allow_promotion_codes: "true",
    cancel_url: options.cancelUrl,
    client_reference_id: options.userId,
    "line_items[0][price]": options.price,
    "line_items[0][quantity]": "1",
    "metadata[userId]": options.userId,
    mode: "subscription",
    "subscription_data[metadata][userId]": options.userId,
    success_url: options.successUrl,
  });
  if (options.customerId) {
    params.set("customer", options.customerId);
  }
  return params;
}
