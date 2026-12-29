import { createHmac, randomBytes, randomInt, timingSafeEqual } from "crypto";
import jwt from "jsonwebtoken";

import { HttpError } from "./httpError";

/** A sign-in code is 6 letters and digits. */
export const OTP_LENGTH = 6;

// No 0/O or 1/I (they look alike when read out or written down): 32 characters, so about a billion codes.
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/**
 * The emergency switch: with OTP_DISABLED=1 in the server's settings nobody is asked for a code and no code signs
 * anybody in, so a lost code list can never lock the owner out for good. Remove it again once back in.
 */
export function otpDisabled(): boolean {
  return /^(1|true|yes)$/i.test(process.env.OTP_DISABLED ?? "");
}

export function generateCode(): string {
  let code = "";
  for (let i = 0; i < OTP_LENGTH; i++) code += ALPHABET[randomInt(ALPHABET.length)];
  return code;
}

/** What was typed, made into a code: any case, spaces and dashes ignored. Null when it cannot be a code. */
export function normalizeCode(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const code = input.toUpperCase().replace(/[\s-]/g, "");
  if (code.length !== OTP_LENGTH) return null;
  for (const ch of code) if (!ALPHABET.includes(ch)) return null;
  return code;
}

/** `K7M2QX` shown as `K7M-2QX`. */
export function formatCode(code: string): string {
  return `${code.slice(0, 3)}-${code.slice(3)}`;
}

function secret(): string {
  const value = process.env.JWT_SECRET;
  if (!value) throw new Error("JWT_SECRET is not set");
  return value;
}

/** A keyed hash, so a stored code can be found by what is typed but never read back (and a leaked copy of the table is useless). */
export function hashCode(code: string): string {
  const key = createHmac("sha256", secret()).update("signin-code").digest();
  return createHmac("sha256", key).update(code).digest("hex");
}

// --- The master key ---------------------------------------------------------------------------------------------
// The owner's way past the second step when a text message could not be sent. It is much longer than a code (16
// characters, so about 80 bits), which also keeps the two apart: a typed value of 6 characters is a code, of 16 the key.

export const MASTER_KEY_LENGTH = 16;

export function generateMasterKey(): string {
  let key = "";
  for (let i = 0; i < MASTER_KEY_LENGTH; i++) key += ALPHABET[randomInt(ALPHABET.length)];
  return key;
}

/** What was typed, made into a master key: any case, spaces and dashes ignored. Null when it cannot be one. */
export function normalizeMasterKey(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const key = input.toUpperCase().replace(/[\s-]/g, "");
  if (key.length !== MASTER_KEY_LENGTH) return null;
  for (const ch of key) if (!ALPHABET.includes(ch)) return null;
  return key;
}

/** `ABCD-EFGH-JKLM-NPQR`. */
export function formatMasterKey(key: string): string {
  return key.match(/.{1,4}/g)!.join("-");
}

/** A keyed hash (a different key from the codes'), so the stored value can be compared but never read back. */
export function hashMasterKey(key: string): string {
  const hmacKey = createHmac("sha256", secret()).update("signin-master-key").digest();
  return createHmac("sha256", hmacKey).update(key).digest("hex");
}

