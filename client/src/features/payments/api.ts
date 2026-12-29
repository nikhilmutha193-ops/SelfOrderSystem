import type {
  OnlineCheckout,
  PaymentAttempt,
  PaymentAttemptStatus,
  PaymentGatewaySettings,
  PaymentGatewaySettingsInput,
  PaytmBillQr,
  PaytmQrCheck,
} from "../../lib/types";
import { api } from "../../shared/api/client";

export interface RazorpayConfirmation {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

export const paymentsApi = {
  settings: () => api.get<PaymentGatewaySettings>("/payments/settings").then((res) => res.data),
  saveSettings: (input: PaymentGatewaySettingsInput) =>
    api.put<PaymentGatewaySettings>("/payments/settings", input).then((res) => res.data),
  attention: () => api.get<PaymentAttempt[]>("/payments/attention").then((res) => res.data),
  checkout: (orderId: string) =>
    api.post<OnlineCheckout>(`/payments/orders/${orderId}/checkout`).then((res) => res.data),
  confirm: (input: RazorpayConfirmation) =>
    api.post<{ status: PaymentAttemptStatus }>("/payments/razorpay/confirm", input).then((res) => res.data),
  confirmPaytm: (orderId: string) =>
    api.post<{ status: PaymentAttemptStatus }>("/payments/paytm/confirm", { orderId }).then((res) => res.data),
  paytmQr: (orderId: string) => api.post<PaytmBillQr>(`/payments/orders/${orderId}/paytm-qr`).then((res) => res.data),
  checkPaytmQr: (gatewayOrderId: string) =>
    api.post<PaytmQrCheck>("/payments/paytm/qr/check", { orderId: gatewayOrderId }).then((res) => res.data),
};
