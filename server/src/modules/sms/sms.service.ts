import { RequestContext } from "../../core/context";
import Restaurant from "../../models/Restaurant";
import { writeAudit } from "../../utils/audit";
import { HttpError } from "../../utils/httpError";
import {
  CAMPAIGN_PLACEHOLDERS,
  CAMPAIGN_SAMPLE,
  CAMPAIGN_TEXT_MAX,
  campaignTextProblem,
  renderSms,
  SMS_TEXT_KINDS,
  SMS_TEXT_MAX,
  SMS_TEXTS,
  smsTextFor,
  SmsTextKind,
  templateProblem,
} from "../../utils/smsTexts";
import { SmsRepository } from "./sms.repository";
import type { CampaignTemplateInput, SmsTextsInput } from "./sms.schema";

/** Every text message's wording, switch, default, placeholders and a preview, for Restaurant Settings → Text messages. */
export async function getSmsTexts(ctx: RequestContext) {
  const restaurant = await Restaurant.findById(ctx.restaurantId).select("name smsTexts birthdaySmsSettings").lean();
  if (!restaurant) throw new HttpError(404, "Restaurant not found");
  return {
    maxLength: SMS_TEXT_MAX,
    texts: SMS_TEXT_KINDS.map((kind) => {
      const spec = SMS_TEXTS[kind];
      const current = smsTextFor(restaurant, kind);
      const sample = { ...spec.sample, restaurant: restaurant.name || (spec.sample.restaurant ?? "") };
      return {
        kind,
        label: spec.label,
        template: current.template,
        enabled: current.enabled,
        switchable: spec.switchable,
        isDefault: current.template === spec.default,
        default: spec.default,
        placeholders: spec.placeholders,
        required: spec.required,
        sample,
        preview: renderSms(current.template, sample),
      };
    }),
  };
}

/** Saves the wording and switches; each template is checked (placeholders, length, required {code}). */
export async function saveSmsTexts(ctx: RequestContext, input: SmsTextsInput) {
  const restaurant = await Restaurant.findById(ctx.restaurantId).select("smsTexts birthdaySmsSettings");
  if (!restaurant) throw new HttpError(404, "Restaurant not found");
  const set: Record<string, unknown> = {};
  const changed: string[] = [];
  for (const kind of SMS_TEXT_KINDS) {
    const change = input[kind];
    if (!change) continue;
    const spec = SMS_TEXTS[kind];
    const before = smsTextFor(restaurant, kind);
    const field = kind === "birthday" ? "birthdaySmsSettings" : `smsTexts.${kind}`;
    if (change.template !== undefined) {
      const template = change.template.trim();
      if (template) {
        const problem = templateProblem(kind, template);
        if (problem) throw new HttpError(400, problem);
      }
      const value = template && template !== spec.default ? template : kind === "birthday" ? spec.default : "";
      set[`${field}.template`] = value;
      if ((value || spec.default) !== before.template) changed.push(`${spec.label} text${template ? "" : " reset to the default"}`);
    }
    if (change.enabled !== undefined) {
      if (!spec.switchable && !change.enabled) throw new HttpError(400, `The ${spec.label.toLowerCase()} text can't be switched off`);
      set[`${field}.enabled`] = change.enabled;
      if (change.enabled !== before.enabled) changed.push(`${spec.label} ${change.enabled ? "switched on" : "switched off"}`);
    }
  }
  if (Object.keys(set).length) await Restaurant.updateOne({ _id: ctx.restaurantId }, { $set: set });
  if (changed.length) await writeAudit(ctx, "settings.smsTexts", `Text messages: ${changed.join(", ")}`);
  return getSmsTexts(ctx);
}

/** The saved campaign (bulk SMS) templates with what they can use, for Restaurant Settings → Text messages. */
export async function listCampaignTemplates(ctx: RequestContext) {
  const restaurant = await Restaurant.findById(ctx.restaurantId).select("name").lean();
  const sample = { ...CAMPAIGN_SAMPLE, restaurant: restaurant?.name || CAMPAIGN_SAMPLE.restaurant };
  const templates = await new SmsRepository(ctx.restaurantId).listTemplates();
  return {
    maxLength: CAMPAIGN_TEXT_MAX,
    placeholders: CAMPAIGN_PLACEHOLDERS,
    sample,
    templates: templates.map((t) => ({ _id: t._id.toString(), name: t.name, message: t.message, updatedAt: t.updatedAt })),
  };
}

function checkCampaign(input: CampaignTemplateInput) {
  const problem = campaignTextProblem(input.message);
  if (problem) throw new HttpError(400, problem);
}

export async function createCampaignTemplate(ctx: RequestContext, input: CampaignTemplateInput) {
  checkCampaign(input);
  const made = await new SmsRepository(ctx.restaurantId).createTemplate(input);
  await writeAudit(ctx, "settings.smsTemplate.create", `Saved the campaign template "${input.name}"`);
  return { _id: made._id.toString(), name: made.name, message: made.message };
}

export async function updateCampaignTemplate(ctx: RequestContext, id: string, input: CampaignTemplateInput) {
  checkCampaign(input);
  const saved = await new SmsRepository(ctx.restaurantId).updateTemplate(id, input);
  if (!saved) throw new HttpError(404, "Template not found");
  await writeAudit(ctx, "settings.smsTemplate.update", `Updated the campaign template "${input.name}"`);
  return { _id: saved._id.toString(), name: saved.name, message: saved.message };
}

export async function deleteCampaignTemplate(ctx: RequestContext, id: string) {
  const gone = await new SmsRepository(ctx.restaurantId).deleteTemplate(id);
  if (!gone) throw new HttpError(404, "Template not found");
  await writeAudit(ctx, "settings.smsTemplate.delete", `Deleted the campaign template "${gone.name}"`);
}

export type { SmsTextKind };