export function masterKeyMatches(storedHash: string, typedKey: string): boolean {
  const a = Buffer.from(storedHash, "hex");
  const b = Buffer.from(hashMasterKey(typedKey), "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

// --- The pending second step -----------------------------------------------------------------------------------

const CHALLENGE_SECONDS = 5 * 60;
/** Wrong codes allowed for one pending second step before the person has to start over with the password. */
const MAX_CHALLENGE_ATTEMPTS = 5;

export interface Challenge {
  /** The admin account that passed the password. */
  id: string;
  restaurantId: string;
  /** The sign-in page it came from, so the same access check runs when the session is made. */
  area: string;
  keepSignedIn: boolean;
}

function challengeKey(): string {
  return createHmac("sha256", secret()).update("signin-challenge").digest("hex");
}

/** Proof that the password was right, valid for five minutes and good for nothing but sending a code (audience `otp`: it can never pass `requireAuth`). */
export function signChallenge(data: Challenge): string {
  return jwt.sign({ ...data }, challengeKey(), {
    audience: "otp",
    expiresIn: CHALLENGE_SECONDS,
    jwtid: randomBytes(8).toString("hex"),
  });
}

const attempts = new Map<string, { count: number; until: number }>();

function forgetOldAttempts(now: number) {
  if (attempts.size < 500) return;
  for (const [key, value] of attempts) if (value.until < now) attempts.delete(key);
}

/** Checks the pending second step and counts this try against it; too many wrong codes end it. */
export function openChallenge(token: unknown): { data: Challenge; wrong: () => void } {
  if (typeof token !== "string" || !token) throw new HttpError(400, "Sign in with your password first");
  let payload: (Challenge & { jti?: string; exp?: number }) | undefined;
  try {
    payload = jwt.verify(token, challengeKey(), { audience: "otp" }) as Challenge & { jti?: string; exp?: number };
  } catch {
    throw new HttpError(401, "This sign-in took too long. Please enter your password again.");
  }
  const jti = payload.jti ?? "";
  const now = Date.now();
  forgetOldAttempts(now);
  const used = attempts.get(jti);
  if (used && used.count >= MAX_CHALLENGE_ATTEMPTS) {
    throw new HttpError(401, "Too many wrong codes. Please enter your password again.");
  }
  return {
    data: { id: payload.id, restaurantId: payload.restaurantId, area: payload.area, keepSignedIn: !!payload.keepSignedIn },
    wrong: () => {
      attempts.set(jti, { count: (attempts.get(jti)?.count ?? 0) + 1, until: (payload!.exp ?? 0) * 1000 });
    },
  };
}

// --- Limits on guessing codes ----------------------------------------------------------------------------------
// Kept in memory (per server process), like the sign-in rate limiter. A code is one of about a billion, so these
// only have to make guessing hopeless, not perfect.

const GUARD_WINDOW_MS = 15 * 60 * 1000;
/** Wrong codes allowed at the second step (or the connection page) for one account in 15 minutes. */
const MAX_WRONG_PER_ACCOUNT = 10;
/** Wrong codes allowed on the code-only sign-in for the whole restaurant in 15 minutes, whatever the address. */
const MAX_WRONG_CODE_LOGINS = 30;

class WrongCodeCounter {
  private entries = new Map<string, { count: number; resetAt: number }>();
  constructor(private readonly max: number) {}

  assertOpen(key: string): void {
    const now = Date.now();
    const entry = this.entries.get(key);
    if (entry && entry.resetAt > now && entry.count >= this.max) {
      const minutes = Math.max(1, Math.ceil((entry.resetAt - now) / 60_000));
      throw new HttpError(429, `Too many wrong codes. Please wait ${minutes} minute${minutes === 1 ? "" : "s"} and try again.`);
    }
  }

  note(key: string): void {
    const now = Date.now();
    if (this.entries.size > 1000) for (const [k, v] of this.entries) if (v.resetAt <= now) this.entries.delete(k);
    const entry = this.entries.get(key);
    if (!entry || entry.resetAt <= now) this.entries.set(key, { count: 1, resetAt: now + GUARD_WINDOW_MS });
    else entry.count += 1;
  }

  clear(): void {
    this.entries.clear();
  }
}

const accountWrong = new WrongCodeCounter(MAX_WRONG_PER_ACCOUNT);
const codeLoginWrong = new WrongCodeCounter(MAX_WRONG_CODE_LOGINS);

export const assertSecondStepOpen = (adminId: string) => accountWrong.assertOpen(adminId);
export const noteWrongSecondStep = (adminId: string) => accountWrong.note(adminId);
export const assertCodeLoginOpen = (restaurantId: string) => codeLoginWrong.assertOpen(restaurantId);
export const noteWrongCodeLogin = (restaurantId: string) => codeLoginWrong.note(restaurantId);

// --- Limits on texting codes -----------------------------------------------------------------------------------
// Texting costs money and bothers whoever owns the phone, so asking for codes is limited: one a short while per login,
// a few an hour, and a cap for the whole restaurant. The limits apply whether or not the login exists, so they never
// show which logins have a mobile.

/** How often codes may be texted; the owner can change them (Restaurant Settings → Text messages → Sending limits). */
export interface SendLimits {
  /** Seconds between two sends for one login (or between two test messages). */
  cooldownSeconds: number;
  /** Sends an hour for one login (or test messages an hour for the owner). */
  perLoginPerHour: number;
  /** Text messages an hour for the whole restaurant, codes and tests together. */
  perRestaurantPerHour: number;
}

export const DEFAULT_SEND_LIMITS: SendLimits = { cooldownSeconds: 30, perLoginPerHour: 5, perRestaurantPerHour: 60 };
const HOUR_MS = 60 * 60 * 1000;

const sendTimes = new Map<string, number[]>();

// --- Remembering that a text could not be sent -----------------------------------------------------------------
// The master key works only for a login whose code could not be texted a moment ago (every number was tried and none
// was reached). Kept in memory per server process and forgotten after a quarter of an hour or as soon as a text gets
// through, so a restart or a working gateway always means no master key: it fails closed.

const SMS_FAILURE_MS = 15 * 60 * 1000;
const smsFailures = new Map<string, number>();

export function noteSmsFailed(restaurantId: string, loginKey: string): void {
  const now = Date.now();
  if (smsFailures.size > 500) for (const [k, t] of smsFailures) if (now - t > SMS_FAILURE_MS) smsFailures.delete(k);
  smsFailures.set(`${restaurantId}:${loginKey}`, now);
}

export function noteSmsDelivered(restaurantId: string, loginKey: string): void {
  smsFailures.delete(`${restaurantId}:${loginKey}`);
}

export function smsRecentlyFailed(restaurantId: string, loginKey: string): boolean {
  const at = smsFailures.get(`${restaurantId}:${loginKey}`);
  return at !== undefined && Date.now() - at < SMS_FAILURE_MS;
}

export type SendCheck = { ok: true } | { ok: false; waitSeconds: number; reason: "wait" | "hourly" | "restaurant" };

function recent(key: string, now: number): number[] {
  const list = (sendTimes.get(key) ?? []).filter((t) => now - t < HOUR_MS);
  sendTimes.set(key, list);
  return list;
}

/**
 * Whether another code may be texted for this login (`loginKey`) right now. Nothing is counted until `noteSend`.
 * `messages` is how many text messages the send makes (one for each mobile number of the login): the login is limited
 * by sends, the restaurant by messages.
 */
export function checkSend(
  restaurantId: string,
  loginKey: string,
  messages = 1,
  limits: SendLimits = DEFAULT_SEND_LIMITS
): SendCheck {
  const now = Date.now();
  const cooldownMs = limits.cooldownSeconds * 1000;
  const mine = recent(`login:${restaurantId}:${loginKey}`, now);
  const last = mine[mine.length - 1];
  if (last !== undefined && now - last < cooldownMs) {
    return { ok: false, waitSeconds: Math.ceil((cooldownMs - (now - last)) / 1000), reason: "wait" };
  }
  if (mine.length >= limits.perLoginPerHour) {
    return { ok: false, waitSeconds: Math.max(1, Math.ceil((HOUR_MS - (now - mine[mine.length - limits.perLoginPerHour])) / 1000)), reason: "hourly" };
  }
  const all = recent(`restaurant:${restaurantId}`, now);
  if (all.length > 0 && all.length + messages > limits.perRestaurantPerHour) {
    return { ok: false, waitSeconds: Math.ceil((HOUR_MS - (now - all[0])) / 1000), reason: "restaurant" };
  }
  return { ok: true };
}

export function noteSend(restaurantId: string, loginKey: string, messages = 1): void {
  const now = Date.now();
  recent(`login:${restaurantId}:${loginKey}`, now).push(now);
  const all = recent(`restaurant:${restaurantId}`, now);
  for (let i = 0; i < messages; i++) all.push(now);
  if (sendTimes.size > 2000) for (const k of sendTimes.keys()) if (recent(k, now).length === 0) sendTimes.delete(k);
}

/** Forgets the texts counted so far for one restaurant (the owner's "Clear the counters now"); wrong codes are kept. */
export function clearSendCounters(restaurantId: string): void {
  for (const key of [...sendTimes.keys()]) {
    if (key === `restaurant:${restaurantId}` || key.startsWith(`login:${restaurantId}:`)) sendTimes.delete(key);
  }
}

/** For tests: forget every wrong code and every text counted so far. */
export function resetOtpGuards(): void {
  accountWrong.clear();
  codeLoginWrong.clear();
  attempts.clear();
  sendTimes.clear();
  smsFailures.clear();
}
