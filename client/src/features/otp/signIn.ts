import { api } from "../../shared/api/client";
import type { AdminProfile } from "../../lib/adminAuth";

/** What `POST /auth/admin/login` answers when the password was right but a sign-in code is needed next. */
export interface OtpChallenge {
  otpRequired: true;
  username: string;
  challenge: string;
  /** A mobile number is set for the login, so a code can be texted (again). */
  canText?: boolean;
  /** A code was sent just now (texted or on WhatsApp), to the hidden number in `sentTo`. */
  smsSent?: boolean;
  smsFailed?: boolean;
  /** How the code went out: on WhatsApp, as a text, or some of each when the login has several numbers. */
  channel?: "whatsapp" | "sms" | "mixed";
  sentTo?: string;
  /** A code was texted a moment ago: seconds before another can be asked for. */
  waitSeconds?: number;
  /** Nothing was sent because a limit held it back: the wait between codes, the hourly limit for a login, or the restaurant's. */
  throttled?: "wait" | "hourly" | "restaurant";
  /** The wait between codes the owner set: how long "Send me a new code" waits after a send. */
  resendSeconds?: number;
}

export interface AdminSession {
  token: string;
  admin: AdminProfile;
}

export function isOtpChallenge(data: unknown): data is OtpChallenge {
  return !!data && typeof data === "object" && (data as { otpRequired?: unknown }).otpRequired === true;
}

/** The second step: the code someone authorised for this login, sent with the challenge the password step returned. */
export const verifySecondStep = (challenge: string, code: string) =>
  api.post<AdminSession>("/auth/admin/otp", { challenge, code }).then((res) => res.data);

/** Texts a new code to the mobile set for the login that passed the password. Resolves to what to tell the person. */
export const resendSecondStep = (challenge: string) =>
  api
    .post<{ sent: boolean; failed: boolean; sentTo: string; message: string; resendSeconds?: number }>("/auth/admin/otp/resend", {
      challenge,
    })
    .then((res) => res.data);

/** What the second-step screen needs after asking for a new text: what to say, and whether no phone could be reached. */
export interface ResendResult {
  message: string;
  /** No text got through, so the owner's master key may be used. */
  failed: boolean;
  resendSeconds?: number;
}

export const resendNote = async (challenge: string): Promise<ResendResult> => {
  const res = await resendSecondStep(challenge);
  return { message: res.message, failed: res.failed, resendSeconds: res.resendSeconds };
};

export type CodeArea = "cashier" | "captain" | "inventory" | "chef";

/**
 * Signs a cashier, captain, inventory or kitchen login in with a code instead of the password. Typing the owner's
 * master key in place of the code works too, with the `username` it is for (the key names no login).
 */
export const signInWithCode = (code: string, area: CodeArea, keepSignedIn = false, username?: string) =>
  api
    .post<AdminSession | { token: string; chef: { id: string; username: string } }>("/auth/otp/login", {
      code,
      area,
      keepSignedIn,
      ...(username ? { username } : {}),
    })
    .then((res) => res.data);

/** "Send me a code" for a cashier, captain, inventory or kitchen login. The answer is the same for any username. */
export const requestLoginCode = (username: string, area: CodeArea) =>
  api
    .post<{ message: string; resendSeconds?: number }>("/auth/otp/request", { username, area })
    .then((res) => res.data);
