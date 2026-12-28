import {
  type Account,
  formatPlanBytes,
  PLAN_LIMITS,
  plural,
} from "@repo/mongo/shared";
import { BookMarked, Check, Sparkles } from "lucide-react";
import { useState } from "react";
import { Badge } from "#/components/ui/badge";
import { Button } from "#/components/ui/button";
import { Progress } from "#/components/ui/progress";
import { formatBytes } from "#/hooks/use-file-upload";

const PERCENT = 100;
/** The meter turns the accent colour from here. */
const NEARLY_FULL = 0.85;

const BOUND_PRICE = { month: "$5 a month", year: "$39 a year" } as const;

const BOUND_INCLUDES = [
  "25 GB of photos and video, a hundred times the free shelf",
  "Name and recolour any volume, with its subtitle and cloth",
  "Everything the free shelf has: unlimited pages, import, export, the Atlas",
] as const;

interface PlanSectionProps {
  account: Account;
  billing: { connected: boolean; devSwitch: boolean };
}

async function openBilling(path: string): Promise<string> {
  const response = await fetch(path, { method: "POST" });
  const body = (await response.json().catch(() => ({}))) as {
    error?: string;
    url?: string;
  };
  if (!(response.ok && body.url)) {
    throw new Error(body.error ?? `Billing answered ${response.status}.`);
  }
  return body.url;
}

/** What the reader is on, how full the shelf's media allowance is, and the way to Bound. */
export function PlanSection({ account, billing }: PlanSectionProps) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const bound = account.plan === "bound";
  const fraction = Math.min(
    1,
    account.mediaBytesUsed / account.mediaBytesLimit
  );

  const go = async (key: string, path: string) => {
    setBusy(key);
    setError(null);
    try {
      window.location.href = await openBilling(path);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Billing is not available."
      );
      setBusy(null);
    }
  };

  return (
    <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="rounded-xl border border-rule bg-paper-raised/60 p-5">
        <div className="flex items-center justify-between gap-3">
          <h3 className="m-0 flex items-center gap-2 font-serif text-[19px] text-ink">
            <BookMarked aria-hidden="true" className="size-4 text-ink-soft" />
            {PLAN_LIMITS[account.plan].name}
          </h3>
          <Badge variant={bound ? "default" : "outline"}>
            {bound ? "Current plan" : "Free"}
          </Badge>
        </div>
        <p className="m-0 mt-1 text-[13px] text-ink-soft leading-relaxed">
          {bound
            ? "Thank you for binding your shelf. Cancel any time from the billing portal; the pages stay yours either way."
            : "Unlimited pages, the whole Atlas, import and export, and the default bindings for every volume."}
        </p>
        <div className="mt-5">
          <div className="flex items-baseline justify-between gap-3 text-[12.5px] text-ink-faint">
            <span className="kicker">Photos and video</span>
            <span className="tabular-nums">
              {formatBytes(account.mediaBytesUsed)} of{" "}
              {formatPlanBytes(account.mediaBytesLimit)}
            </span>
          </div>
          <Progress
            aria-label="Media used"
            className={
              fraction >= NEARLY_FULL ? "mt-2 [&>div]:bg-accent" : "mt-2"
            }
            value={fraction * PERCENT}
          />
          {fraction >= NEARLY_FULL && !bound ? (
            <p className="m-0 mt-2 text-[12.5px] text-accent">
              The free shelf is nearly full. Bound holds{" "}
              {formatPlanBytes(PLAN_LIMITS.bound.mediaBytes)}.
            </p>
          ) : null}
        </div>
        {bound ? (
          <Button
            className="mt-5"
            disabled={busy !== null || !billing.connected}
            onClick={() => go("portal", "/api/billing/portal")}
            size="sm"
            type="button"
            variant="outline"
          >
            {busy === "portal" ? "Opening…" : "Manage billing"}
          </Button>
        ) : null}
        {billing.devSwitch ? (
          <p className="m-0 mt-4 text-[12px] text-ink-faint">
            Local only:{" "}
            <a className="underline" href="/api/dev-plan?plan=bound">
              switch to Bound
            </a>{" "}
            ·{" "}
            <a className="underline" href="/api/dev-plan?plan=free">
              back to free
            </a>
          </p>
        ) : null}
      </div>

      <div className="rounded-xl border border-accent/40 bg-paper-raised p-5">
        <div className="flex items-center justify-between gap-3">
          <h3 className="m-0 flex items-center gap-2 font-serif text-[19px] text-ink">
            <Sparkles aria-hidden="true" className="size-4 text-accent" />
            Bound
          </h3>
          <span className="text-[13px] text-ink-soft">
            {BOUND_PRICE.month}, or {BOUND_PRICE.year}
          </span>
        </div>
        <ul className="m-0 mt-3 flex list-none flex-col gap-1.5 p-0 text-[13.5px] text-ink-soft">
          {BOUND_INCLUDES.map((line) => (
            <li className="flex items-start gap-2" key={line}>
              <Check
                aria-hidden="true"
                className="mt-0.5 size-3.5 shrink-0 text-accent"
              />
              {line}
            </li>
          ))}
        </ul>
        {bound ? (
          <p className="m-0 mt-4 text-[13px] text-ink-faint">
            You have all of this.{" "}
            {plural(
              Math.round(account.mediaBytesLimit / (1024 * 1024 * 1024)),
              "gigabyte"
            )}{" "}
            of room, and every volume yours to name.
          </p>
        ) : (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button
              disabled={busy !== null || !billing.connected}
              onClick={() =>
                go("month", "/api/billing/checkout?interval=month")
              }
              size="sm"
              type="button"
            >
              {busy === "month" ? "Opening checkout…" : "Bind by the month"}
            </Button>
            <Button
              disabled={busy !== null || !billing.connected}
              onClick={() => go("year", "/api/billing/checkout?interval=year")}
              size="sm"
              type="button"
              variant="outline"
            >
              {busy === "year" ? "Opening checkout…" : "Bind by the year"}
            </Button>
          </div>
        )}
        {billing.connected ? null : (
          <p className="m-0 mt-3 text-[12.5px] text-ink-faint">
            Billing is not connected on this deployment yet, so Bound cannot be
            bought here.
          </p>
        )}
        {error ? (
          <p className="m-0 mt-3 text-[13px] text-accent" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}
