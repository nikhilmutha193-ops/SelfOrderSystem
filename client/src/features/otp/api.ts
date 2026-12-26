import { api } from "../../shared/api/client";

export type OtpKind = "admin" | "chef";
/** `two-step`: the code comes after the password (admin portal). `code-login`: a code can sign in instead of the password. */
export type OtpMode = "two-step" | "code-login";

/** A mobile number a login's codes are texted to: whose phone it is and who added it (the authoriser the audit log names). */
export interface OtpContact {
  id: string;
  /** Hidden (`******3210`): the full number is never sent to the browser. */
  mobile: string;
  /** Whose phone it is, as typed ("Ravi, manager"); empty when no name was given. */
  name: string;
  addedByName: string;
  addedAt: string;
}

export interface OtpUser {
  kind: OtpKind;
  id: string;
  username: string;
  isOwner: boolean;
  /** The sign-in page the login belongs to (`admin`, `cashier`, `captain`, `inventory`, or `chef` for a kitchen login). */
  area: "admin" | "cashier" | "captain" | "inventory" | "chef";
  mode: OtpMode;
  /** Codes work for this login: allowed, with at least one mobile number set. */
  enabled: boolean;
  /** Allowed earlier but no number is set, so codes stay off (the login signs in with the password only) until one is added. */
  needsNumber?: boolean;
  /** The numbers codes are texted to (up to `maxMobiles`); codes need at least one. */
  contacts: OtpContact[];
  authorizedByName: string;
  authorizedAt: string | null;
  activeCodes: number;
  /** This is the login that is signed in now. */
  you: boolean;
  /** False for the owner's login when the signed-in login is not the owner. */
  canManage: boolean;
}

/** What Fast2SMS made of a test message. Accepted is not the same as arrived. */
export interface TestSendResult {
  via: "whatsapp" | "sms";
  to: string;
  ok: boolean;
  /** Fast2SMS's own answer when it refused, or what is missing on the server. */
  detail: string;
  /** Fast2SMS's id for the message it took (empty when it refused): look it up in the Fast2SMS delivery report. */
  requestId?: string;
}

export interface OtpUsers {
  users: OtpUser[];
  /** The server has `OTP_DISABLED` set: nobody is asked for a code and no code signs anyone in. */
  serverSwitchedOff: boolean;
  maxActiveCodes: number;
  /** How many mobile numbers one login can have. */
  maxMobiles: number;
  /** The server can send text messages (the SMS key is set). Without it mobile numbers are kept but nothing is sent. */
  smsConfigured: boolean;
  /** The WhatsApp OTP template id is set too (`FAST2SMS_OTP_ID`): codes go out on WhatsApp first, and as a text when that fails. */
  whatsappConfigured: boolean;
}

export interface NewCode {
  id: string;
  /** Six characters, shown once. */
  code: string;
  /** `K7M-2QX`. */
  display: string;
  expiresAt: string;
}

export interface IssuedCodes {
  user: OtpUser;
  validMinutes: number;
  codes: NewCode[];
}

export interface CodeRecord {
  id: string;
  purpose: "login" | "two-step";
  issuedByName: string;
  selfIssued: boolean;
  issuedAt: string;
  /** `sms`: texted to one of the login's numbers (`sentTo`, for `sentToName`), authorised by whoever added that number. */
  channel: "manual" | "sms";
  sentTo: string;
  sentToName: string;
  expiresAt: string;
  usedAt: string | null;
  revokedAt: string | null;
  revokedByName: string;
  status: "used" | "revoked" | "expired" | "active";
}

/** The owner's master key: a bypass of the second step. The key itself is never returned again. */
export interface MasterKeyStatus {
  exists: boolean;
  /** `...NPQR`: the last characters, to tell which key is the current one. */
  hint: string;
  /** False: the key works at the second step at any time. True: only for a login whose text could not be sent. */
  onlyWhenTextFails: boolean;
  createdByName: string;
  createdAt: string | null;
  lastUsedAt: string | null;
  lastUsedByName: string;
  useCount: number;
}

