import { IRestaurant } from "../models/Restaurant";

/**
 * The wording of every text message the app sends, editable in Restaurant Settings → Text messages. Each kind has a
 * default (the wording used before templates existed), the placeholders it may use, and optionally an on/off switch.
 * The WhatsApp sign-in code is not here: its wording is a template approved by Meta through Fast2SMS.
 */
export type SmsTextKind =
  | "signInCode"
  | "bookingRequested"
  | "bookingAlert"
  | "bookingConfirmed"
  | "bookingCancelled"
  | "birthday"
  | "test";

export interface SmsTextSpec {
  label: string;
  /** The placeholders this text may use, with what each stands for. */
  placeholders: Record<string, string>;
  /** Placeholders the text must contain. */
  required: string[];
  default: string;
  /** Whether the text can be switched off. */
  switchable: boolean;
  /** Sample values for the preview. */
  sample: Record<string, string>;
}

export const SMS_TEXTS: Record<SmsTextKind, SmsTextSpec> = {
  signInCode: {
    label: "Sign-in code",
    placeholders: { code: "the code, like K7M-2QX", minutes: "minutes until it expires", restaurant: "the restaurant name" },
    required: ["code"],
    default: "{code} is your sign-in code for {restaurant}. It works once and expires in {minutes} minutes. Do not share it with anyone.",
    switchable: false,
    sample: { code: "K7M-2QX", minutes: "10", restaurant: "Benne Kaffi" },
  },
  bookingRequested: {
    label: "Booking request received",
    placeholders: {
      name: "the guest's name",
      restaurant: "the restaurant name",
      date: "the booking date",
      time: "the booking time",
      guests: "the number of guests",
    },
    required: [],
    default: "Hi {name}, we have your request for a table for {guests} at {restaurant} on {date} at {time}. We will text you once it is confirmed.",
    switchable: true,
    sample: { name: "Ravi", restaurant: "Benne Kaffi", date: "2026-12-31", time: "8:00 pm", guests: "4" },
  },
  bookingAlert: {
    label: "New booking request (to the restaurant)",
    placeholders: {
      name: "the guest's name",
      phone: "the guest's mobile number",
      guests: "the number of guests",
      date: "the booking date",
      time: "the booking time",
      note: "the guest's note, when there is one",
      restaurant: "the restaurant name",
    },
    required: [],
    default: "New table booking request: {name} ({phone}), {guests} guests on {date} at {time}. {note} Confirm it in the admin. - {restaurant}",
    // Switched on and off with the numbers, in Bookings → Settings.
    switchable: false,
    sample: {
      name: "Ravi",
      phone: "98450 12345",
      guests: "4",
      date: "2026-12-31",
      time: "8:00 pm",
      note: 'Note: "Window seat please".',
      restaurant: "Benne Kaffi",
    },
  },
  bookingConfirmed: {
    label: "Table booking confirmed",
    placeholders: {
      name: "the guest's name",
      restaurant: "the restaurant name",
      date: "the booking date",
      time: "the booking time",
      guests: "the number of guests",
      table: "the table, like T5",
    },
    required: [],
    default: "Hi {name}, your table at {restaurant} is confirmed for {date} at {time}. See you soon!",
    switchable: true,
    sample: { name: "Ravi", restaurant: "Benne Kaffi", date: "2026-12-31", time: "8:00 pm", guests: "4", table: "T5" },
  },
  bookingCancelled: {
    label: "Booking cancelled or no-show",
    placeholders: {
      name: "the guest's name",
      restaurant: "the restaurant name",
      date: "the booking date",
      status: "\"has been cancelled\" or \"was marked as a no-show\"",
      reason: "why it was cancelled (left out for a no-show)",
    },
    required: [],
    default: "Hi {name}, your booking at {restaurant} for {date} {status}. Reason: {reason}. Contact us if this doesn't seem right.",
    switchable: true,
    sample: { name: "Ravi", restaurant: "Benne Kaffi", date: "2026-12-31", status: "has been cancelled", reason: "the kitchen is closed early" },
  },
  birthday: {
    label: "Birthday wish",
    placeholders: { name: "the guest's name", restaurant: "the restaurant name" },
    required: [],
    default: "Happy Birthday {name}! From all of us at {restaurant}, have a wonderful day. See you soon!",
    switchable: true,
    sample: { name: "Ravi", restaurant: "Benne Kaffi" },
  },
  test: {
    label: "Test message",
    placeholders: { restaurant: "the restaurant name" },
    required: [],
    default: "Test message from {restaurant}: sign-in codes can be texted to this number. No code is needed.",
    switchable: false,
    sample: { restaurant: "Benne Kaffi" },
  },
};

