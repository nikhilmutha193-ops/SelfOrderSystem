import { z } from "zod";

import { objectId } from "../../core/validate";

export const targetParams = z.object({
  kind: z.enum(["admin", "chef"], { error: "Choose an admin login or a chef" }),
  id: objectId("Invalid login"),
});

export const codeParams = z.object({ id: objectId("Invalid code") });

/** A mobile a code is texted to, as typed (any usual way of writing a 10-digit number). */
const mobileText = z.string({ error: "Enter the mobile number" }).trim().max(20, { error: "That mobile number is too long" });
/** Whose phone it is ("Ravi, manager"): shown next to the hidden number and in the audit log. */
const ownerName = z.string().trim().max(40, { error: "A name can be 40 characters at most" });

export const enabledBody = z.object({
  enabled: z.boolean({ error: "Choose on or off" }),
  /** Given while allowing codes: a first number the codes are texted to. Empty or left out adds none. */
  mobile: mobileText.optional(),
  name: ownerName.optional(),
});

export const addMobileBody = z.object({
  mobile: mobileText.min(1, { error: "Enter the mobile number" }),
  name: ownerName.optional(),
});

/** The owner's test message: to one number, by WhatsApp or as a text. */
export const testSendBody = z.object({
  mobile: mobileText.min(1, { error: "Enter the mobile number" }),
  via: z.enum(["whatsapp", "sms"], { error: "Choose WhatsApp or a text message" }),
});

/** Whether the master key is limited to the moments a login's text could not be sent. */
export const masterKeyScopeBody = z.object({
  onlyWhenTextFails: z.boolean({ error: "Choose on or off" }),
});

export const mobileParams = targetParams.extend({ contactId: objectId("Invalid mobile number") });

/** How long a code stays valid (5 minutes to 7 days) and how many to make at once (up to 10). */
export const issueBody = z.object({
  validMinutes: z
    .number({ error: "Choose how long the code is valid" })
    .int()
    .min(5, { error: "A code must be valid for at least 5 minutes" })
    .max(7 * 24 * 60, { error: "A code can be valid for 7 days at most" })
    .optional(),
  count: z.number().int().min(1, { error: "Make at least one code" }).max(10, { error: "Make 10 codes at most" }).default(1),
});

export type TargetParams = z.output<typeof targetParams>;
export type IssueInput = z.output<typeof issueBody>;
export type MobileParams = z.output<typeof mobileParams>;

/** The owner's Fast2SMS settings: a blank or missing key keeps the saved one; an empty OTP ID removes it. */
export const smsSettingsBody = z.object({
  apiKey: z
    .string({ error: "The API key must be text" })
    .trim()
    .max(200, { error: "That doesn't look like a Fast2SMS API key" })
    .regex(/^[A-Za-z0-9]*$/, { error: "A Fast2SMS API key has only letters and digits" })
    .optional(),
  otpId: z
    .string({ error: "The WhatsApp OTP ID must be text" })
    .trim()
    .max(100, { error: "That doesn't look like a WhatsApp OTP ID" })
    .regex(/^[A-Za-z0-9_-]*$/, { error: "The WhatsApp OTP ID has only letters, digits, - and _" })
    .optional(),
});

const limitField = (label: string) => z.number({ error: `${label} must be a number` }).int({ error: `${label} must be a whole number` }).optional();

/** The owner's sending limits; ranges are checked in the service (`SMS_LIMIT_RANGES`). */
export const smsLimitsBody = z.object({
  codeWaitSeconds: limitField("The wait between codes"),
  codesPerHour: limitField("Codes an hour per login"),
  restaurantPerHour: limitField("Texts an hour for the restaurant"),
  testWaitSeconds: limitField("The wait between tests"),
  testsPerHour: limitField("Tests an hour"),
});
