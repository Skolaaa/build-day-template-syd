// The Stripe secrets, read in one place. They are optional on purpose: a
// deployment without them runs the free plan only, and the settings page
// says so. Read through a narrow type rather than the generated Env, which
// only lists variables the local .env.local happens to have.

import { env } from "cloudflare:workers";

export interface BillingVars {
  priceMonthly: string | null;
  priceYearly: string | null;
  secretKey: string | null;
  webhookSecret: string | null;
}

function optional(name: string): string | null {
  const value = (env as unknown as Record<string, unknown>)[name];
  return typeof value === "string" && value.length > 0 ? value : null;
}

export function billingVars(): BillingVars {
  return {
    priceMonthly: optional("STRIPE_PRICE_MONTHLY"),
    priceYearly: optional("STRIPE_PRICE_YEARLY"),
    secretKey: optional("STRIPE_SECRET_KEY"),
    webhookSecret: optional("STRIPE_WEBHOOK_SECRET"),
  };
}

/** True when checkout can start: a key and at least one price. */
export function billingConnected(): boolean {
  const vars = billingVars();
  return (
    vars.secretKey !== null &&
    (vars.priceMonthly !== null || vars.priceYearly !== null)
  );
}

/** Dev-only plan switching is on when the dev login is. */
export function devPlanSwitch(): boolean {
  return optional("DEV_LOGIN_EMAIL") !== null;
}
