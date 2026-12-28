import { createClerkClient } from "@clerk/backend";
import { clerkMiddleware, getAuth } from "@clerk/hono";
import { withDb } from "@repo/mongo";
import {
  addMedia,
  findMediaBySource,
  findUserByCustomer,
  getPlan,
  getStripeCustomerId,
  mediaBytesUsed,
  removeMediaByKey,
  setMediaPoster,
  setPlan,
} from "@repo/mongo/journal";
import {
  CAPTION_MAX_LENGTH,
  isMediaContentType,
  isOwnedMediaKey,
  isPlan,
  MEDIA_MAX_BYTES,
  type MediaRef,
  mediaKeyFor,
  mediaKindFor,
  PLAN_LIMITS,
  quotaMessage,
} from "@repo/mongo/shared";
import handler from "@tanstack/react-start/server-entry";
import { type Context, Hono } from "hono";
import {
  checkoutParams,
  decidePlan,
  isBillingInterval,
  type StripeEvent,
  verifyWebhook,
} from "#/lib/billing";
import { analyticsConfigured, trackServer } from "#/server/analytics";
import { billingVars } from "#/server/billing-env";

const app = new Hono<{ Bindings: Env }>();

app.use("*", clerkMiddleware());

// What a deploy needs to know in one call: the database answers, which
// optional pieces are wired (never their values), and whether the dev login
// is on, which it must not be anywhere deployed.
app.get("/api/health", async (c) => {
  const auth = getAuth(c);
  let db: "ok" | "error" = "ok";
  try {
    await withDb(c.env.MONGODB_URI, (handle) => handle.command({ ping: 1 }));
  } catch {
    db = "error";
  }
  const vars = billingVars();
  const body = {
    analytics: analyticsConfigured(),
    billing: vars.secretKey !== null && vars.webhookSecret !== null,
    db,
    devLogin: Boolean(c.env.DEV_LOGIN_EMAIL),
    media: typeof c.env.MEDIA !== "undefined",
    status: db === "ok" ? "ok" : "degraded",
    userId: auth?.userId ?? null,
  };
  return c.json(body, db === "ok" ? 200 : 503);
});

// One-click dev login: mints a one-time Clerk sign-in token for the dev user
// and hands it to /dev-login to redeem client-side. Only active when
// DEV_LOGIN_EMAIL is configured, which must never be set in a deployed
// environment - that absence is the safety switch for this route.
app.get("/api/dev-login", async (c) => {
  const email = c.env.DEV_LOGIN_EMAIL;
  if (!email) {
    return c.text("Dev login is not configured.", 404);
  }

  const clerkClient = createClerkClient({ secretKey: c.env.CLERK_SECRET_KEY });
  const { data } = await clerkClient.users.getUserList({
    emailAddress: [email],
  });
  const [user] = data;
  if (!user) {
    return c.text(
      `Dev login user ${email} does not exist yet. Run "bun run create-dev-user" in apps/web.`,
      404
    );
  }

  const { token } = await clerkClient.signInTokens.createSignInToken({
    expiresInSeconds: 60,
    userId: user.id,
  });

  return c.redirect(`/dev-login?token=${encodeURIComponent(token)}`);
});

// Dev-only switch between plans, so the quota and the gated cover editor can
// be tried without a billing account. Guarded the same way as /api/dev-login.
app.get("/api/dev-plan", async (c) => {
  if (!c.env.DEV_LOGIN_EMAIL) {
    return c.text("Dev plan switching is not configured.", 404);
  }
  const userId = getAuth(c)?.userId;
  const plan = c.req.query("plan");
  if (!(userId && isPlan(plan))) {
    return c.text("Sign in and ask for ?plan=free or ?plan=bound.", 400);
  }
  const changed = await withDb(c.env.MONGODB_URI, (db) =>
    setPlan(db, userId, { plan })
  );
  if (changed) {
    await trackServer(
      userId,
      plan === "bound" ? "plan_upgraded" : "plan_cancelled",
      { via: "dev" }
    );
  }
  return c.redirect("/settings");
});

