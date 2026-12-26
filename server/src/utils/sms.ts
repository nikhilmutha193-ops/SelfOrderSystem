import SmsConfig from "../models/SmsConfig";
import { describeError, logger } from "./logger";
import { openSecret } from "./secretBox";

/** Where the Fast2SMS settings in use come from: saved in the admin, the server's .env, or nowhere. */
export type SmsKeySource = "admin" | "env" | "none";

export interface SmsKeys {
  apiKey: string;
  otpId: string;
  source: SmsKeySource;
  otpIdSource: SmsKeySource;
}

const KEY_CACHE_MS = 30_000;
const savedCache = new Map<string, { at: number; saved: { apiKey: string; otpId: string } | null }>();

/** Forget the cached settings (after the owner saves or removes them). */
export function clearSmsKeyCache(): void {
  savedCache.clear();
}

async function savedKeys(restaurantId: string): Promise<{ apiKey: string; otpId: string } | null> {
  const hit = savedCache.get(restaurantId);
  if (hit && Date.now() - hit.at < KEY_CACHE_MS) return hit.saved;
  let saved: { apiKey: string; otpId: string } | null = null;
  try {
    const config = await SmsConfig.findOne({ restaurantId }).lean();
    if (config) saved = { apiKey: (config.apiKeyEnc && openSecret(config.apiKeyEnc)) || "", otpId: config.otpId || "" };
  } catch (err) {
    logger.error("sms: reading the saved settings failed", describeError(err));
  }
  savedCache.set(restaurantId, { at: Date.now(), saved });
  return saved;
}

/**
 * The Fast2SMS key and WhatsApp OTP template id to use: what the owner saved in the admin for this restaurant (cached
 * for 30 s), else the server's FAST2SMS_API_KEY / FAST2SMS_OTP_ID. Each value falls back on its own.
 */
export async function smsKeys(restaurantId?: string): Promise<SmsKeys> {
  const saved = restaurantId ? await savedKeys(restaurantId) : null;
  const envKey = (process.env.FAST2SMS_API_KEY ?? "").trim();
  const envOtp = (process.env.FAST2SMS_OTP_ID ?? "").trim();
  return {
    apiKey: saved?.apiKey || envKey,
    otpId: saved?.otpId || envOtp,
    source: saved?.apiKey ? "admin" : envKey ? "env" : "none",
    otpIdSource: saved?.otpId ? "admin" : envOtp ? "env" : "none",
  };
}

const NO_KEY =
  "No Fast2SMS API key is saved (Restaurant Settings → Text messages) or set on the server (FAST2SMS_API_KEY).";

/**
 * Checks a Fast2SMS key without sending anything: Fast2SMS's wallet balance call (`POST /dev/wallet`, key in the
 * Authorization header). `rejected` only when Fast2SMS clearly refused the key; a network problem is not a verdict.
 */
