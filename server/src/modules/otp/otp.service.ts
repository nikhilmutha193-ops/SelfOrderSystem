import { Types } from "mongoose";

import { RequestContext } from "../../core/context";
import { IAdmin, LoginArea } from "../../models/Admin";
import { IChef } from "../../models/Chef";
import { IOtpContact } from "../../models/OtpContact";
import { IOtpMasterKey } from "../../models/OtpMasterKey";
import Restaurant from "../../models/Restaurant";
import { ISignInCode, SignInCodeKind, SignInCodePurpose } from "../../models/SignInCode";
import { writeAudit, writeAuditAs } from "../../utils/audit";
import { resolveZone } from "../../utils/businessDay";
import { HttpError } from "../../utils/httpError";
import {
  checkSend,
  clearSendCounters,
  formatCode,
  formatMasterKey,
  generateCode,
  generateMasterKey,
  hashCode,
  hashMasterKey,
  masterKeyMatches,
  noteSend,
  noteSmsDelivered,
  noteSmsFailed,
  normalizeCode,
  normalizeMasterKey,
  otpDisabled,
  smsRecentlyFailed,
} from "../../utils/otp";
import { customerPhone } from "../../utils/phone";
import SmsConfig from "../../models/SmsConfig";
import { sealSecret } from "../../utils/secretBox";
import { renderSms, smsTextFor } from "../../utils/smsTexts";
import { checkFast2smsKey, clearSmsKeyCache, sendWhatsappOtp, smsKeys, trySendSms, whatsappOtpConfigured } from "../../utils/sms";
import {
  clearSmsLimitsCache,
  codeSendLimits,
  DEFAULT_SMS_LIMITS,
  SMS_LIMIT_RANGES,
  SmsLimits,
  smsLimitsFor,
  testSendLimits,
} from "./otp.limits";
import type { IssueInput, MobileParams, TargetParams } from "./otp.schema";
import { OtpRepository } from "./otp.repository";

/**
 * Sign-in codes (OTP). Someone who may authorise sign-ins (Admin Users access) allows codes for a login and issues each
 * code for one login. What a code does depends on the login:
 *  - an admin-portal login (and the owner): the code is the **second step** after the password (`two-step`);
 *  - a cashier, captain, inventory or kitchen login: the code signs it in **instead of the password** (`login`).
 * Every code is different and kept (hashed) with who issued it, and every issue and every use is in the audit log.
 */

/** How many unused codes one login may hold at a time. */
export const MAX_ACTIVE_CODES = 10;
const DEFAULT_LOGIN_MINUTES = 60;
const DEFAULT_TWO_STEP_MINUTES = 24 * 60;
/** A code that is texted is short-lived: it is asked for at the moment of signing in. */
export const SMS_CODE_MINUTES = 10;
/** How many mobile numbers one login can have: one for each person who authorises its sign-ins. */
export const MAX_MOBILES = 5;

/** What an authoriser is told when they try to allow codes for a login with no mobile number. */
export const NEEDS_NUMBER = "Enter a mobile number to text the sign-in codes to. Sign-in codes need at least one number.";

export type OtpMode = "two-step" | "code-login";

type Target =
  | { kind: "admin"; doc: IAdmin & { save(): Promise<unknown> } }
  | { kind: "chef"; doc: IChef & { save(): Promise<unknown> } };

/**
 * Whether sign-in codes work for a login at all: an authoriser allowed them **and at least one mobile number is set**
 * for the codes to be texted to. With no number the codes are off: nobody is asked for one, a code cannot sign in, and
 * none can be issued. (Logins saved before this rule that have codes on but no number are treated the same way, so the
 * password alone signs them in until a number is added.)
 */
export function codesAreOn(doc: { otpEnabled?: boolean; otpContacts?: IOtpContact[] }): boolean {
  return doc.otpEnabled === true && (doc.otpContacts ?? []).length > 0;
}

/**
 * Whether this admin must give a code after the password: it belongs to the admin portal (the owner included), an
 * authoriser allowed sign-in codes for it and a mobile number is set (`codesAreOn`). Other logins use a code as an
 * alternative to the password, never as a second step. `OTP_DISABLED` switches it off server-wide (the way back in if
 * the codes are lost).
 */
export function requiresTwoStep(admin: IAdmin): boolean {
  return !otpDisabled() && codesAreOn(admin) && (admin.loginArea ?? "admin") === "admin";
}

export function modeOf(kind: SignInCodeKind, area?: LoginArea): OtpMode {
  if (kind === "chef") return "code-login";
  return (area ?? "admin") === "admin" ? "two-step" : "code-login";
}

function purposeOf(mode: OtpMode): SignInCodePurpose {
  return mode === "two-step" ? "two-step" : "login";
}

/** `******3210`: enough to tell a number apart without showing it. */
export function maskMobile(phone: string | null | undefined): string {
  const digits = (phone ?? "").replace(/\D/g, "");
  return digits ? `******${digits.slice(-4)}` : "";
}

/** The mobile an authoriser typed, as 12 digits starting 91. 400 when it is not a mobile number. */
function parseMobile(text: string): string {
  const phone = customerPhone(text);
  if (!phone || phone.length !== 12 || !phone.startsWith("91")) {
    throw new HttpError(400, "Enter a valid 10-digit mobile number");
  }
  return phone;
}

function isDuplicate(err: unknown): boolean {
  return (err as { code?: number }).code === 11000;
}

function describeMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"}`;
  if (minutes < 24 * 60) {
    const hours = Math.round((minutes / 60) * 10) / 10;
    return `${hours} hour${hours === 1 ? "" : "s"}`;
  }
  const days = Math.round((minutes / (24 * 60)) * 10) / 10;
  return `${days} day${days === 1 ? "" : "s"}`;
}

async function zoneOf(restaurantId: string): Promise<string> {
  const restaurant = await Restaurant.findById(restaurantId).select("timezone");
  return resolveZone(restaurant?.timezone);
}

/** `22 Dec, 2:05 pm` in the restaurant's time, for the audit log's sentences. */
async function whenText(restaurantId: string, at: Date): Promise<string> {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: await zoneOf(restaurantId),
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(at);
}

async function loadTarget(repo: OtpRepository, params: TargetParams): Promise<Target> {
  if (params.kind === "admin") {
    const doc = await repo.findAdmin(params.id);
    if (!doc) throw new HttpError(404, "Login not found");
    return { kind: "admin", doc };
  }
  const doc = await repo.findChef(params.id);
  if (!doc) throw new HttpError(404, "Chef not found");
  return { kind: "chef", doc };
}

