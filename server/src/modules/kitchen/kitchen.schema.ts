import { z } from "zod";

import { blankToUndefined, objectId } from "../../core/validate";

export const kotQueueQuery = z.object({
  tableId: blankToUndefined(objectId()),
  stationId: blankToUndefined(objectId("Invalid station")),
});

/** Which plates of a line a kitchen step is for; left out, the whole line moves on. */
export const plateBody = z.object({
  quantity: z.number().int().min(1).max(500).nullish().transform((value) => value ?? undefined),
});

export const setPriorityBody = z.object({
  priority: z.enum(["normal", "high", "rush"]),
  /** The token of the ticket the priority is for (null: the ticket of dishes not sent yet); left out, the whole order. */
  token: z.number().int().min(0).nullable().optional(),
});

export const kotPdfParams = z.object({
  orderId: objectId(),
  round: z.coerce
    .number({ error: "Invalid KOT round" })
    .int({ error: "Invalid KOT round" })
    .min(1, { error: "Invalid KOT round" }),
});
