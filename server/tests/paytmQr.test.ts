import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Order from "../src/models/Order";
import PaymentAttempt from "../src/models/PaymentAttempt";
import PrintAgent from "../src/models/PrintAgent";
import Printer from "../src/models/Printer";
import PrintJob from "../src/models/PrintJob";
import { watchPaytmQrs } from "../src/modules/payments/payments.service";
import { verifySignature } from "../src/modules/payments/paytm";
import { api, bearer, counterOrder, createWorld, loginAdmin, World } from "./fixtures";

const MID = "CAFEAB12345678901234";
const KEY = "AbCdEfGh12345678";
const STAGING = "https://securegw-stage.paytm.in";

let world: World;
let owner: string;

// A stand-in for Paytm: each order's status, the QR calls received, and a refusal code to answer QR calls with.
const statuses = new Map<string, { resultStatus: string; txnId?: string; txnAmount?: string; resultMsg?: string }>();
const qrCalls: { body: Record<string, unknown>; head: Record<string, unknown> }[] = [];
let refuseQr: string[] = [];

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const realFetch = globalThis.fetch;
beforeAll(async () => {
  vi.stubGlobal("fetch", async (input: string | URL, init: RequestInit = {}) => {
    const url = String(input);
    if (!url.startsWith(STAGING)) return realFetch(input, init);
    const sent = JSON.parse(String(init.body)) as { body: Record<string, unknown>; head: Record<string, unknown> };
    if (!verifySignature(JSON.stringify(sent.body), KEY, sent.head.signature)) {
      return json(200, { body: { resultInfo: { resultStatus: "F", resultCode: "330", resultMsg: "Invalid checksum" } } });
    }
    if (url.endsWith("/paymentservices/qr/create")) {
      qrCalls.push(sent);
      const code = refuseQr.shift();
      if (code) return json(200, { body: { resultInfo: { resultStatus: "FAILURE", resultCode: code, resultMsg: "Refused" } } });
      return json(200, {
        body: {
          resultInfo: { resultStatus: "SUCCESS", resultCode: "QR_0001", resultMsg: "SUCCESS" },
          qrCodeId: `QR${sent.body.orderId}`,
          qrData: `upi://pay?pa=paytmqr@paytm&am=${sent.body.amount}&tr=${sent.body.orderId}`,
        },
      });
    }
    if (url.endsWith("/v3/order/status")) {
      const known = statuses.get(String(sent.body.orderId));
      if (!known) {
        return json(200, { body: { resultInfo: { resultStatus: "NO_RECORD_FOUND", resultCode: "331", resultMsg: "No Record Found" } } });
      }
      return json(200, {
        body: {
          resultInfo: { resultStatus: known.resultStatus, resultCode: "01", resultMsg: known.resultMsg ?? "" },
          orderId: sent.body.orderId,
          txnId: known.txnId,
          txnAmount: known.txnAmount,
          paymentMode: "UPI",
        },
      });
    }
    return json(404, {});
  });

  world = await createWorld();
  owner = await loginAdmin();
  const saved = await api().put("/api/payments/settings").set(bearer(owner)).send({
    provider: "paytm",
    enabled: true,
    paytmMid: MID,
    paytmKey: KEY,
    paytmWebsite: "WEBSTAGING",
    paytmEnvironment: "staging",
  });
  expect(saved.status).toBe(200);
});

afterAll(() => {
  vi.unstubAllGlobals();
});

beforeEach(() => {
  qrCalls.length = 0;
  refuseQr = [];
});

// Two dosas: Rs.240 + 5% tax = Rs.252.
const dosas = () => counterOrder(owner, [{ foodItemId: world.food.dosa, quantity: 2 }]);
const startQr = (orderId: string, token = owner) => api().post(`/api/payments/orders/${orderId}/paytm-qr`).set(bearer(token));
const check = (gatewayOrderId: string) =>
  api().post("/api/payments/paytm/qr/check").set(bearer(owner)).send({ orderId: gatewayOrderId });