async function issuerOf(ctx: RequestContext, repo: OtpRepository): Promise<IAdmin> {
  const admin = ctx.admin ?? (await repo.findAdmin(ctx.auth.id));
  if (!admin) throw new HttpError(401, "Admin account no longer exists");
  return admin;
}

/** The owner's codes are the owner's to manage: another admin with Admin Users access must not be able to sign in as them. */
function assertMayManage(issuer: IAdmin, target: Target) {
  if (target.kind === "admin" && target.doc.isOwner && !issuer.isOwner) {
    throw new HttpError(403, "Only the owner can manage the owner's sign-in codes");
  }
}

function modeOfTarget(target: Target): OtpMode {
  return target.kind === "admin" ? modeOf("admin", target.doc.loginArea) : modeOf("chef");
}

function contactsOf(doc: { otpContacts?: IOtpContact[] }): IOtpContact[] {
  return doc.otpContacts ?? [];
}

/** `******3210 (Ravi)`: a number as the audit log and the sign-in pages name it. */
function describeContact(c: Pick<IOtpContact, "mobile" | "name">): string {
  return `${maskMobile(c.mobile)}${c.name ? ` (${c.name})` : ""}`;
}

function maskList(contacts: IOtpContact[]): string {
  return contacts.map((c) => maskMobile(c.mobile)).join(", ");
}

function rowOf(ctx: RequestContext, issuer: IAdmin, target: Target, active: number) {
  const doc = target.doc;
  const owner = target.kind === "admin" && target.doc.isOwner;
  return {
    kind: target.kind,
    id: doc._id.toString(),
    username: doc.username,
    isOwner: owner,
    area: target.kind === "admin" ? (target.doc.loginArea ?? "admin") : ("chef" as const),
    mode: modeOfTarget(target),
    /** Codes work for this login: allowed and a number set (`codesAreOn`). */
    enabled: codesAreOn(doc),
    /** Allowed before the rule that codes need a number, and still has none: codes stay off until a number is added. */
    needsNumber: doc.otpEnabled === true && contactsOf(doc).length === 0,
    /** The numbers codes are texted to, hidden (`******3210`), each with whose phone it is and who added it. Never empty while codes are on: they need a number. */
    contacts: contactsOf(doc).map((c) => ({
      id: c._id.toString(),
      mobile: maskMobile(c.mobile),
      name: c.name ?? "",
      addedByName: c.addedByName,
      addedAt: c.addedAt,
    })),
    authorizedByName: doc.otpAuthorizedByName ?? "",
    authorizedAt: doc.otpAuthorizedAt ?? null,
    activeCodes: active,
    you: target.kind === "admin" && doc._id.toString() === ctx.auth.id,
    canManage: !(owner && !issuer.isOwner),
  };
}

/** Every login with its code settings: who may sign in with codes and who authorised it. */
export async function listUsers(ctx: RequestContext) {
  const repo = new OtpRepository(ctx.restaurantId);
  const [issuer, admins, chefs, counts] = await Promise.all([
    issuerOf(ctx, repo),
    repo.listAdmins(),
    repo.listChefs(),
    repo.activeCounts(),
  ]);
  const users = [
    ...admins.map((doc) => ({ kind: "admin" as const, doc })),
    ...chefs.map((doc) => ({ kind: "chef" as const, doc })),
  ].map((target) => rowOf(ctx, issuer, target as Target, counts.get(target.doc._id.toString()) ?? 0));
  return {
    users,
    serverSwitchedOff: otpDisabled(),
    maxActiveCodes: MAX_ACTIVE_CODES,
    maxMobiles: MAX_MOBILES,
    /** Texting needs a Fast2SMS key (saved in Restaurant Settings → Text messages, or FAST2SMS_API_KEY); without it nothing is sent. */
    smsConfigured: Boolean((await smsKeys(ctx.restaurantId)).apiKey),
    /** With the WhatsApp OTP id set too, codes go out on WhatsApp first and as a text when that fails. */
    whatsappConfigured: await whatsappOtpConfigured(ctx.restaurantId),
  };
}

function statusOf(code: ISignInCode, now: Date): "used" | "revoked" | "expired" | "active" {
  if (code.usedAt) return "used";
  if (code.revokedAt) return "revoked";
  if (code.expiresAt <= now) return "expired";
  return "active";
}

/** The codes made for one login, newest first. The codes themselves are never kept, so only who/when/status show. */
export async function listCodes(ctx: RequestContext, params: TargetParams) {
  const repo = new OtpRepository(ctx.restaurantId);
  const [issuer, target] = await Promise.all([issuerOf(ctx, repo), loadTarget(repo, params)]);
  assertMayManage(issuer, target);
  const now = new Date();
  const codes = await repo.listCodes(target.kind, target.doc._id, 40);
  return {
    codes: codes.map((c) => ({
      id: c._id.toString(),
      purpose: c.purpose,
      issuedByName: c.issuedByName,
      selfIssued: c.selfIssued,
      issuedAt: c.createdAt,
      channel: c.channel ?? "manual",
      sentTo: c.sentTo ?? "",
      sentToName: c.sentToName ?? "",
      expiresAt: c.expiresAt,
      usedAt: c.usedAt ?? null,
      revokedAt: c.revokedAt ?? null,
      revokedByName: c.revokedByName ?? "",
      status: statusOf(c, now),
    })),
  };
}

interface NewCode {
  id: string;
  code: string;
  display: string;
  expiresAt: Date;
}

