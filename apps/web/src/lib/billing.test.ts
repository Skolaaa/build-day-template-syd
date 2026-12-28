import { describe, expect, test } from "bun:test";
import {
  checkoutParams,
  decidePlan,
  parseSignatureHeader,
  signWebhook,
  verifyWebhook,
} from "./billing";

const SECRET = "whsec_test_secret";
const PAYLOAD = '{"id":"evt_1","type":"customer.subscription.deleted"}';

describe("webhook signatures", () => {
  test("a freshly signed payload verifies, a tampered or stale one does not", async () => {
    const now = 1_700_000_000;
    const signature = await signWebhook(PAYLOAD, SECRET, now);
    const header = `t=${now},v1=${signature}`;
    expect(await verifyWebhook(PAYLOAD, header, SECRET, now + 10)).toBe(true);
    expect(await verifyWebhook(`${PAYLOAD} `, header, SECRET, now + 10)).toBe(
      false
    );
    expect(await verifyWebhook(PAYLOAD, header, "whsec_other", now + 10)).toBe(
      false
    );
    expect(await verifyWebhook(PAYLOAD, header, SECRET, now + 600)).toBe(false);
    expect(await verifyWebhook(PAYLOAD, undefined, SECRET, now)).toBe(false);
    expect(await verifyWebhook(PAYLOAD, "nonsense", SECRET, now)).toBe(false);
  });

  test("the header can carry more than one signature", () => {
    expect(parseSignatureHeader("t=5,v1=aa,v0=bb,v1=cc")).toEqual({
      signatures: ["aa", "cc"],
      timestamp: 5,
    });
    expect(parseSignatureHeader("v1=aa")).toBeNull();
  });
});

describe("what an event means for the plan", () => {
  test("checkout puts the reader on Bound and names them", () => {
    expect(
      decidePlan({
        data: {
          object: {
            client_reference_id: "user_1",
            customer: "cus_1",
            subscription: "sub_1",
          },
        },
        type: "checkout.session.completed",
      })
    ).toEqual({
      customerId: "cus_1",
      plan: "bound",
      subscriptionId: "sub_1",
      userId: "user_1",
    });
  });

  test("a subscription that lapses or ends drops back to free", () => {
    expect(
      decidePlan({
        data: {
          object: { customer: "cus_1", id: "sub_1", status: "past_due" },
        },
        type: "customer.subscription.updated",
      })?.plan
    ).toBe("bound");
    expect(
      decidePlan({
        data: {
          object: { customer: "cus_1", id: "sub_1", status: "canceled" },
        },
        type: "customer.subscription.updated",
      })?.plan
    ).toBe("free");
    expect(
      decidePlan({
        data: { object: { customer: "cus_1", id: "sub_1" } },
        type: "customer.subscription.deleted",
      })
    ).toEqual({
      customerId: "cus_1",
      plan: "free",
      subscriptionId: null,
      userId: null,
    });
    expect(decidePlan({ type: "invoice.paid" })).toBeNull();
  });

  test("checkout params name the reader twice and reuse a known customer", () => {
    const params = checkoutParams({
      cancelUrl: "https://shelf.test/settings",
      customerId: "cus_1",
      price: "price_123",
      successUrl: "https://shelf.test/settings?upgraded=1",
      userId: "user_1",
    });
    expect(params.get("mode")).toBe("subscription");
    expect(params.get("line_items[0][price]")).toBe("price_123");
    expect(params.get("client_reference_id")).toBe("user_1");
    expect(params.get("metadata[userId]")).toBe("user_1");
    expect(params.get("customer")).toBe("cus_1");
  });
});
