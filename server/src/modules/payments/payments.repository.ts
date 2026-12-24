import { FilterQuery, Types } from "mongoose";

import PaymentAttempt, { IPaymentAttempt, PaymentAttemptStatus } from "../../models/PaymentAttempt";
import PaymentGateway, { IPaymentGateway } from "../../models/PaymentGateway";
import Restaurant from "../../models/Restaurant";

export class PaymentsRepository {
  constructor(private readonly restaurantId: string) {}

  private scoped<T>(filter: FilterQuery<T> = {}): FilterQuery<T> {
    return { ...filter, restaurantId: this.restaurantId } as FilterQuery<T>;
  }

  findGateway() {
    return PaymentGateway.findOne(this.scoped<IPaymentGateway>());
  }

  saveGateway(
    changes: Partial<
      Pick<
        IPaymentGateway,
        | "enabled"
        | "provider"
        | "keyId"
        | "keySecretEnc"
        | "webhookSecretEnc"
        | "paytmMid"
        | "paytmKeyEnc"
        | "paytmWebsite"
        | "paytmEnvironment"
      >
    >
  ) {
    return PaymentGateway.findOneAndUpdate(
      this.scoped<IPaymentGateway>(),
      { $set: changes, $setOnInsert: { restaurantId: this.restaurantId } },
      { new: true, upsert: true }
    );
  }

  findAttempt(gatewayOrderId: string) {
    return PaymentAttempt.findOne(this.scoped<IPaymentAttempt>({ gatewayOrderId }));
  }

  /** An unpaid checkout for the same order and amount, recent enough to reopen instead of starting another. */
  findReusableAttempt(orderId: Types.ObjectId, amount: number, since: Date) {
    return PaymentAttempt.findOne(
      this.scoped<IPaymentAttempt>({ orderId, amount, provider: "razorpay", status: "created", createdAt: { $gte: since } })
    ).sort({ createdAt: -1 });
  }

  /** A Paytm QR for this order and amount that Paytm still takes for at least `until`, to show again instead of a new one. */
  findLiveQr(orderId: Types.ObjectId, amount: number, until: Date) {
    return PaymentAttempt.findOne(
      this.scoped<IPaymentAttempt>({ orderId, amount, kind: "qr", status: "created", qrExpiresAt: { $gt: until } })
    ).sort({ createdAt: -1 });
  }

  createAttempt(
    input: Pick<IPaymentAttempt, "orderId" | "gatewayOrderId" | "amount"> &
      Partial<Pick<IPaymentAttempt, "kind" | "qrData" | "qrExpiresAt">> & { provider?: "razorpay" | "paytm" }
  ) {
    return PaymentAttempt.create({ provider: "razorpay", ...input, restaurantId: this.restaurantId, currency: "INR" });
  }

  /** Moves a checkout from "created" to "processing"; null when another request got there first. */
  claimAttempt(id: Types.ObjectId, paymentId: string) {
    return PaymentAttempt.findOneAndUpdate(
      this.scoped<IPaymentAttempt>({ _id: id, status: "created" }),
      { $set: { status: "processing", paymentId } },
      { new: true }
    );
  }

  finishAttempt(
    id: Types.ObjectId,
    status: PaymentAttemptStatus,
    extra: { method?: string; note?: string; paymentId?: string } = {}
  ) {
    return PaymentAttempt.updateOne(this.scoped<IPaymentAttempt>({ _id: id }), { $set: { status, ...extra } });
  }

  /** Back to "created" after a failed check, so a retry (or the webhook) can finish it. */
  releaseAttempt(id: Types.ObjectId) {
    return PaymentAttempt.updateOne(this.scoped<IPaymentAttempt>({ _id: id, status: "processing" }), {
      $set: { status: "created" },
      $unset: { paymentId: "" },
    });
  }

  findAttemptById(id: Types.ObjectId) {
    return PaymentAttempt.findOne(this.scoped<IPaymentAttempt>({ _id: id }));
  }

  findNeedingAttention(since: Date) {
    return PaymentAttempt.find(
      this.scoped<IPaymentAttempt>({ status: { $in: ["mismatch", "duplicate"] }, updatedAt: { $gte: since } })
    )
      .sort({ updatedAt: -1 })
      .limit(50)
      .lean();
  }

  findGuestPayOptions() {
    return Restaurant.findById(this.restaurantId).select("billingSettings.guestPayOptions").lean();
  }

  findRestaurantName() {
    return Restaurant.findById(this.restaurantId).select("name").lean();
  }
}