async function makeCodes(
  ctx: RequestContext,
  repo: OtpRepository,
  issuer: IAdmin,
  target: Target,
  input: IssueInput
): Promise<{ codes: NewCode[]; validMinutes: number }> {
  if (!codesAreOn(target.doc)) {
    throw new HttpError(
      409,
      target.doc.otpEnabled === true
        ? `${target.doc.username} has no mobile number, so sign-in codes are off. Add a mobile number first.`
        : `Sign-in codes are not allowed for ${target.doc.username} yet. Turn them on first.`
    );
  }
  const mode = modeOfTarget(target);
  const validMinutes = input.validMinutes ?? (mode === "two-step" ? DEFAULT_TWO_STEP_MINUTES : DEFAULT_LOGIN_MINUTES);
  const active = await repo.countActive(target.kind, target.doc._id);
  if (active + input.count > MAX_ACTIVE_CODES) {
    throw new HttpError(
      409,
      `${target.doc.username} already has ${active} unused code${active === 1 ? "" : "s"}; at most ${MAX_ACTIVE_CODES} can be unused at once. Revoke some first.`
    );
  }
  const now = new Date();
  const expiresAt = new Date(now.getTime() + validMinutes * 60_000);
  const selfIssued = target.kind === "admin" && target.doc._id.equals(issuer._id);
  const codes: NewCode[] = [];
  for (let i = 0; i < input.count; i++) {
    let made: NewCode | null = null;
    // A second login can never hold the same code (unique index), so a clash is only retried with another one.
    for (let attempt = 0; attempt < 8 && !made; attempt++) {
      const code = generateCode();
      try {
        const doc = await repo.createCode({
          targetKind: target.kind,
          targetId: target.doc._id,
          targetName: target.doc.username,
          purpose: purposeOf(mode),
          codeHash: hashCode(code),
          issuedById: issuer._id,
          issuedByName: issuer.username,
          selfIssued,
          expiresAt,
          usedAt: null,
          revokedAt: null,
          revokedByName: "",
        });
        made = { id: doc._id.toString(), code, display: formatCode(code), expiresAt };
      } catch (err) {
        if (!isDuplicate(err)) throw err;
      }
    }
    if (!made) throw new HttpError(500, "Could not make a new code. Please try again.");
    codes.push(made);
  }
  const what = mode === "two-step" ? "the second step after the password" : "signing in without the password";
  await writeAudit(
    ctx,
    "auth.otp.issue",
    `Issued ${input.count} sign-in code${input.count === 1 ? "" : "s"} for ${
      selfIssued ? "themselves" : target.doc.username
    } (${what}), valid for ${describeMinutes(validMinutes)}`
  );
  return { codes, validMinutes };
}

/** Makes one or more codes for a login. They are returned now and never again. */
export async function issueCodes(ctx: RequestContext, params: TargetParams, input: IssueInput) {
  const repo = new OtpRepository(ctx.restaurantId);
  const [issuer, target] = await Promise.all([issuerOf(ctx, repo), loadTarget(repo, params)]);
  assertMayManage(issuer, target);
  const { codes, validMinutes } = await makeCodes(ctx, repo, issuer, target, input);
  const active = await repo.countActive(target.kind, target.doc._id);
  return {
    user: rowOf(ctx, issuer, target, active),
    validMinutes,
    codes,
  };
}

/**
 * Adds a mobile number to a login (not saved yet) and records who added it: that person is who the audit log names when
 * a code texted to this number is used. With `strict` off a number that is already listed is left alone (null).
 */
function pushContact(issuer: IAdmin, doc: Target["doc"], mobile: string, name: string, strict: boolean): IOtpContact | null {
  const list = contactsOf(doc);
  if (list.some((c) => c.mobile === mobile)) {
    if (strict) throw new HttpError(409, `${maskMobile(mobile)} is already one of the numbers for ${doc.username}.`);
    return null;
  }
  if (list.length >= MAX_MOBILES) {
    throw new HttpError(
      409,
      `${doc.username} already has ${MAX_MOBILES} mobile numbers, the most there can be. Remove one first.`
    );
  }
  const contact: IOtpContact = {
    _id: new Types.ObjectId(),
    mobile,
    name: name.trim(),
    addedById: issuer._id,
    addedByName: issuer.username,
    addedAt: new Date(),
  };
  doc.otpContacts = [...list, contact];
  return contact;
}

/**
 * Allows or stops sign-in codes for one login, and records who authorised it. Turning it off revokes the codes still
 * unused. When a login turns on the second step for itself it is given a first code at once (valid a day), so it can
 * never lock itself out by signing out before it has one. A first mobile number can be given with it.
 */
export async function setEnabled(
  ctx: RequestContext,
  params: TargetParams,
  enabled: boolean,
  mobile?: string,
  name?: string
) {
  const repo = new OtpRepository(ctx.restaurantId);
  const [issuer, target] = await Promise.all([issuerOf(ctx, repo), loadTarget(repo, params)]);
  assertMayManage(issuer, target);
  const mode = modeOfTarget(target);
  const doc = target.doc;
  // Checked before anything changes, so a mistyped number leaves the login as it was.
  const newMobile = enabled && mobile?.trim() ? parseMobile(mobile) : undefined;
  // Codes are texted, so a login with no number cannot have them on.
  if (enabled && newMobile === undefined && contactsOf(doc).length === 0) throw new HttpError(400, NEEDS_NUMBER);

  let added: IOtpContact | null = null;
  if (enabled === (doc.otpEnabled === true)) {
    // Already allowed (for example before codes needed a number): adding the number is what turns them on.
    if (newMobile !== undefined) added = pushContact(issuer, doc, newMobile, name ?? "", false);
    if (added) {
      await doc.save();
      await auditAdded(ctx, doc.username, added);
    }
    return { user: rowOf(ctx, issuer, target, await repo.countActive(target.kind, doc._id)), codes: [] as NewCode[] };
  }

  let codes: NewCode[] = [];
  if (enabled) {
    doc.otpEnabled = true;
    doc.otpAuthorizedById = issuer._id;
    doc.otpAuthorizedByName = issuer.username;
    doc.otpAuthorizedAt = new Date();
    if (newMobile !== undefined) added = pushContact(issuer, doc, newMobile, name ?? "", false);
    await doc.save();
    const self = target.kind === "admin" && doc._id.equals(issuer._id);
    const numbers = contactsOf(doc);
    await writeAudit(
      ctx,
      "auth.otp.enable",
      `Allowed sign-in codes for ${self ? "their own login" : doc.username} (${
        mode === "two-step" ? "second step after the password" : "sign in with a code or the password"
      }); codes are texted to ${numbers.map(describeContact).join(", ")}`
    );
    if (self && mode === "two-step") {
      codes = (await makeCodes(ctx, repo, issuer, target, { count: 1, validMinutes: DEFAULT_TWO_STEP_MINUTES })).codes;
    }
  } else {
    doc.otpEnabled = false;
    doc.otpAuthorizedById = null;
    doc.otpAuthorizedByName = "";
    doc.otpAuthorizedAt = null;
    await doc.save();
    await repo.revokeAllFor(target.kind, doc._id, issuer.username);
    await writeAudit(ctx, "auth.otp.disable", `Turned off sign-in codes for ${doc.username}; their unused codes were revoked`);
  }
  return { user: rowOf(ctx, issuer, target, await repo.countActive(target.kind, doc._id)), codes };
}

function auditAdded(ctx: RequestContext, username: string, contact: IOtpContact) {
  return writeAudit(
    ctx,
    "auth.otp.mobile",
    `Added ${describeContact(contact)} as a number that sign-in codes for ${username} are texted to`
  );
}