/** The owner's Fast2SMS settings: where the key in use comes from, never the key itself. */
export interface SmsSettings {
  /** Which key sends texts: saved here ("admin"), the server's FAST2SMS_API_KEY ("env"), or none. */
  source: "admin" | "env" | "none";
  otpIdSource: "admin" | "env" | "none";
  savedKey: boolean;
  keyLast4: string;
  otpId: string;
  serverKeySet: boolean;
  serverOtpIdSet: boolean;
  updatedByName: string;
  updatedAt: string | null;
  /** The sending limits in force, the defaults and what each may be set to. */
  limits: SmsLimits;
  defaultLimits: SmsLimits;
  limitRanges: Record<keyof SmsLimits, { min: number; max: number }>;
}

/** How often codes and test messages may be sent (owner's Sending limits). */
export interface SmsLimits {
  codeWaitSeconds: number;
  codesPerHour: number;
  restaurantPerHour: number;
  testWaitSeconds: number;
  testsPerHour: number;
}

export interface SmsSaveResult extends SmsSettings {
  /** What Fast2SMS's balance check said about a new key (null when the key was not changed). */
  check: { ok: boolean; balance?: string; detail: string } | null;
}

export const otpApi = {
  smsSettings: () => api.get<SmsSettings>("/otp/sms-settings").then((res) => res.data),
  saveSmsSettings: (body: { apiKey?: string; otpId?: string }) =>
    api.put<SmsSaveResult>("/otp/sms-settings", body).then((res) => res.data),
  removeSmsSettings: () => api.delete<SmsSettings>("/otp/sms-settings").then((res) => res.data),
  saveSmsLimits: (limits: Partial<SmsLimits>) => api.put<SmsSettings>("/otp/sms-limits", limits).then((res) => res.data),
  resetSmsLimits: () => api.delete<SmsSettings>("/otp/sms-limits").then((res) => res.data),
  clearSmsCounters: () =>
    api.post<{ message: string }>("/otp/sms-limits/clear-counters").then((res) => res.data),
  users: () => api.get<OtpUsers>("/otp/users").then((res) => res.data),
  /** The owner's test message: one WhatsApp message or text to a number, with what Fast2SMS answered. */
  testSend: (mobile: string, via: "whatsapp" | "sms") =>
    api.post<TestSendResult>("/otp/test-send", { mobile, via }).then((res) => res.data),
  setEnabled: (kind: OtpKind, id: string, enabled: boolean, number?: { mobile: string; name?: string }) =>
    api
      .put<{ user: OtpUser; codes: NewCode[] }>(`/otp/users/${kind}/${id}/enabled`, {
        enabled,
        ...(number?.mobile.trim() ? { mobile: number.mobile, ...(number.name?.trim() ? { name: number.name } : {}) } : {}),
      })
      .then((res) => res.data),
  /** Adds a number the login's codes are texted to; the signed-in person is recorded as the one who authorised it. */
  addMobile: (kind: OtpKind, id: string, body: { mobile: string; name?: string }) =>
    api.post<{ user: OtpUser }>(`/otp/users/${kind}/${id}/mobiles`, body).then((res) => res.data),
  removeMobile: (kind: OtpKind, id: string, contactId: string) =>
    api.delete<{ user: OtpUser }>(`/otp/users/${kind}/${id}/mobiles/${contactId}`).then((res) => res.data),
  issue: (kind: OtpKind, id: string, body: { validMinutes?: number; count: number }) =>
    api.post<IssuedCodes>(`/otp/users/${kind}/${id}/codes`, body).then((res) => res.data),
  codes: (kind: OtpKind, id: string) =>
    api.get<{ codes: CodeRecord[] }>(`/otp/users/${kind}/${id}/codes`).then((res) => res.data.codes),
  masterKey: () => api.get<{ masterKey: MasterKeyStatus }>("/otp/master-key").then((res) => res.data.masterKey),
  /** Makes the key (or a new one: the old one stops working). `key` is shown once. */
  makeMasterKey: () =>
    api.post<{ key: string; masterKey: MasterKeyStatus }>("/otp/master-key").then((res) => res.data),
  /** Chooses whether the master key works at any time or only when a text could not be sent. */
  setMasterKeyScope: (onlyWhenTextFails: boolean) =>
    api.put<{ masterKey: MasterKeyStatus }>("/otp/master-key", { onlyWhenTextFails }).then((res) => res.data),
  removeMasterKey: () => api.delete<{ masterKey: MasterKeyStatus }>("/otp/master-key").then((res) => res.data),
  revoke: (codeId: string) => api.delete<{ message: string }>(`/otp/codes/${codeId}`).then((res) => res.data),
};
