import { Types } from "mongoose";

import { describeError, logger } from "../../utils/logger";
import { paytmCredentialsOf } from "./gateway";
import { createPaytmQr, newPaytmOrderId, PAYTM_QR_MINUTES, PaytmCredentials, PaytmQrError } from "./paytm";
import { PaymentsRepository } from "./payments.repository";

// Kept apart from payments.service (which imports the orders module) so the invoice printers can print the same
// Paytm QR the Settle dialog shows without importing the payment flow.

const QR_POS_ID = "SO_COUNTER1";

/**
 * Makes a Paytm QR for an order and amount (paise) and saves it as a `kind: "qr"` payment attempt, so the Settle
 * dialog, a printed invoice, the background check and Paytm's notice all settle the bill the same way.
 */
export async function makeQrAttempt(
  repo: PaymentsRepository,
  creds: PaytmCredentials,
  orderId: Types.ObjectId,
  amount: number,
  displayName?: string
) {
  const gatewayOrderId = newPaytmOrderId();
  const ask = (posId: string) => createPaytmQr(creds, { orderId: gatewayOrderId, amount: amount / 100, posId, displayName });
  let qr;
  try {
    qr = await ask(QR_POS_ID);
  } catch (err) {
    // Some accounts take one QR per counter id: then each QR gets a counter id of its own.
    if (!(err instanceof PaytmQrError) || err.code !== "QR_1019") throw err;
    qr = await ask(`SO_${gatewayOrderId}`.slice(0, 50));
  }
  return repo.createAttempt({
    orderId,
    amount,
    gatewayOrderId,
    provider: "paytm",
    kind: "qr",
    qrData: qr.qrData,
    qrExpiresAt: new Date(Date.now() + PAYTM_QR_MINUTES * 60_000),
  });
}

/** A printed invoice reuses a QR only while at least this much of its time is left. */
const PRINT_REUSE_MS = 5 * 60_000;

/**
 * The Paytm QR to print on an unpaid invoice, when Paytm is the switched-on gateway: the live one for this bill and
 * amount, or a new one. Null (so the plain UPI QR is printed) when Paytm is not set up or does not make a QR.
 */
export async function billQrForPrint(
  restaurantId: string,
  order: { _id: Types.ObjectId; status: string },
  grandTotal: number,
  displayName?: string
): Promise<{ link: string; expiresAt: Date } | null> {
  if (order.status !== "billed" || grandTotal < 1) return null;
  try {
    const repo = new PaymentsRepository(restaurantId);
    const gateway = await repo.findGateway();
    const creds = paytmCredentialsOf(gateway);
    if (!gateway?.enabled || gateway.provider !== "paytm" || !creds) return null;
    const amount = Math.round(grandTotal * 100);
    const attempt =
      (await repo.findLiveQr(order._id, amount, new Date(Date.now() + PRINT_REUSE_MS))) ??
      (await makeQrAttempt(repo, creds, order._id, amount, displayName));
    return attempt.qrData && attempt.qrExpiresAt ? { link: attempt.qrData, expiresAt: attempt.qrExpiresAt } : null;
  } catch (err) {
    logger.warn("paytm: no QR for the printed invoice, the UPI QR is printed instead", describeError(err));
    return null;
  }
}

/** "10:45 pm" in the restaurant's timezone, for "Valid till" under a printed QR. */
export function qrValidTill(expiresAt: Date, timezone = "Asia/Kolkata"): string {
  return expiresAt.toLocaleTimeString("en-IN", { timeZone: timezone, hour: "numeric", minute: "2-digit", hour12: true });
}