// ------------------------------------------------------------------ media
//
// Bytes live in R2 and never touch MongoDB; the entry keeps a MediaRef. These
// are Hono routes rather than server functions because they stream bodies.
// The `MEDIA` binding is optional (see wrangler.jsonc): without it every
// route here answers 503 and the editor shows a one-line note instead.

type MediaContext = Context<{ Bindings: Env }>;

const MEDIA_PREFIX = "/api/media/";
const KEY_CACHE = "private, max-age=3600";

function authorize(
  c: MediaContext
): { bucket: R2Bucket; userId: string } | Response {
  const userId = getAuth(c)?.userId;
  if (!userId) {
    return c.json({ error: "Sign in first." }, 401);
  }
  const bucket = c.env.MEDIA;
  if (!bucket) {
    return c.json({ error: "Media is not enabled on this deployment." }, 503);
  }
  return { bucket, userId };
}

/** Cookie-authenticated writes must come from our own pages. */
function isSameOrigin(c: MediaContext): boolean {
  const site = c.req.header("sec-fetch-site");
  return site === undefined || site === "same-origin" || site === "none";
}

function keyOf(c: MediaContext): string {
  return decodeURIComponent(c.req.path.slice(MEDIA_PREFIX.length));
}

app.post("/api/media", async (c) => {
  const auth = authorize(c);
  if (auth instanceof Response) {
    return auth;
  }
  if (!isSameOrigin(c)) {
    return c.json({ error: "Uploads must come from the journal itself." }, 403);
  }
  const contentType = c.req.header("content-type")?.split(";")[0]?.trim();
  if (!isMediaContentType(contentType)) {
    return c.json(
      { error: "Only mp4, webm, mov, jpg, png and webp files are kept." },
      415
    );
  }
  const bytes = Number(c.req.header("content-length"));
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return c.json({ error: "The upload has no size." }, 411);
  }
  if (bytes > MEDIA_MAX_BYTES) {
    return c.json(
      { error: `Files are limited to ${MEDIA_MAX_BYTES / 1024 / 1024} MB.` },
      413
    );
  }
  const entryId = c.req.query("entryId") ?? "";
  const posterFor = c.req.query("posterFor");
  const source = c.req.query("source");
  const caption = c.req.query("caption")?.trim();
  const { body } = c.req.raw;
  if (!(entryId && body)) {
    return c.json({ error: "Missing the page or the file." }, 400);
  }
  if (posterFor && mediaKindFor(contentType) !== "image") {
    return c.json({ error: "A poster must be an image." }, 415);
  }
  if (caption && caption.length > CAPTION_MAX_LENGTH) {
    return c.json(
      { error: `A caption can be at most ${CAPTION_MAX_LENGTH} characters.` },
      400
    );
  }
  const refused = await withDb(c.env.MONGODB_URI, async (db) => {
    if (source) {
      // An import that was interrupted and run again: the clip is already here.
      const already = await findMediaBySource(db, auth.userId, entryId, source);
      if (already) {
        return c.json(already);
      }
    }
    if (posterFor) {
      return null;
    }
    // The plan's room for media is checked here, before any bytes are kept.
    const [plan, used] = await Promise.all([
      getPlan(db, auth.userId),
      mediaBytesUsed(db, auth.userId),
    ]);
    if (used + bytes > PLAN_LIMITS[plan].mediaBytes) {
      return c.json({ code: "quota", error: quotaMessage(plan) }, 413);
    }
    return null;
  });
  if (refused) {
    return refused;
  }

  const key = mediaKeyFor(auth.userId, entryId, contentType);
  await auth.bucket.put(key, body, { httpMetadata: { contentType } });

  try {
    const entry = await withDb(c.env.MONGODB_URI, async (db) => {
      if (posterFor) {
        return await setMediaPoster(db, auth.userId, entryId, posterFor, key);
      }
      const ref: MediaRef = {
        bytes,
        contentType,
        createdAt: new Date().toISOString(),
        id: crypto.randomUUID(),
        key,
        kind: mediaKindFor(contentType),
      };
      if (caption) {
        ref.caption = caption;
      }
      if (source) {
        ref.source = source;
      }
      return await addMedia(db, auth.userId, entryId, ref);
    });
    if (!entry) {
      await auth.bucket.delete(key);
      return c.json(
        { error: "That page or clip is not yours to add to." },
        404
      );
    }
    const media = entry.media.find((m) =>
      posterFor ? m.id === posterFor : m.key === key
    );
    return c.json({ entry, media });
  } catch (error) {
    // Never leave bytes behind that no page points at.
    await auth.bucket.delete(key);
    const message =
      error instanceof Error
        ? error.message
        : "The clip could not be attached.";
    return c.json({ error: message }, 400);
  }
});