describe("a Paytm QR made for the bill", () => {
  it("is offered to staff on the order once Paytm is the gateway", async () => {
    const orderId = await dosas();
    const detail = await api().get(`/api/orders/${orderId}`).set(bearer(owner));
    expect(detail.body.paytmQr).toBe(true);
  });

  it("asks Paytm for a QR of the bill amount and shows the same QR again while it lasts", async () => {
    const orderId = await dosas();
    const res = await startQr(orderId);
    expect(res.status).toBe(201);
    expect(res.body.amount).toBe(25200);
    expect(res.body.image).toMatch(/^data:image\/png;base64,/);
    expect(new Date(res.body.expiresAt).getTime()).toBeGreaterThan(Date.now() + 8 * 60_000);
    expect(qrCalls).toHaveLength(1);
    expect(qrCalls[0].body).toMatchObject({
      mid: MID,
      orderId: res.body.gatewayOrderId,
      amount: "252.00",
      businessType: "UPI_QR_CODE",
      posId: "SO_COUNTER1",
    });
    expect(qrCalls[0].head).toMatchObject({ version: "v1" });

    const again = await startQr(orderId);
    expect(again.body.gatewayOrderId).toBe(res.body.gatewayOrderId);
    expect(qrCalls).toHaveLength(1);
  });

  it("waits until Paytm says it was paid, then settles the bill as UPI received by Paytm", async () => {
    const orderId = await dosas();
    const { gatewayOrderId } = (await startQr(orderId)).body;

    expect((await check(gatewayOrderId)).body).toEqual({ status: "waiting", message: null });
    statuses.set(gatewayOrderId, { resultStatus: "PENDING" });
    expect((await check(gatewayOrderId)).body.status).toBe("waiting");

    statuses.set(gatewayOrderId, { resultStatus: "TXN_SUCCESS", txnId: "TXN777", txnAmount: "252.00" });
    expect((await check(gatewayOrderId)).body.status).toBe("paid");
    const order = await Order.findById(orderId);
    expect(order!.status).toBe("closed");
    expect(order!.payments).toHaveLength(1);
    expect(order!.payments[0]).toMatchObject({ method: "upi", amount: 252, reference: "TXN777", receivedByName: "Paytm" });
    // Asking again changes nothing.
    expect((await check(gatewayOrderId)).body.status).toBe("paid");
  });

  it("keeps waiting after a failed try by the guest, and says expired once the QR ran out", async () => {
    const orderId = await dosas();
    const { gatewayOrderId } = (await startQr(orderId)).body;
    statuses.set(gatewayOrderId, { resultStatus: "TXN_FAILURE", resultMsg: "Insufficient balance" });
    const failed = (await check(gatewayOrderId)).body;
    expect(failed.status).toBe("waiting");
    expect(failed.message).toContain("Insufficient balance");

    await PaymentAttempt.updateOne({ gatewayOrderId }, { $set: { qrExpiresAt: new Date(Date.now() - 1000) } });
    expect((await check(gatewayOrderId)).body.status).toBe("expired");
    // A new QR is made for the bill.
    const fresh = await startQr(orderId);
    expect(fresh.body.gatewayOrderId).not.toBe(gatewayOrderId);
  });

  it("makes a new QR when the bill changed, and leaves an old one paid for the wrong amount to staff", async () => {
    const orderId = await dosas();
    const old = (await startQr(orderId)).body.gatewayOrderId;
    await api().post(`/api/orders/${orderId}/items`).set(bearer(owner)).send({ items: [{ foodItemId: world.food.vada, quantity: 1 }] });
    const next = (await startQr(orderId)).body;
    expect(next.gatewayOrderId).not.toBe(old);
    expect(next.amount).toBe(31500);

    statuses.set(old, { resultStatus: "TXN_SUCCESS", txnId: "TXN778", txnAmount: "252.00" });
    expect((await check(old)).body.status).toBe("mismatch");
    expect((await Order.findById(orderId))!.status).toBe("open");
  });

  it("is settled by Paytm's own notice too, when the till was closed", async () => {
    const orderId = await dosas();
    const { gatewayOrderId } = (await startQr(orderId)).body;
    statuses.set(gatewayOrderId, { resultStatus: "TXN_SUCCESS", txnId: "TXN779", txnAmount: "252.00" });
    const notice = await api().post("/api/payments/paytm/webhook").type("form").send({ ORDERID: gatewayOrderId, STATUS: "TXN_SUCCESS" });
    expect(notice.status).toBe(200);
    expect((await Order.findById(orderId))!.payments[0]).toMatchObject({ method: "upi", reference: "TXN779" });
  });

  it("gives each QR its own counter id when Paytm takes one QR per counter", async () => {
    refuseQr = ["QR_1019"];
    const orderId = await dosas();
    const res = await startQr(orderId);
    expect(res.status).toBe(201);
    expect(qrCalls).toHaveLength(2);
    expect(qrCalls[1].body.posId).toBe(`SO_${res.body.gatewayOrderId}`);
  });

  it("says why Paytm would not make a QR", async () => {
    refuseQr = ["DQR_0007"];
    const res = await startQr(await dosas());
    expect(res.status).toBe(409);
    expect(res.body.message).toContain("UPI is not switched on for this Paytm merchant account");
    expect(await PaymentAttempt.countDocuments({ kind: "qr", qrData: { $exists: false } })).toBe(0);
  });
});