/**
 * Adds a mobile number that a login's codes are texted to. A login can have several (up to 5), one for each person who
 * authorises its sign-ins; whoever adds a number is recorded as the one who authorised it, and the audit log names them
 * each time a code texted to that number is used.
 */
export async function addMobile(ctx: RequestContext, params: TargetParams, mobile: string, name = "") {
  const repo = new OtpRepository(ctx.restaurantId);
  const [issuer, target] = await Promise.all([issuerOf(ctx, repo), loadTarget(repo, params)]);
  assertMayManage(issuer, target);
  const contact = pushContact(issuer, target.doc, parseMobile(mobile), name, true)!;
  await target.doc.save();
  await auditAdded(ctx, target.doc.username, contact);
  return { user: rowOf(ctx, issuer, target, await repo.countActive(target.kind, target.doc._id)) };
}

/** Removes one of a login's numbers. Codes already texted to it stop working at once. */
export async function removeMobile(ctx: RequestContext, params: MobileParams) {
  const repo = new OtpRepository(ctx.restaurantId);
  const [issuer, target] = await Promise.all([issuerOf(ctx, repo), loadTarget(repo, params)]);
  assertMayManage(issuer, target);
  const list = contactsOf(target.doc);
  const found = list.find((c) => c._id.equals(params.contactId));
  if (!found) throw new HttpError(404, "That mobile number is not listed for this login");
  target.doc.otpContacts = list.filter((c) => c !== found);
  const left = list.length - 1;
  // The last number gone: sign-in codes need one, so they are switched off for the login and its unused codes revoked.
  const switchedOff = left === 0 && target.doc.otpEnabled === true;
  if (switchedOff) {
    target.doc.otpEnabled = false;
    target.doc.otpAuthorizedById = null;
    target.doc.otpAuthorizedByName = "";
    target.doc.otpAuthorizedAt = null;
  }
  await target.doc.save();
  if (switchedOff) await repo.revokeAllFor(target.kind, target.doc._id, issuer.username);
  else await repo.revokeAllSmsFor(target.kind, target.doc._id, issuer.username);
  await writeAudit(
    ctx,
    "auth.otp.mobile",
    `Removed ${describeContact(found)} (added by ${found.addedByName}) from the numbers that sign-in codes for ${target.doc.username} are texted to${
      switchedOff ? "; that was the last number, so sign-in codes are switched off for this login" : ""
    }`
  );
  return { user: rowOf(ctx, issuer, target, await repo.countActive(target.kind, target.doc._id)) };
}

export async function revokeCode(ctx: RequestContext, codeId: string) {
  const repo = new OtpRepository(ctx.restaurantId);
  const issuer = await issuerOf(ctx, repo);
  const code = await repo.findCode(codeId);
  if (!code) throw new HttpError(404, "Code not found");
  if (code.targetKind === "admin") {
    const owner = await repo.findAdmin(code.targetId);
    if (owner?.isOwner && !issuer.isOwner) throw new HttpError(403, "Only the owner can manage the owner's sign-in codes");
  }
  if (code.usedAt || code.revokedAt || code.expiresAt <= new Date()) {
    throw new HttpError(409, "That code is already used, expired or revoked");
  }
  await repo.revoke(code._id, issuer.username);
  await writeAudit(ctx, "auth.otp.revoke", `Revoked an unused sign-in code for ${code.targetName}`);
  return { message: "Code revoked" };
}

/** Called when a login is removed: its codes go with it. */
export async function forgetLogin(restaurantId: string, kind: SignInCodeKind, id: Types.ObjectId | string) {
  await new OtpRepository(restaurantId).deleteAllFor(kind, new Types.ObjectId(id));
}

// --- The master key ---------------------------------------------------------------------------------------------

export interface MasterKeyStatus {
  exists: boolean;
  /** `...NPQR`: the last characters, to tell which key is the current one. */
  hint: string;
  /** False: the key passes the second step at any time. True: only when a login's text could not be sent. */
  onlyWhenTextFails: boolean;
  createdByName: string;
  createdAt: Date | null;
  lastUsedAt: Date | null;
  lastUsedByName: string;
  useCount: number;
}

function masterKeyStatus(key: IOtpMasterKey | null): MasterKeyStatus {
  return {
    exists: !!key,
    hint: key ? `...${key.hint}` : "",
    onlyWhenTextFails: key?.onlyWhenTextFails === true,
    createdByName: key?.createdByName ?? "",
    createdAt: key?.updatedAt ?? null,
    lastUsedAt: key?.lastUsedAt ?? null,
    lastUsedByName: key?.lastUsedByName ?? "",
    useCount: key?.useCount ?? 0,
  };
}

/** The master key is the owner's alone: it opens the second step of any admin-portal login whose text could not be sent. */
async function ownerOf(ctx: RequestContext, repo: OtpRepository): Promise<IAdmin> {
  const issuer = await issuerOf(ctx, repo);
  if (!issuer.isOwner) throw new HttpError(403, "Only the owner can manage the master key");
  return issuer;
}

export async function getMasterKey(ctx: RequestContext) {
  const repo = new OtpRepository(ctx.restaurantId);
  await ownerOf(ctx, repo);
  return { masterKey: masterKeyStatus(await repo.getMasterKey()) };
}

/** Makes the master key, or a new one (the old one stops working; the setting of when it works is kept). It is returned now and never again. */
export async function makeMasterKey(ctx: RequestContext) {
  const repo = new OtpRepository(ctx.restaurantId);
  const owner = await ownerOf(ctx, repo);
  const had = !!(await repo.getMasterKey());
  const key = generateMasterKey();
  const saved = await repo.saveMasterKey({
    keyHash: hashMasterKey(key),
    hint: key.slice(-4),
    createdById: owner._id,
    createdByName: owner.username,
  });
  await writeAudit(
    ctx,
    "auth.otp.masterkey.make",
    `Made ${had ? "a new" : "the"} master sign-in key (ends ${key.slice(-4)})${had ? "; the earlier key stopped working" : ""}`
  );
  return { key: formatMasterKey(key), masterKey: masterKeyStatus(saved) };
}

/** Chooses whether the master key works at any time (a bypass of the second step) or only when a text could not be sent. */
export async function setMasterKeyScope(ctx: RequestContext, onlyWhenTextFails: boolean) {
  const repo = new OtpRepository(ctx.restaurantId);
  await ownerOf(ctx, repo);
  const saved = await repo.setMasterKeyScope(onlyWhenTextFails);
  if (!saved) throw new HttpError(404, "There is no master key");
  await writeAudit(
    ctx,
    "auth.otp.masterkey.setting",
    onlyWhenTextFails
      ? "Set the master key to work only when a text message could not be sent"
      : "Set the master key to work at the second sign-in step at any time (a bypass of the code)"
  );
  return { masterKey: masterKeyStatus(saved) };
}

