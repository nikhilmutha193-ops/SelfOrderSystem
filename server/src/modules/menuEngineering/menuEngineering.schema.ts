import { z } from "zod";

const hour = (max: number) =>
  z.coerce
    .number({ error: "Choose an hour" })
    .int({ error: "Choose a whole hour" })
    .min(0, { error: "Hours run from 0 to 24" })
    .max(max, { error: "Hours run from 0 to 24" })
    .optional();

export const menuEngineeringQuery = z
  .object({
    days: z.coerce
      .number({ error: "Choose a period in days" })
      .int({ error: "Choose a period in days" })
      .min(1, { error: "Choose at least 1 day" })
      .max(365, { error: "Choose at most 365 days" })
      .default(30),
    /** A date range instead of the last `days` days: both are "YYYY-MM-DD" business dates. */
    from: z.string().optional(),
    to: z.string().optional(),
    /**
     * A part of the day: dishes sent to the kitchen from `fromHour`:00 up to (not including) `toHour`:00, in the
     * restaurant's timezone. A range that passes midnight (22 to 2) is allowed. Both or neither.
     */
    fromHour: hour(23),
    toHour: hour(24),
  })
  .superRefine((q, c) => {
    if ((q.fromHour == null) !== (q.toHour == null)) {
      c.addIssue({ code: "custom", message: "Choose both a start hour and an end hour", path: ["toHour"] });
    } else if (q.fromHour != null && q.fromHour === q.toHour) {
      c.addIssue({ code: "custom", message: "The start and end hours must be different", path: ["toHour"] });
    }
  });

export type MenuEngineeringQuery = z.infer<typeof menuEngineeringQuery>;