describe("the same Paytm QR on the printed invoice", () => {
  const billed = async () => {
    const orderId = await dosas();
    expect((await api().post(`/api/orders/${orderId}/bill`).set(bearer(owner)).send({})).status).toBe(200);
    return orderId;
  };
  const pdf = (orderId: string) =>
    api()
      .get(`/api/orders/${orderId}/invoice/pdf`)
      .set(bearer(owner))
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => cb(null, Buffer.concat(chunks)));
      });

  it("prints the bill's Paytm QR on the invoice PDF, the one the Settle dialog then shows", async () => {
    const orderId = await billed();
    expect((await pdf(orderId)).status).toBe(200);
    const made = await PaymentAttempt.find({ orderId, kind: "qr" });
    expect(made).toHaveLength(1);
    expect(made[0].amount).toBe(25200);
    // Printing again, and opening the Settle dialog, use the same QR while it lasts.
    await pdf(orderId);
    expect(await PaymentAttempt.countDocuments({ orderId, kind: "qr" })).toBe(1);
    expect((await startQr(orderId)).body.gatewayOrderId).toBe(made[0].gatewayOrderId);
  });

  it("prints it on the thermal bill with the time it is valid till", async () => {
    const agent = await PrintAgent.create({ restaurantId: world.restaurantId, name: "Counter PC" });
    await Printer.create({
      restaurantId: world.restaurantId,
      name: "Bill printer",
      agentId: agent._id,
      connection: { type: "network", host: "192.168.1.50", port: 9100 },
      printsBills: true,
      paperWidth: 80,
    });
    const orderId = await billed();
    expect((await api().post(`/api/orders/${orderId}/bill/print`).set(bearer(owner))).body.queued).toBe(1);
    const job = await PrintJob.findOne({ orderId, kind: "bill" });
    const text = Buffer.from(job!.data, "base64").toString("latin1");
    expect(text).toContain("Scan to pay Rs.252.00");
    expect(text).toMatch(/QR valid till \d{1,2}:\d{2} (am|pm)/i);
    expect(await PaymentAttempt.countDocuments({ orderId, kind: "qr" })).toBe(1);
  });

  it("settles a bill paid from its printed QR by itself, with no Settle dialog open", async () => {
    const orderId = await billed();
    await pdf(orderId);
    const attempt = (await PaymentAttempt.findOne({ orderId, kind: "qr" }))!;
    expect(await watchPaytmQrs()).toBe(0);
    statuses.set(attempt.gatewayOrderId, { resultStatus: "TXN_SUCCESS", txnId: "TXN900", txnAmount: "252.00" });
    expect(await watchPaytmQrs()).toBe(1);
    expect((await Order.findById(orderId))!.payments[0]).toMatchObject({ method: "upi", reference: "TXN900", receivedByName: "Paytm" });
  });

  it("keeps the plain UPI QR when Paytm won't make one", async () => {
    const orderId = await billed();
    refuseQr = ["DQR_0007"];
    expect((await pdf(orderId)).status).toBe(200);
    expect(await PaymentAttempt.countDocuments({ orderId, kind: "qr" })).toBe(0);
  });
});