export async function removeMasterKey(ctx: RequestContext) {
  const repo = new OtpRepository(ctx.restaurantId);
  await ownerOf(ctx, repo);
  const had = await repo.getMasterKey();
  if (!had) throw new HttpError(404, "There is no master key");
  await repo.deleteMasterKey();
  await writeAudit(ctx, "auth.otp.masterkey.remove", `Removed the master sign-in key (ended ${had.hint})`);
  return { masterKey: masterKeyStatus(null) };
}

/**
 * Whether what was typed is the master key and it may be used for this login right now: the key exists and matches,
 * and (when the owner limited it) a code for this login could not be texted a moment ago (`smsRecentlyFailed`).
 * Counts the use, and retires the codes already texted to the login so they cannot be used afterwards.
 */
async function claimMasterKey(
  restaurantId: string,
  kind: SignInCodeKind,
  doc: IAdmin | IChef,
  purpose: SignInCodePurpose,
  typed: unknown
): Promise<{ key: IOtpMasterKey; textFailed: boolean } | null> {
  const key = normalizeMasterKey(typed);
  if (!key || otpDisabled()) return null;
  const repo = new OtpRepository(restaurantId);
  const stored = await repo.getMasterKey();
  if (!stored || !masterKeyMatches(stored.keyHash, key)) return null;
  const textFailed = smsRecentlyFailed(restaurantId, `${kind}:${doc._id}`);
  if (stored.onlyWhenTextFails === true && !textFailed) return null;
  const used = await repo.markMasterKeyUsed(doc.username);
  if (!used) return null;
  await repo.revokeSmsFor(kind, doc._id, purpose, "the master key was used");
  return { key: used, textFailed };
}

/** What let a login past the second step. */
export type SecondStepProof =
  | { how: "code"; code: ISignInCode }
  | { how: "master-key"; key: IOtpMasterKey; textFailed: boolean };

/**
 * The second step's check: a live code made for this login (used up now), or the owner's master key (at any time, or
 * only when the text for this login could not be sent, as the owner chose). Null when what was typed is neither.
 */
export async function claimSecondStep(restaurantId: string, admin: IAdmin, typed: unknown): Promise<SecondStepProof | null> {
  const code = await claimTwoStepCode(restaurantId, admin._id, typed);
  if (code) return { how: "code", code };
  const used = await claimMasterKey(restaurantId, "admin", admin, "two-step", typed);
  return used ? { how: "master-key", ...used } : null;
}

/** A cashier, captain, inventory or kitchen login, found by the username typed on its own sign-in page. */
export type CodeLogin = { kind: "admin"; doc: IAdmin } | { kind: "chef"; doc: IChef };

/**
 * The login a username names on one of the code sign-in pages (`area`: cashier, captain, inventory or chef): a kitchen
 * login on the kitchen page, otherwise an admin account whose sign-in page is that area. The owner and the admin
 * portal's logins are never found here. Null when there is none.
 */
export async function findCodeLogin(restaurantId: string, username: string, area: string): Promise<CodeLogin | null> {
  const repo = new OtpRepository(restaurantId);
  if (area === "chef") {
    const chef = await repo.findChefByName(username);
    return chef ? { kind: "chef", doc: chef } : null;
  }
  const admin = await repo.findAdminByName(username);
  return admin && !admin.isOwner && (admin.loginArea ?? "admin") === area ? { kind: "admin", doc: admin } : null;
}

/**
 * The owner's master key typed in place of a code on a cashier, captain, inventory or kitchen sign-in page, together with
 * the login's username (the key names no login). It opens only a login that has sign-in codes on (`codesAreOn`: an
 * authoriser allowed them and a number is set), since for these logins a code is an alternative to the password and the
 * key stands in for that code. At any time, or only when the text for this login could not be sent, as the owner chose
 * (the same switch as for the second step). Counts the use and retires the codes already texted to the login. Null when
 * what was typed is not the key or it may not be used for this login now.
 */
export async function claimLoginMasterKey(
  restaurantId: string,
  login: CodeLogin,
  typed: unknown
): Promise<{ key: IOtpMasterKey; textFailed: boolean } | null> {
  if (!codesAreOn(login.doc)) return null;
  return claimMasterKey(restaurantId, login.kind, login.doc, "login", typed);
}

/** The audit line for signing in with the master key on a cashier, captain, inventory or kitchen page. */
export async function recordMasterKeyLogin(
  restaurantId: string,
  actor: { name: string; adminId?: string },
  proof: { key: IOtpMasterKey; textFailed: boolean }
) {
  await writeAuditAs(
    restaurantId,
    actor,
    "auth.otp.masterkey",
    `${actor.name} signed in with the master key instead of the password${
      proof.textFailed ? ", because the text message could not be sent" : ""
    } (${await whenText(restaurantId, new Date())}; key made by ${proof.key.createdByName})`
  );
}

/** The audit line for passing the second step: with a code (who authorised it) or with the master key. */
export async function recordSecondStep(
  restaurantId: string,
  actor: { name: string; adminId?: string },
  proof: SecondStepProof
) {
  if (proof.how === "code") return recordCodeSignIn(restaurantId, actor, "two-step", proof.code);
  await writeAuditAs(
    restaurantId,
    actor,
    "auth.otp.masterkey",
    `${actor.name} passed the second sign-in step with the master key${
      proof.textFailed ? ", because the text message could not be sent" : " instead of a code"
    } (${await whenText(restaurantId, new Date())}; key made by ${proof.key.createdByName})`
  );
}

// --- Used by the sign-in itself (no token yet) -----------------------------------------------------------------

/** A code that was sent to a phone (texted or on WhatsApp), as against one the authoriser handed over. */
function isSentCode(code: Pick<ISignInCode, "channel">): boolean {
  return code.channel === "sms" || code.channel === "whatsapp";
}

/**
 * A login with several numbers is texted one code for each. Using one retires the others, so what was sent to the other
 * phones cannot be used afterwards.
 */
async function retireSiblings(repo: OtpRepository, used: ISignInCode | null): Promise<ISignInCode | null> {
  if (used && isSentCode(used)) {
    await repo.revokeSmsFor(used.targetKind, used.targetId, used.purpose, "another code sent with it was used");
  }
  return used;
}