app.get(`${MEDIA_PREFIX}*`, async (c) => {
  const auth = authorize(c);
  if (auth instanceof Response) {
    return auth;
  }
  const key = keyOf(c);
  // Ownership is decided by the key alone: no lookup, no way to read another
  // reader's clip by guessing.
  if (!isOwnedMediaKey(key, auth.userId)) {
    return c.json({ error: "Not yours." }, 403);
  }
  const object = await auth.bucket.get(key, {
    onlyIf: c.req.raw.headers,
    range: c.req.raw.headers,
  });
  if (!object) {
    return c.json({ error: "No such clip." }, 404);
  }
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("etag", object.httpEtag);
  headers.set("accept-ranges", "bytes");
  headers.set("cache-control", KEY_CACHE);
  if (!("body" in object)) {
    // A conditional request that matched: nothing to send.
    return new Response(null, { headers, status: 304 });
  }
  if (object.range && "offset" in object.range) {
    const offset = object.range.offset ?? 0;
    const length = object.range.length ?? object.size - offset;
    headers.set(
      "content-range",
      `bytes ${offset}-${offset + length - 1}/${object.size}`
    );
    headers.set("content-length", String(length));
    return new Response(object.body, { headers, status: 206 });
  }
  headers.set("content-length", String(object.size));
  return new Response(object.body, { headers, status: 200 });
});

app.delete(`${MEDIA_PREFIX}*`, async (c) => {
  const auth = authorize(c);
  if (auth instanceof Response) {
    return auth;
  }
  if (!isSameOrigin(c)) {
    return c.json(
      { error: "Removals must come from the journal itself." },
      403
    );
  }
  const key = keyOf(c);
  if (!isOwnedMediaKey(key, auth.userId)) {
    return c.json({ error: "Not yours." }, 403);
  }
  const result = await withDb(c.env.MONGODB_URI, (db) =>
    removeMediaByKey(db, auth.userId, key)
  );
  if (!result) {
    return c.json({ error: "No such clip." }, 404);
  }
  await auth.bucket.delete(key);
  if (result.removed.posterKey) {
    await auth.bucket.delete(result.removed.posterKey);
  }
  return c.json(result.entry);
});

// ---------------------------------------------------------------- billing
//
// Stripe Checkout for the upgrade, the Customer Portal for everything after
// (cancel, card, invoices), and a webhook that keeps the plan in step. None
// of it is live until the STRIPE_* secrets are set; until then checkout
// answers 503 and the settings page says billing is not connected.

const STRIPE_API = "https://api.stripe.com/v1";

async function stripe(
  secretKey: string,
  path: string,
  params: URLSearchParams
): Promise<Record<string, unknown>> {
  const response = await fetch(`${STRIPE_API}${path}`, {
    body: params,
    headers: {
      authorization: `Bearer ${secretKey}`,
      "content-type": "application/x-www-form-urlencoded",
    },
    method: "POST",
  });
  const body = (await response.json()) as Record<string, unknown>;
  if (!response.ok) {
    const error = body.error as { message?: string } | undefined;
    throw new Error(error?.message ?? `Stripe answered ${response.status}.`);
  }
  return body;
}

