import { Request, Response } from "express";
import { HydratedDocument } from "mongoose";

import { asyncHandler } from "../middleware/errorHandler";
import Admin, { IAdmin, LOGIN_AREAS, LoginArea } from "../models/Admin";
import TableModel from "../models/Table";
import { HttpError } from "../utils/httpError";
import { writeAudit } from "../utils/audit";
import { codesAreOn, forgetLogin } from "../modules/otp/otp.service";
import { hashPassword } from "../utils/password";
import { CURRENT_MODULES_VERSION, effectivePermissions, MODULES, sanitizePermissions } from "../utils/permissions";

function toDto(admin: IAdmin) {
  return {
    id: admin._id,
    username: admin.username,
    isOwner: admin.isOwner,
    loginArea: admin.loginArea ?? "admin",
    permissions: effectivePermissions(admin),
    otpEnabled: codesAreOn(admin),
    createdAt: admin.createdAt,
  };
}

export const listModules = asyncHandler(async (_req: Request, res: Response) => {
  res.json(MODULES);
});

export const listAdmins = asyncHandler(async (req: Request, res: Response) => {
  const admins = await Admin.find({ restaurantId: req.restaurantId }).sort({ createdAt: 1 });
  res.json(admins.map(toDto));
});

function parseLoginArea(value: unknown): LoginArea {
  if (value === undefined || value === null || value === "") return "admin";
  if (!LOGIN_AREAS.includes(value as LoginArea)) {
    throw new HttpError(400, "Choose the admin portal, the Cashier page or the Captain app");
  }
  return value as LoginArea;
}

export const createAdmin = asyncHandler(async (req: Request, res: Response) => {
  const { username, password, securityQuestion, securityAnswer, permissions, loginArea } = req.body as {
    loginArea?: string;
    username?: string;
    password?: string;
    securityQuestion?: string;
    securityAnswer?: string;
    permissions?: unknown;
  };
  if (!username || !password) throw new HttpError(400, "username and password are required");
  if (password.length < 6) throw new HttpError(400, "password must be at least 6 characters");

  const exists = await Admin.findOne({ restaurantId: req.restaurantId, username: username.trim() });
  if (exists) throw new HttpError(409, "An admin with that username already exists");

  const admin = await Admin.create({
    restaurantId: req.restaurantId,
    username: username.trim(),
    passwordHash: await hashPassword(password),
    securityQuestion: securityQuestion || "Who created this account?",
    securityAnswerHash: await hashPassword(securityAnswer || username.trim()),
    isOwner: false,
    loginArea: parseLoginArea(loginArea),
    permissions: sanitizePermissions(permissions),
    modulesVersion: CURRENT_MODULES_VERSION,
  });

  res.status(201).json(toDto(admin));
});

async function findOwnAdmin(req: Request): Promise<HydratedDocument<IAdmin>> {
  const admin = await Admin.findOne({ _id: req.params.id, restaurantId: req.restaurantId });
  if (!admin) throw new HttpError(404, "Admin not found");
  return admin;
}

export const updateAdminPermissions = asyncHandler(async (req: Request, res: Response) => {
  const admin = await findOwnAdmin(req);
  // The owner keeps full access by definition, so there is nothing to edit.
  if (admin.isOwner) throw new HttpError(400, "The owner account always has full access");

  admin.permissions = new Map(Object.entries(sanitizePermissions(req.body?.permissions)));
  admin.modulesVersion = CURRENT_MODULES_VERSION;
  if (req.body?.loginArea !== undefined) admin.loginArea = parseLoginArea(req.body.loginArea);
  await admin.save();
  res.json(toDto(admin));
});

export const resetAdminPassword = asyncHandler(async (req: Request, res: Response) => {
  const { newPassword } = req.body as { newPassword?: string };
  if (!newPassword || newPassword.length < 6) {
    throw new HttpError(400, "newPassword must be at least 6 characters");
  }
  const admin = await findOwnAdmin(req);
  // Resetting the owner's password would hand over the whole account, so only the owner may do it.
  if (admin.isOwner && !req.admin?.isOwner) {
    throw new HttpError(403, "Only the owner can reset the owner's password");
  }
  admin.passwordHash = await hashPassword(newPassword);
  admin.tokenVersion = (admin.tokenVersion ?? 0) + 1;
  await admin.save();
  await writeAudit(req, "admin.resetPassword", `Reset the password of ${admin.username}`);
  res.json({ message: "Password updated successfully" });
});

export const deleteAdmin = asyncHandler(async (req: Request, res: Response) => {
  const admin = await findOwnAdmin(req);
  if (admin.isOwner) throw new HttpError(400, "The owner account cannot be deleted");
  if (admin._id.toString() === req.auth!.id) throw new HttpError(400, "You cannot delete your own account");

  await Admin.deleteOne({ _id: admin._id });
  await forgetLogin(req.restaurantId!, "admin", admin._id);
  await TableModel.updateMany({ restaurantId: req.restaurantId, captainId: admin._id }, { $set: { captainId: null } });
  res.json({ message: "Admin deleted" });
});