/** Uses up the typed code if it is a live second-step code made for this admin login; null otherwise. */
export async function claimTwoStepCode(
  restaurantId: string,
  adminId: Types.ObjectId,
  typed: unknown
): Promise<ISignInCode | null> {
  const code = normalizeCode(typed);
  if (!code) return null;
  const repo = new OtpRepository(restaurantId);
  return retireSiblings(repo, await repo.claimFor(hashCode(code), "admin", adminId, "two-step"));
}

/** The live sign-in code that was typed (it names its login), not yet used up. */
export async function findLoginCode(restaurantId: string, typed: unknown): Promise<ISignInCode | null> {
  const code = normalizeCode(typed);
  if (!code) return null;
  return new OtpRepository(restaurantId).findLiveByHash(hashCode(code), "login");
}

export async function claimLoginCode(restaurantId: string, id: Types.ObjectId): Promise<ISignInCode | null> {
  const repo = new OtpRepository(restaurantId);
  return retireSiblings(repo, await repo.claim(id));
}

export async function findLoginTarget(restaurantId: string, code: ISignInCode) {
  const repo = new OtpRepository(restaurantId);
  return code.targetKind === "admin" ? repo.findAdmin(code.targetId) : repo.findChef(code.targetId);
}

/** The audit line for a sign-in that used a code: who signed in and who authorised the code they used. */
export async function recordCodeSignIn(
  restaurantId: string,
  actor: { name: string; adminId?: string },
  how: "two-step" | "login",
  code: ISignInCode
) {
  const issued = await whenText(restaurantId, code.createdAt);
  const by = code.selfIssued ? "themselves" : code.issuedByName;
  // A texted code: the authoriser is the one who added the mobile number it went to (and it may name whose phone that is).
  const which =
    isSentCode(code)
      ? `a code ${code.channel === "whatsapp" ? "sent on WhatsApp" : "texted"} to ${code.sentTo} (${[code.sentToName, issued].filter(Boolean).join("; ")}; mobile authorised by ${by})`
      : `a code issued by ${by} (${issued})`;
  await writeAuditAs(
    restaurantId,
    actor,
    how === "two-step" ? "auth.otp.twostep" : "auth.otp.login",
    how === "two-step"
      ? `${actor.name} passed the second sign-in step with ${which}`
      : `${actor.name} signed in with ${which} instead of the password`
  );
}

// --- Texting a code to the login's mobile ------------------------------------------------------------------------

/** How one code reached a phone. */
export type SentWay = "whatsapp" | "sms";

export type SendResult =
  /** Nothing to send to: no mobile set, codes not allowed, or the server has them switched off. */
  | { status: "none"; sentTo: "" }
  /** `channel`: how the codes went out (`mixed` when some phones got WhatsApp and others a text). */
  | { status: "sent"; sentTo: string; channel: SentWay | "mixed" }
  | { status: "failed"; sentTo: string }
  | { status: "throttled"; sentTo: string; waitSeconds: number; reason: "wait" | "hourly" | "restaurant" };

/**
 * Makes fresh codes for a login and texts them to the mobile numbers its authorisers added: **a different code to each
 * number**, so the audit log can say which phone (and so which authoriser) the code that was used went to. Using one
 * retires the rest, and only the newest set that was sent works. They are good for 10 minutes and once, and each is
 * recorded as authorised by whoever added the number it went to. Texting is limited (see `checkSend`), and a message
 * that could not be sent leaves no usable code behind.
 */
export async function sendSignInCode(
  restaurantId: string,
  kind: SignInCodeKind,
  doc: IAdmin | IChef,
  purpose: SignInCodePurpose
): Promise<SendResult> {
  const contacts = contactsOf(doc);
  if (otpDisabled() || !codesAreOn(doc)) return { status: "none", sentTo: "" };
  const key = `${kind}:${doc._id}`;
  const check = checkSend(restaurantId, key, contacts.length, codeSendLimits(await smsLimitsFor(restaurantId)));
  if (!check.ok) {
    return { status: "throttled", sentTo: maskList(contacts), waitSeconds: check.waitSeconds, reason: check.reason };
  }
  noteSend(restaurantId, key, contacts.length);

  const repo = new OtpRepository(restaurantId);
  await repo.revokeSmsFor(kind, doc._id, purpose, "a newer code was sent");
  const restaurant = await Restaurant.findById(restaurantId).select("name smsTexts");
  const codeText = smsTextFor(restaurant, "signInCode").template;
  const actor = { name: doc.username, ...(kind === "admin" ? { adminId: doc._id.toString() } : {}) };

  const delivered: string[] = [];
  const notSent: string[] = [];
  const ways = new Set<SentWay>();
  for (const contact of contacts) {
    const masked = maskMobile(contact.mobile);
    const selfIssued = kind === "admin" && contact.addedById.equals(doc._id);
    let made: { id: Types.ObjectId; code: string; display: string } | null = null;
    for (let attempt = 0; attempt < 8 && !made; attempt++) {
      const code = generateCode();
      try {
        const created = await repo.createCode({
          targetKind: kind,
          targetId: doc._id,
          targetName: doc.username,
          purpose,
          codeHash: hashCode(code),
          issuedById: contact.addedById,
          issuedByName: contact.addedByName,
          selfIssued,
          channel: "sms",
          sentTo: masked,
          sentToName: contact.name ?? "",
          expiresAt: new Date(Date.now() + SMS_CODE_MINUTES * 60_000),
          usedAt: null,
          revokedAt: null,
          revokedByName: "",
        });
        made = { id: created._id, code, display: formatCode(code) };
      } catch (err) {
        if (!isDuplicate(err)) throw err;
      }
    }
    if (!made) {
      notSent.push(masked);
      continue;
    }
    const { way, detail, requestId } = await deliverCode(
      restaurantId,
      contact.mobile,
      made.code,
      // The wording is the restaurant's (Restaurant Settings → Text messages); it always contains {code}.
      renderSms(codeText, { code: made.display, minutes: String(SMS_CODE_MINUTES), restaurant: restaurant?.name ?? "" })
    );
    if (!way) {
      await repo.revoke(made.id, "system");
      // Fast2SMS's own reason goes in the log, where the owner can read it: the person signing in only sees "could not be sent".
      await writeAuditAs(
        restaurantId,
        actor,
        "auth.otp.sms",
        `A sign-in code for ${doc.username} could not be sent to ${describeContact(contact)}${detail ? `: ${detail}` : ""}`
      );
      notSent.push(masked);
      continue;
    }
    if (way === "whatsapp") await repo.setChannel(made.id, "whatsapp");
    ways.add(way);
    await writeAuditAs(
      restaurantId,
      actor,
      "auth.otp.sms",
      `A sign-in code was ${way === "whatsapp" ? "sent on WhatsApp" : "texted"} to ${describeContact(contact)} for ${doc.username} (mobile authorised by ${selfIssued ? "themselves" : contact.addedByName}${requestId ? `; Fast2SMS request ${requestId}` : ""})`
    );
    delivered.push(masked);
  }
  // Sent when it reached at least one phone: the code from any one of them signs in. When none was reached the owner's
  // master key may be used for this login for a while (see `claimSecondStep`).
  if (delivered.length === 0) {
    noteSmsFailed(restaurantId, key);
    return { status: "failed", sentTo: notSent.join(", ") };
  }
  noteSmsDelivered(restaurantId, key);
  return { status: "sent", sentTo: delivered.join(", "), channel: ways.size === 1 ? [...ways][0] : "mixed" };
}