export const SMS_TEXT_KINDS = Object.keys(SMS_TEXTS) as SmsTextKind[];
export const SMS_TEXT_MAX = 480;

/**
 * Fills the placeholders; one left without a value becomes empty. A "Reason: {reason}." part is left out altogether
 * when there is no reason (a no-show), so the text never says "Reason: ."
 */
export function renderSms(template: string, values: Record<string, string>): string {
  const text = values.reason ? template : template.replace(/\s*Reason:\s*\{reason\}\.?/gi, "");
  return text.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? "").replace(/\s{2,}/g, " ").trim();
}

/** Why a template can't be saved for this kind, or null when it can. */
export function templateProblem(kind: SmsTextKind, template: string): string | null {
  const spec = SMS_TEXTS[kind];
  const text = template.trim();
  if (!text) return `Write the ${spec.label.toLowerCase()} text, or reset it to the default`;
  if (text.length > SMS_TEXT_MAX) return `Keep the ${spec.label.toLowerCase()} text under ${SMS_TEXT_MAX} characters`;
  const unknown = [...text.matchAll(/\{(\w*)\}/g)].map((m) => m[1]).filter((key) => !(key in spec.placeholders));
  if (unknown.length) return `${spec.label}: {${unknown[0]}} is not a placeholder you can use here`;
  const missing = spec.required.find((key) => !text.includes(`{${key}}`));
  if (missing) return `${spec.label}: the text must contain {${missing}}`;
  return null;
}

type SmsTextsSaved = IRestaurant["smsTexts"];

/** The wording and switch in force for one kind: the saved text, else the default; switched on unless turned off. */
export function smsTextFor(
  restaurant: { smsTexts?: SmsTextsSaved; birthdaySmsSettings?: IRestaurant["birthdaySmsSettings"] } | null | undefined,
  kind: SmsTextKind
): { template: string; enabled: boolean } {
  if (kind === "birthday") {
    const saved = restaurant?.birthdaySmsSettings;
    return { template: saved?.template?.trim() || SMS_TEXTS.birthday.default, enabled: !!saved?.enabled };
  }
  const saved = restaurant?.smsTexts?.[kind];
  return { template: saved?.template?.trim() || SMS_TEXTS[kind].default, enabled: saved?.enabled !== false };
}

/** Saved bulk SMS (campaign) templates: Restaurant Settings → Text messages → Campaign templates. */
export const CAMPAIGN_TEXT_MAX = 300;
export const CAMPAIGN_PLACEHOLDERS: Record<string, string> = {
  name: "the guest's name (\"there\" when it is not known)",
  restaurant: "your restaurant's name",
};
export const CAMPAIGN_SAMPLE = { name: "Ravi", restaurant: "Benne Kaffi" };

/** Why a campaign message can't be saved or sent, or null when it can (length and placeholders). */
export function campaignTextProblem(message: string): string | null {
  const text = message.trim();
  if (!text) return "Write a message";
  if (text.length > CAMPAIGN_TEXT_MAX) return `Keep the message under ${CAMPAIGN_TEXT_MAX} characters`;
  const unknown = [...text.matchAll(/\{(\w*)\}/g)].map((m) => m[1]).filter((key) => !(key in CAMPAIGN_PLACEHOLDERS));
  if (unknown.length) return `{${unknown[0]}} is not a placeholder you can use in a campaign (use {name} or {restaurant})`;
  return null;
}
