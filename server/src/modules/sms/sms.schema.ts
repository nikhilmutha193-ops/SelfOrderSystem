import { z } from "zod";

import { objectId } from "../../core/validate";

const text = z.object({
  /** Empty or missing template: back to the default wording. */
  template: z.string({ error: "The text must be words" }).max(2000).optional(),
  enabled: z.boolean({ error: "Choose on or off" }).optional(),
});

/** Changes to one or more text messages; kinds left out stay as they are. */
export const smsTextsBody = z
  .object({
    signInCode: text.optional(),
    bookingRequested: text.optional(),
    bookingAlert: text.optional(),
    bookingConfirmed: text.optional(),
    bookingCancelled: text.optional(),
    birthday: text.optional(),
    test: text.optional(),
  })
  .strict();

export type SmsTextsInput = z.output<typeof smsTextsBody>;

/** A saved campaign template: its name and the message (placeholders are checked by the service). */
export const campaignTemplateBody = z.object({
  name: z
    .string({ error: "Name the template" })
    .trim()
    .min(1, { error: "Name the template" })
    .max(60, { error: "Keep the name under 60 characters" }),
  message: z.string({ error: "Write a message" }).trim().min(1, { error: "Write a message" }).max(2000),
});

export const templateParams = z.object({ id: objectId() });

export type CampaignTemplateInput = z.output<typeof campaignTemplateBody>;
