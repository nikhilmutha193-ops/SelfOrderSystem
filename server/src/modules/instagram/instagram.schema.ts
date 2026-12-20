import { z } from "zod";

import { objectId } from "../../core/validate";
import { instagramPageUrl, parseInstagramUsername } from "./instagram.fetch";

const NOT_A_PAGE = "That is not an Instagram page link. Use a link like https://www.instagram.com/yourpage/";

export const updateFeedSchema = z
  .object({
    enabled: z.boolean({ error: "Switch the fetch on or off" }),
    pageUrl: z.string({ error: NOT_A_PAGE }).trim().max(200, { error: NOT_A_PAGE }).default(""),
    maxItems: z
      .number({ error: "Choose how many reels to show" })
      .int({ error: "Choose how many reels to show" })
      .min(1, { error: "Show at least 1 reel" })
      .max(12, { error: "Show at most 12 reels" })
      .default(6),
    useSerpApi: z.boolean({ error: "Choose whether to read the reels through SerpApi" }).default(false),
  })
  .superRefine((value, ctx) => {
    if (value.pageUrl && !parseInstagramUsername(value.pageUrl)) {
      ctx.addIssue({ code: "custom", message: NOT_A_PAGE, path: ["pageUrl"] });
    }
  })
  .transform((value) => {
    const username = value.pageUrl ? parseInstagramUsername(value.pageUrl)! : "";
    return {
      enabled: value.enabled,
      username,
      pageUrl: username ? instagramPageUrl(username) : "",
      maxItems: value.maxItems,
      useSerpApi: value.useSerpApi,
    };
  });
export type UpdateFeedInput = z.infer<typeof updateFeedSchema>;

export const reelParams = z.object({ id: objectId("Invalid reel") });

export const reelBody = z.object({ hidden: z.boolean({ error: "Choose whether to hide or show the reel" }) });

export const tokenBody = z.object({
  token: z
    .string({ error: "Paste the Instagram access token" })
    .trim()
    .min(20, { error: "That is too short for an Instagram access token" })
    .max(1000, { error: "That is too long for an Instagram access token" })
    .refine((value) => !/\s/.test(value), { error: "An access token has no spaces. Copy it again." }),
});

export const serpApiKeyBody = z.object({
  key: z
    .string({ error: "Paste the SerpApi key" })
    .trim()
    .regex(/^[A-Za-z0-9_-]{16,128}$/, { error: "That does not look like a SerpApi key" }),
});