export async function checkFast2smsKey(
  apiKey: string
): Promise<{ ok: boolean; rejected: boolean; balance?: string; detail: string }> {
  try {
    const res = await fetch("https://www.fast2sms.com/dev/wallet", {
      method: "POST",
      headers: { authorization: apiKey, accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
    });
    const body = (await res.json().catch(() => null)) as
      | { return?: unknown; wallet?: unknown; message?: unknown; status_code?: unknown }
      | null;
    if (res.ok && (body?.return === true || body?.return === "true")) {
      return { ok: true, rejected: false, balance: body.wallet == null ? undefined : String(body.wallet), detail: "" };
    }
    const code = Number(body?.status_code);
    const rejected = res.status === 401 || res.status === 403 || (code >= 412 && code <= 433);
    return { ok: false, rejected, detail: whatTheyAnswered(res.status, body) };
  } catch (err) {
    logger.error("sms: checking the Fast2SMS key failed", describeError(err));
    return { ok: false, rejected: false, detail: "Fast2SMS could not be reached from this server to check the key." };
  }
}

/** What a send came to: whether Fast2SMS took it, and in words why not when it did not (the owner's test button shows this). */
export interface SendOutcome {
  ok: boolean;
  /** Fast2SMS's own answer when it refused ("Invalid OTP ID"), or what is missing on this server. Empty when it went through. */
  detail: string;
  /** Fast2SMS's id for a message it took: how the owner finds it in the delivery report when it was accepted but never arrived. */
  requestId?: string;
}

/** The request id out of a Fast2SMS answer, when it gave one. */
const requestIdOf = (body: { request_id?: unknown } | null): string | undefined =>
  typeof body?.request_id === "string" && body.request_id ? body.request_id.slice(0, 60) : undefined;

/** A bare 10-digit Indian mobile: Fast2SMS wants no "91" prefix. */
const tenDigits = (phone: string) => (phone.length === 12 && phone.startsWith("91") ? phone.slice(2) : phone);

/**
 * What Fast2SMS's documented error codes (its "error code list") mean for the person who owns the account, so the owner's
 * test message says what to fix and not only what Fast2SMS said. 400 and 401 are left out on purpose: the WhatsApp OTP
 * API uses them for "Invalid OTP ID" and "Invalid Authorization key", which already say it.
 */
const FAST2SMS_ADVICE: Record<number, string> = {
  412: "the API key is wrong: check the key in Restaurant Settings → Text messages",
  413: "the API key is disabled in the Fast2SMS panel",
  414: "this server's IP address is blocked by Fast2SMS",
  415: "the Fast2SMS account is disabled or blocked",
  416: "the Fast2SMS wallet balance is too low: recharge it",
  427: "this number is on Fast2SMS's Do Not Disturb list",
  428: "Quick SMS API access is switched off for this Fast2SMS account: ask Fast2SMS to turn it on",
  430: "the API key was revoked in the Fast2SMS panel",
  431: "the API key has expired",
  432: "this server's IP address is not on the API key's allowed list",
  433: "the API key has no permission for this API",
  995: "Fast2SMS blocks repeated messages to one number: wait a few minutes",
  996: "finish the website verification in the Fast2SMS panel first",
  998: "this route is blocked for the Fast2SMS account: ask Fast2SMS to open it",
  999: "Fast2SMS needs one recharge of 100 rupees or more before its API can be used",
};

/** What Fast2SMS said in words (and what to do about it, for the codes it documents), kept short enough for a screen. */
function whatTheyAnswered(status: number, body: { message?: unknown; status_code?: unknown } | null): string {
  const message = typeof body?.message === "string" ? body.message : Array.isArray(body?.message) ? body.message.join(" ") : "";
  const code = typeof body?.status_code === "number" ? body.status_code : Number(body?.status_code);
  const advice = FAST2SMS_ADVICE[code];
  const said = message || `Fast2SMS answered with status ${status}`;
  return (advice ? `${said} (${advice})` : said).slice(0, 240);
}

const BULK_URL = "https://www.fast2sms.com/dev/bulkV2";

/**
 * One call to Fast2SMS's `/dev/bulkV2`, made the way its documentation describes it for the Quick SMS route:
 * a GET with the parameters in the query string and the API key in the `Authorization` header (no prefix). Never throws.
 * The message is never logged: it holds a sign-in code.
 */
async function callBulk(apiKey: string, params: Record<string, string>, numbers: string, what: string): Promise<SendOutcome> {
  try {
    const url = `${BULK_URL}?${new URLSearchParams({ ...params, numbers }).toString()}`;
    const res = await fetch(url, { method: "GET", headers: { authorization: apiKey, accept: "application/json" } });
    const body = (await res.json().catch(() => null)) as { return?: boolean; message?: unknown; request_id?: unknown } | null;
    if (!res.ok || body?.return === false) {
      logger.error(`${what} send failed`, { numbers, status: res.status, body });
      return { ok: false, detail: whatTheyAnswered(res.status, body) };
    }
    logger.info(`${what} sent`, { numbers, requestId: requestIdOf(body) });
    return { ok: true, detail: "", requestId: requestIdOf(body) };
  } catch (err) {
    logger.error(`${what} send threw`, describeError(err));
    return { ok: false, detail: "Fast2SMS could not be reached from this server." };
  }
}

/**
 * Fast2SMS's "quick SMS" route (`route=q`, free text, no DLT template of our own). India-only: `numbers` is a bare
 * 10-digit mobile, no "91" prefix. Fast2SMS only opens its API to an account after one recharge of 100 rupees or more, and
 * can refuse for other reasons (Quick SMS access switched off, route blocked, a blocked IP, a number on its Do Not
 * Disturb list...); `whatTheyAnswered` turns its error codes into advice.
 *
 * Silently no-ops (with a log line) when FAST2SMS_API_KEY isn't configured, so callers never need
 * to check whether SMS is turned on, and never throws, so a failed or unconfigured send never
 * breaks the request that triggered it - same "best effort" contract as writeAudit and the event
 * handlers in core/events.ts. Returns whether the message was actually sent, for callers (like a
 * bulk campaign) that want to report how many of N recipients were reached.
 */
export async function trySendSms(phone: string, message: string, restaurantId?: string): Promise<SendOutcome> {
  const { apiKey } = await smsKeys(restaurantId);
  if (!apiKey) {
    // "info", not "debug" - production runs at "info" by default, and a silent skip here looks
    // identical to a silent success unless this is visible in the normal log output.
    logger.info("sms not sent - no Fast2SMS API key is saved or configured");
    return { ok: false, detail: NO_KEY };
  }
  return callBulk(apiKey, { route: "q", message }, tenDigits(phone), "sms");
}

export async function sendSms(phone: string, message: string, restaurantId?: string): Promise<boolean> {
  return (await trySendSms(phone, message, restaurantId)).ok;
}

/**
 * Whether sign-in codes can go out on WhatsApp: the Fast2SMS key and the id of the approved WhatsApp OTP template
 * (`otp_id`, from Fast2SMS → OTP → Smart OTP, `FAST2SMS_OTP_ID`) are both set.
 */
export async function whatsappOtpConfigured(restaurantId?: string): Promise<boolean> {
  const { apiKey, otpId } = await smsKeys(restaurantId);
  return Boolean(apiKey && otpId);
}

/**
 * Sends `code` as a WhatsApp OTP through Fast2SMS's OTP API (`POST /dev/otp/send`). Fast2SMS fills the code into the
 * approved authentication template (Meta fixes the wording: the code, a security line and a copy button), so the text
 * is not ours to write. We send our own code (`otp`) because the sign-in codes are made, hashed and checked here;
 * Fast2SMS's own verify endpoint is not used. India-only, like the text route. Never throws.
 */
export async function sendWhatsappOtp(
  phone: string,
  code: string,
  expiryMinutes: number,
  restaurantId?: string
): Promise<SendOutcome> {
  const { apiKey, otpId } = await smsKeys(restaurantId);
  if (!apiKey) {
    logger.info("whatsapp otp not sent - no Fast2SMS API key is saved or configured");
    return { ok: false, detail: NO_KEY };
  }
  if (!otpId) {
    logger.info("whatsapp otp not sent - no WhatsApp OTP id is saved or configured");
    return {
      ok: false,
      detail: "No WhatsApp OTP ID (the WhatsApp OTP template id from Fast2SMS) is saved in Restaurant Settings → Text messages or set on the server (FAST2SMS_OTP_ID).",
    };
  }
  const mobile = tenDigits(phone);
  try {
    const res = await fetch("https://www.fast2sms.com/dev/otp/send", {
      method: "POST",
      headers: { authorization: apiKey, "Content-Type": "application/json", accept: "application/json" },
      body: JSON.stringify({ mobile, otp_id: otpId, otp: code, otp_expiry: expiryMinutes }),
    });
    const body = (await res.json().catch(() => null)) as { return?: boolean; message?: unknown; request_id?: string } | null;
    if (!res.ok || body?.return !== true) {
      logger.error("whatsapp otp send failed", { mobile, status: res.status, body });
      return { ok: false, detail: whatTheyAnswered(res.status, body) };
    }
    logger.info("whatsapp otp sent", { mobile, requestId: body.request_id });
    return { ok: true, detail: "", requestId: requestIdOf(body) };
  } catch (err) {
    logger.error("whatsapp otp send threw", describeError(err));
    return { ok: false, detail: "Fast2SMS could not be reached from this server." };
  }
}
