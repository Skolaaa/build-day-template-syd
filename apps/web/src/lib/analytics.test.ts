import { describe, expect, test } from "bun:test";
import {
  ANALYTICS_EVENTS,
  capturePayload,
  captureUrl,
  createTracker,
} from "./analytics";

describe("analytics", () => {
  test("the twelve events the playbook names, and no others", () => {
    expect([...ANALYTICS_EVENTS].sort()).toEqual([
      "cover_edited",
      "export_started",
      "import_finished",
      "import_started",
      "media_uploaded",
      "page_written",
      "plan_cancelled",
      "plan_upgraded",
      "quota_hit",
      "share_image_created",
      "shelf_reshelved",
      "signed_up",
    ]);
  });

  test("a payload is what PostHog's capture endpoint takes", () => {
    const payload = capturePayload(
      "phc_test",
      "user_1",
      "media_uploaded",
      { bytes: 1024, kind: "image" },
      new Date("2026-01-02T03:04:05Z")
    );
    expect(payload).toEqual({
      api_key: "phc_test",
      distinct_id: "user_1",
      event: "media_uploaded",
      properties: { $lib: "life-on-a-shelf", bytes: 1024, kind: "image" },
      timestamp: "2026-01-02T03:04:05.000Z",
    });
    expect(captureUrl("https://eu.i.posthog.com/")).toBe(
      "https://eu.i.posthog.com/i/v0/e/"
    );
  });

  test("without a key nothing is sent; with one, each event goes out once", () => {
    const sent: { body: string; url: string }[] = [];
    const send = (url: string, payload: string) => {
      sent.push({ body: payload, url });
    };
    const silent = createTracker({ distinctId: () => "a", key: null, send });
    silent.track("signed_up");
    expect(silent.enabled).toBe(false);
    expect(sent).toHaveLength(0);

    const live = createTracker({
      distinctId: () => "user_2",
      host: "https://us.i.posthog.com",
      key: "phc_live",
      send,
    });
    live.track("plan_upgraded", { interval: "year" });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.url).toBe("https://us.i.posthog.com/i/v0/e/");
    const body = JSON.parse(sent[0]?.body ?? "{}") as {
      distinct_id: string;
      event: string;
      properties: Record<string, unknown>;
    };
    expect(body.distinct_id).toBe("user_2");
    expect(body.event).toBe("plan_upgraded");
    expect(body.properties.interval).toBe("year");
  });

  test("a sender that throws never reaches the caller", () => {
    const live = createTracker({
      distinctId: () => "u",
      key: "phc",
      send: () => {
        throw new Error("network");
      },
    });
    expect(() => live.track("export_started")).not.toThrow();
  });
});
