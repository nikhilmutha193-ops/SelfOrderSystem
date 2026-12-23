import { FilterQuery, Types } from "mongoose";

import Admin, { IAdmin } from "../../models/Admin";
import Chef, { IChef } from "../../models/Chef";
import OtpMasterKey from "../../models/OtpMasterKey";
import SignInCode, { ISignInCode, SignInCodeChannel, SignInCodeKind, SignInCodePurpose } from "../../models/SignInCode";

/** The ways a code reaches a phone (a code the authoriser hands over is `manual`). */
const SENT_CHANNELS: SignInCodeChannel[] = ["sms", "whatsapp"];

export class OtpRepository {
  constructor(private readonly restaurantId: string) {}

  private scoped<T>(filter: FilterQuery<T> = {}): FilterQuery<T> {
    return { ...filter, restaurantId: this.restaurantId } as FilterQuery<T>;
  }

  /** What makes a code usable right now. */
  private live(now: Date): FilterQuery<ISignInCode> {
    return { usedAt: null, revokedAt: null, expiresAt: { $gt: now } };
  }

  listAdmins() {
    return Admin.find(this.scoped<IAdmin>()).sort({ createdAt: 1 });
  }

  listChefs() {
    return Chef.find(this.scoped<IChef>()).sort({ username: 1 });
  }

  findAdmin(id: string | Types.ObjectId) {
    return Admin.findOne(this.scoped<IAdmin>({ _id: id }));
  }

  findChef(id: string | Types.ObjectId) {
    return Chef.findOne(this.scoped<IChef>({ _id: id }));
  }

  findAdminByName(username: string) {
    return Admin.findOne(this.scoped<IAdmin>({ username }));
  }

  findChefByName(username: string) {
    return Chef.findOne(this.scoped<IChef>({ username }));
  }

  /** How many unused, unexpired codes each login has (by login id). */
  async activeCounts(now = new Date()): Promise<Map<string, number>> {
    const rows = await SignInCode.aggregate<{ _id: Types.ObjectId; count: number }>([
      { $match: { restaurantId: new Types.ObjectId(this.restaurantId), ...this.live(now) } },
      { $group: { _id: "$targetId", count: { $sum: 1 } } },
    ]);
    return new Map(rows.map((r) => [r._id.toString(), r.count]));
  }

  countActive(kind: SignInCodeKind, targetId: Types.ObjectId, now = new Date()) {
    return SignInCode.countDocuments(this.scoped<ISignInCode>({ targetKind: kind, targetId, ...this.live(now) }));
  }

  createCode(data: Omit<ISignInCode, "_id" | "restaurantId" | "createdAt" | "updatedAt">) {
    return SignInCode.create({ ...data, restaurantId: this.restaurantId });
  }

  listCodes(kind: SignInCodeKind, targetId: Types.ObjectId, limit: number) {
    return SignInCode.find(this.scoped<ISignInCode>({ targetKind: kind, targetId }))
      .sort({ createdAt: -1 })
      .limit(limit);
  }

  findCode(id: string) {
    return SignInCode.findOne(this.scoped<ISignInCode>({ _id: id }));
  }

  /** A usable code of this kind by its hash (not yet claimed). */
  findLiveByHash(codeHash: string, purpose: SignInCodePurpose, now = new Date()) {
    return SignInCode.findOne(this.scoped<ISignInCode>({ codeHash, purpose, ...this.live(now) }));
  }

  /** Marks a code used, once: false when someone else got there first, or it expired or was revoked meanwhile. */
  async claim(id: Types.ObjectId, now = new Date()): Promise<ISignInCode | null> {
    return SignInCode.findOneAndUpdate(
      this.scoped<ISignInCode>({ _id: id, ...this.live(now) }),
      { $set: { usedAt: now } },
      { new: true }
    );
  }

  /** The same, for a code that has to belong to one login (the second step after a password). */
  async claimFor(
    codeHash: string,
    kind: SignInCodeKind,
    targetId: Types.ObjectId,
    purpose: SignInCodePurpose,
    now = new Date()
  ): Promise<ISignInCode | null> {
    return SignInCode.findOneAndUpdate(
      this.scoped<ISignInCode>({ codeHash, targetKind: kind, targetId, purpose, ...this.live(now) }),
      { $set: { usedAt: now } },
      { new: true }
    );
  }

  revoke(id: Types.ObjectId, byName: string, now = new Date()) {
    return SignInCode.updateOne(this.scoped<ISignInCode>({ _id: id, ...this.live(now) }), {
      $set: { revokedAt: now, revokedByName: byName },
    });
  }

  /** Says which way a code was sent once it has gone out (it is made as a text and becomes a WhatsApp one when that went through). */
  setChannel(id: Types.ObjectId, channel: SignInCodeChannel) {
    return SignInCode.updateOne(this.scoped<ISignInCode>({ _id: id }), { $set: { channel } });
  }

  /** Retires the texted codes still unused for a login, so only the newest one that was sent works. */
  revokeSmsFor(kind: SignInCodeKind, targetId: Types.ObjectId, purpose: SignInCodePurpose, byName: string, now = new Date()) {
    return SignInCode.updateMany(
      this.scoped<ISignInCode>({ targetKind: kind, targetId, purpose, channel: { $in: SENT_CHANNELS }, ...this.live(now) }),
      { $set: { revokedAt: now, revokedByName: byName } }
    );
  }

  /** Retires every texted code still unused for a login (a number was removed, so a code sent to it must stop working). */
  revokeAllSmsFor(kind: SignInCodeKind, targetId: Types.ObjectId, byName: string, now = new Date()) {
    return SignInCode.updateMany(this.scoped<ISignInCode>({ targetKind: kind, targetId, channel: { $in: SENT_CHANNELS }, ...this.live(now) }), {
      $set: { revokedAt: now, revokedByName: byName },
    });
  }

  revokeAllFor(kind: SignInCodeKind, targetId: Types.ObjectId, byName: string, now = new Date()) {
    return SignInCode.updateMany(this.scoped<ISignInCode>({ targetKind: kind, targetId, ...this.live(now) }), {
      $set: { revokedAt: now, revokedByName: byName },
    });
  }

  // --- The master key (one per restaurant) ---

  getMasterKey() {
    return OtpMasterKey.findOne(this.scoped({}));
  }

  /** Makes the key, or replaces the earlier one (its use count starts again). */
  saveMasterKey(data: { keyHash: string; hint: string; createdById: Types.ObjectId; createdByName: string }) {
    return OtpMasterKey.findOneAndUpdate(
      this.scoped({}),
      { $set: { ...data, lastUsedAt: null, lastUsedByName: "", useCount: 0 } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
  }

  setMasterKeyScope(onlyWhenTextFails: boolean) {
    return OtpMasterKey.findOneAndUpdate(this.scoped({}), { $set: { onlyWhenTextFails } }, { new: true });
  }

  deleteMasterKey() {
    return OtpMasterKey.deleteOne(this.scoped({}));
  }

  markMasterKeyUsed(byName: string, now = new Date()) {
    return OtpMasterKey.findOneAndUpdate(
      this.scoped({}),
      { $set: { lastUsedAt: now, lastUsedByName: byName }, $inc: { useCount: 1 } },
      { new: true }
    );
  }

  deleteAllFor(kind: SignInCodeKind, targetId: Types.ObjectId) {
    return SignInCode.deleteMany(this.scoped<ISignInCode>({ targetKind: kind, targetId }));
  }
}