app.post("/api/billing/checkout", async (c) => {
  const userId = getAuth(c)?.userId;
  if (!userId) {
    return c.json({ error: "Sign in first." }, 401);
  }
  if (!isSameOrigin(c)) {
    return c.json({ error: "Checkout must start from the journal." }, 403);
  }
  const vars = billingVars();
  const interval = c.req.query("interval");
  if (!isBillingInterval(interval)) {
    return c.json({ error: "Choose monthly or yearly." }, 400);
  }
  const price = interval === "month" ? vars.priceMonthly : vars.priceYearly;
  if (!(vars.secretKey && price)) {
    return c.json(
      { error: "Billing is not connected on this deployment yet." },
      503
    );
  }
  const { origin } = new URL(c.req.url);
  const customerId = await withDb(c.env.MONGODB_URI, (db) =>
    getStripeCustomerId(db, userId)
  );
  try {
    const session = await stripe(
      vars.secretKey,
      "/checkout/sessions",
      checkoutParams({
        cancelUrl: `${origin}/settings`,
        customerId,
        price,
        successUrl: `${origin}/settings?upgraded=1`,
        userId,
      })
    );
    return c.json({ url: session.url });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Checkout could not start.";
    return c.json({ error: message }, 502);
  }
});

app.post("/api/billing/portal", async (c) => {
  const userId = getAuth(c)?.userId;
  if (!userId) {
    return c.json({ error: "Sign in first." }, 401);
  }
  if (!isSameOrigin(c)) {
    return c.json({ error: "The portal must open from the journal." }, 403);
  }
  const vars = billingVars();
  if (!vars.secretKey) {
    return c.json(
      { error: "Billing is not connected on this deployment yet." },
      503
    );
  }
  const customerId = await withDb(c.env.MONGODB_URI, (db) =>
    getStripeCustomerId(db, userId)
  );
  if (!customerId) {
    return c.json({ error: "There is no billing to manage yet." }, 404);
  }
  const { origin } = new URL(c.req.url);
  try {
    const session = await stripe(
      vars.secretKey,
      "/billing_portal/sessions",
      new URLSearchParams({
        customer: customerId,
        return_url: `${origin}/settings`,
      })
    );
    return c.json({ url: session.url });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "The portal could not open.";
    return c.json({ error: message }, 502);
  }
});

app.post("/api/billing/webhook", async (c) => {
  const vars = billingVars();
  if (!vars.webhookSecret) {
    return c.text("Billing is not connected.", 503);
  }
  const payload = await c.req.text();
  const signed = await verifyWebhook(
    payload,
    c.req.header("stripe-signature"),
    vars.webhookSecret
  );
  if (!signed) {
    return c.text("Bad signature.", 400);
  }
  let event: StripeEvent;
  try {
    event = JSON.parse(payload) as StripeEvent;
  } catch {
    return c.text("Not JSON.", 400);
  }
  const decision = decidePlan(event);
  if (!decision) {
    return c.json({ received: true });
  }
  const outcome = await withDb(c.env.MONGODB_URI, async (db) => {
    const userId =
      decision.userId ??
      (decision.customerId
        ? await findUserByCustomer(db, decision.customerId)
        : null);
    if (!userId) {
      return null;
    }
    const changed = await setPlan(db, userId, {
      plan: decision.plan,
      stripeCustomerId: decision.customerId ?? undefined,
      stripeSubscriptionId: decision.subscriptionId,
    });
    return { changed, userId };
  });
  if (outcome?.changed) {
    c.executionCtx.waitUntil(
      trackServer(
        outcome.userId,
        decision.plan === "bound" ? "plan_upgraded" : "plan_cancelled",
        { via: "stripe", what: event.type ?? "" }
      )
    );
  }
  // Unknown customers are acknowledged, not retried: Stripe would only send them again.
  return c.json({ changed: outcome?.changed ?? false, received: true });
});

// Everything else is handled by TanStack Start (SSR pages, server functions, assets).
app.all("*", (c) => handler.fetch(c.req.raw));

export default app;