/**
 * Sends one code to a phone: on WhatsApp when the server has the WhatsApp OTP template set up (`FAST2SMS_OTP_ID`), and
 * as a text message (the quick route) when it has not or when WhatsApp did not take it (the person may have no WhatsApp
 * on that number). Returns how it went out (`way` is null when no way worked) and, when it did not work, what Fast2SMS
 * answered, so the audit log can say why.
 */
async function deliverCode(
  restaurantId: string,
  mobile: string,
  code: string,
  textMessage: string
): Promise<{ way: SentWay | null; detail: string; requestId?: string }> {
  const reasons: string[] = [];
  if (await whatsappOtpConfigured(restaurantId)) {
    const whatsapp = await sendWhatsappOtp(mobile, code, SMS_CODE_MINUTES, restaurantId);
    if (whatsapp.ok) return { way: "whatsapp", detail: "", requestId: whatsapp.requestId };
    reasons.push(`WhatsApp: ${whatsapp.detail}`);
  }
  const text = await trySendSms(mobile, textMessage, restaurantId);
  if (text.ok) return { way: "sms", detail: "", requestId: text.requestId };
  reasons.push(reasons.length > 0 ? `text: ${text.detail}` : text.detail);
  return { way: null, detail: reasons.join("; ") };
}

/**
 * The owner's way to find out why a code did not arrive: sends one test message by the chosen way and answers with what
 * Fast2SMS said. The test code is made up on the spot, never saved and signs nobody in. Limited like any send.
 */
export async function testSend(ctx: RequestContext, mobile: string, via: SentWay) {
  const repo = new OtpRepository(ctx.restaurantId);
  const issuer = await issuerOf(ctx, repo);
  if (!issuer.isOwner) throw new HttpError(403, "Only the owner can send a test message");
  const number = parseMobile(mobile);
  const masked = maskMobile(number);
  const key = `test:${issuer._id}`;
  const check = checkSend(ctx.restaurantId, key, 1, testSendLimits(await smsLimitsFor(ctx.restaurantId)));
  if (!check.ok) {
    throw new HttpError(
      429,
      check.reason === "wait"
        ? `Please wait ${waitText(check.waitSeconds)} before sending another test.`
        : `Too many messages were sent. Please try again in ${waitText(check.waitSeconds)}.`
    );
  }
  noteSend(ctx.restaurantId, key, 1);
  const restaurant = await Restaurant.findById(ctx.restaurantId).select("name smsTexts");
  const outcome =
    via === "whatsapp"
      ? await sendWhatsappOtp(number, generateCode(), SMS_CODE_MINUTES, ctx.restaurantId)
      : await trySendSms(
          number,
          renderSms(smsTextFor(restaurant, "test").template, { restaurant: restaurant?.name ?? "" }),
          ctx.restaurantId
        );
  await writeAudit(
    ctx,
    "auth.otp.test",
    `Sent a test ${via === "whatsapp" ? "WhatsApp message" : "text message"} to ${masked}: ${outcome.ok ? `Fast2SMS accepted it${outcome.requestId ? ` (request ${outcome.requestId})` : ""}` : `not sent (${outcome.detail})`}`
  );
  return {
    via,
    to: masked,
    ok: outcome.ok,
    /** What Fast2SMS answered when it refused. Accepted is not the same as arrived: the phone may still not get it. */
    detail: outcome.detail,
    /** Fast2SMS's id for an accepted message: look it up in the Fast2SMS delivery report when it does not arrive. */
    requestId: outcome.requestId ?? "",
  };
}

/** The wait a throttled send tells the person: "30 seconds", "12 minutes". */
export function waitText(seconds: number): string {
  if (seconds < 90) return `${seconds} second${seconds === 1 ? "" : "s"}`;
  const minutes = Math.ceil(seconds / 60);
  return `${minutes} minutes`;
}

export const NOTHING_TO_SEND = "If this login can sign in with a code, one was sent to its registered mobile number.";

/**
 * "Text me a code" on a sign-in page for a cashier, captain, inventory or kitchen login. The answer is the same whether
 * or not the login exists, has codes allowed or has a mobile, so the page cannot be used to find out which do.
 */
export async function requestLoginCode(restaurantId: string, username: string, area: string): Promise<void> {
  if (otpDisabled() || !username) return;
  const repo = new OtpRepository(restaurantId);
  if (area === "chef") {
    const chef = await repo.findChefByName(username);
    if (chef) await sendSignInCode(restaurantId, "chef", chef, "login");
    return;
  }
  const admin = await repo.findAdminByName(username);
  if (admin && !admin.isOwner && (admin.loginArea ?? "admin") === area) {
    await sendSignInCode(restaurantId, "admin", admin, "login");
  }
}

export async function recordWrongCode(restaurantId: string, admin: IAdmin) {
  await writeAuditAs(
    restaurantId,
    { name: admin.username, adminId: admin._id.toString() },
    "auth.otp.failed",
    `${admin.username} typed a wrong or expired code at the second sign-in step`
  );
}

/** The Fast2SMS settings for the owner's Text messages section (Restaurant Settings): where each comes from, never the key itself. */
export async function getSmsSettings(ctx: RequestContext) {
  const issuer = await issuerOf(ctx, new OtpRepository(ctx.restaurantId));
  if (!issuer.isOwner) throw new HttpError(403, "Only the owner can see the text message settings");
  const saved = await SmsConfig.findOne({ restaurantId: ctx.restaurantId }).lean();
  const keys = await smsKeys(ctx.restaurantId);
  return {
    /** Which key sends texts: the one saved here, the server's FAST2SMS_API_KEY, or none. */
    source: keys.source,
    otpIdSource: keys.otpIdSource,
    savedKey: !!saved?.apiKeyEnc,
    keyLast4: saved?.keyLast4 ?? "",
    otpId: saved?.otpId ?? "",
    serverKeySet: Boolean((process.env.FAST2SMS_API_KEY ?? "").trim()),
    serverOtpIdSet: Boolean((process.env.FAST2SMS_OTP_ID ?? "").trim()),
    updatedByName: saved?.updatedByName ?? "",
    updatedAt: saved?.updatedAt ?? null,
    limits: await smsLimitsFor(ctx.restaurantId),
    defaultLimits: DEFAULT_SMS_LIMITS,
    limitRanges: SMS_LIMIT_RANGES,
  };
}

