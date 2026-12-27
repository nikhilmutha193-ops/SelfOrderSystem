import { api } from "../../shared/api/client";

export type SmsTextKind =
  | "signInCode"
  | "bookingRequested"
  | "bookingAlert"
  | "bookingConfirmed"
  | "bookingCancelled"
  | "birthday"
  | "test";

/** One text message's wording, switch, default, placeholders and a preview (Restaurant Settings → Text messages). */
export interface SmsText {
  kind: SmsTextKind;
  label: string;
  template: string;
  enabled: boolean;
  switchable: boolean;
  isDefault: boolean;
  default: string;
  placeholders: Record<string, string>;
  required: string[];
  sample: Record<string, string>;
  preview: string;
}

export interface SmsTexts {
  maxLength: number;
  texts: SmsText[];
}

export type SmsTextChange = Partial<Record<SmsTextKind, { template?: string; enabled?: boolean }>>;

/** A saved bulk SMS (campaign) template. */
export interface CampaignTemplate {
  _id: string;
  name: string;
  message: string;
}

export interface CampaignTemplates {
  maxLength: number;
  placeholders: Record<string, string>;
  sample: Record<string, string>;
  templates: CampaignTemplate[];
}

export const smsApi = {
  campaignTemplates: () => api.get<CampaignTemplates>("/sms/campaign-templates").then((res) => res.data),
  createCampaignTemplate: (input: { name: string; message: string }) =>
    api.post<CampaignTemplate>("/sms/campaign-templates", input).then((res) => res.data),
  updateCampaignTemplate: ({ id, input }: { id: string; input: { name: string; message: string } }) =>
    api.put<CampaignTemplate>(`/sms/campaign-templates/${id}`, input).then((res) => res.data),
  deleteCampaignTemplate: (id: string) => api.delete(`/sms/campaign-templates/${id}`).then(() => undefined),
  texts: () => api.get<SmsTexts>("/sms/texts").then((res) => res.data),
  saveTexts: (change: SmsTextChange) => api.put<SmsTexts>("/sms/texts", change).then((res) => res.data),
};

/** Fills the placeholders like the server does, for the live preview while typing. */
export function renderSms(template: string, values: Record<string, string>): string {
  const text = values.reason ? template : template.replace(/\s*Reason:\s*\{reason\}\.?/gi, "");
  return text.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? "").replace(/\s{2,}/g, " ").trim();
}

/** How many SMS parts a text takes: 160 characters for one, 153 for each part of a longer one. */
export function smsParts(length: number): number {
  return length <= 160 ? 1 : Math.ceil(length / 153);
}