/**
 * Saves the Fast2SMS key (sealed, checked with Fast2SMS's wallet balance call first, which sends nothing) and the
 * WhatsApp OTP id. A blank key keeps the saved one; a key Fast2SMS clearly refuses is not saved (400). Owner only.
 */
export async function saveSmsSettings(ctx: RequestContext, input: { apiKey?: string; otpId?: string }) {
  const issuer = await issuerOf(ctx, new OtpRepository(ctx.restaurantId));
  if (!issuer.isOwner) throw new HttpError(403, "Only the owner can change the text message settings");
  const current = await SmsConfig.findOne({ restaurantId: ctx.restaurantId });
  const apiKey = input.apiKey?.trim() ?? "";
  if (!apiKey && !current?.apiKeyEnc && input.otpId === undefined) {
    throw new HttpError(400, "Enter the Fast2SMS API key");
  }
  let check: { ok: boolean; balance?: string; detail: string } | null = null;
  if (apiKey) {
    const result = await checkFast2smsKey(apiKey);
    if (result.rejected) throw new HttpError(400, `Fast2SMS refused this key: ${result.detail}`);
    check = { ok: result.ok, balance: result.balance, detail: result.detail };
  }
  const changes: Record<string, unknown> = { updatedById: issuer._id, updatedByName: issuer.username };
  if (apiKey) Object.assign(changes, { apiKeyEnc: sealSecret(apiKey), keyLast4: apiKey.slice(-4) });
  if (input.otpId !== undefined) changes.otpId = input.otpId.trim();
  await SmsConfig.updateOne({ restaurantId: ctx.restaurantId }, { $set: changes }, { upsert: true });
  clearSmsKeyCache();
  const parts = [
    apiKey ? `the Fast2SMS API key (ending ${apiKey.slice(-4)})` : "",
    input.otpId !== undefined ? (input.otpId.trim() ? "the WhatsApp OTP ID" : "removed the WhatsApp OTP ID") : "",
  ].filter(Boolean);
  await writeAudit(ctx, "auth.otp.smskey", `Saved ${parts.join(" and ") || "the text message settings"} in Restaurant Settings → Text messages`);
  return { ...(await getSmsSettings(ctx)), check };
}

/** Removes what was saved here; the server's FAST2SMS_API_KEY / FAST2SMS_OTP_ID (if set) are used again. Owner only. */
export async function removeSmsSettings(ctx: RequestContext) {
  const issuer = await issuerOf(ctx, new OtpRepository(ctx.restaurantId));
  if (!issuer.isOwner) throw new HttpError(403, "Only the owner can change the text message settings");
  // The sending limits are kept: only the key and the WhatsApp OTP ID go.
  await SmsConfig.updateOne(
    { restaurantId: ctx.restaurantId },
    { $set: { apiKeyEnc: "", keyLast4: "", otpId: "", updatedById: issuer._id, updatedByName: issuer.username } }
  );
  clearSmsKeyCache();
  await writeAudit(ctx, "auth.otp.smskey", "Removed the Fast2SMS key and WhatsApp OTP ID saved in Restaurant Settings → Text messages");
  return getSmsSettings(ctx);
}

const LIMIT_WORDS: Record<keyof SmsLimits, string> = {
  codeWaitSeconds: "wait between codes",
  codesPerHour: "codes an hour per login",
  restaurantPerHour: "texts an hour for the restaurant",
  testWaitSeconds: "wait between tests",
  testsPerHour: "tests an hour",
};

/** Saves the owner's sending limits (each within its range; `reset` puts every limit back to its default). */
export async function saveSmsLimits(ctx: RequestContext, input: Partial<SmsLimits> | null) {
  const issuer = await issuerOf(ctx, new OtpRepository(ctx.restaurantId));
  if (!issuer.isOwner) throw new HttpError(403, "Only the owner can change the sending limits");
  const before = await smsLimitsFor(ctx.restaurantId);
  const next: SmsLimits = input ? { ...before, ...input } : { ...DEFAULT_SMS_LIMITS };
  for (const key of Object.keys(SMS_LIMIT_RANGES) as (keyof SmsLimits)[]) {
    const { min, max } = SMS_LIMIT_RANGES[key];
    if (!Number.isInteger(next[key]) || next[key] < min || next[key] > max) {
      throw new HttpError(400, `${LIMIT_WORDS[key][0].toUpperCase()}${LIMIT_WORDS[key].slice(1)} must be a whole number from ${min} to ${max}`);
    }
  }
  await SmsConfig.updateOne(
    { restaurantId: ctx.restaurantId },
    { $set: { limits: next, updatedById: issuer._id, updatedByName: issuer.username } },
    { upsert: true }
  );
  clearSmsLimitsCache();
  const changed = (Object.keys(next) as (keyof SmsLimits)[]).filter((k) => next[k] !== before[k]);
  await writeAudit(
    ctx,
    "auth.otp.limits",
    input === null
      ? "Put the text message sending limits back to their defaults"
      : changed.length
        ? `Changed the text message sending limits: ${changed.map((k) => `${LIMIT_WORDS[k]} ${before[k]} → ${next[k]}`).join(", ")}`
        : "Saved the text message sending limits (no change)"
  );
  return getSmsSettings(ctx);
}

/** Forgets the texts counted so far, so a "try again in N minutes" ends now. Owner only. */
export async function clearSmsCounters(ctx: RequestContext) {
  const issuer = await issuerOf(ctx, new OtpRepository(ctx.restaurantId));
  if (!issuer.isOwner) throw new HttpError(403, "Only the owner can clear the sending counters");
  clearSendCounters(ctx.restaurantId);
  await writeAudit(ctx, "auth.otp.limits", "Cleared the text message counters (the hourly limits start again from zero)");
  return { message: "The counters are cleared. Codes and tests can be sent again now." };
}

/** Seconds a sign-in page waits before offering "send a new code" (the wait between codes in force). */
export async function codeWaitSeconds(restaurantId: string): Promise<number> {
  return (await smsLimitsFor(restaurantId)).codeWaitSeconds;
}
