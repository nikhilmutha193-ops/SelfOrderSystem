import { randomUUID } from "crypto";
import { Request, Response } from "express";

import { asyncHandler } from "../middleware/errorHandler";
import { findActiveReservationForTable } from "../modules/bookings/bookings.service";
import {
  claimLoginCode,
  claimSecondStep,
  findLoginCode,
  findLoginTarget,
  recordCodeSignIn,
  codeWaitSeconds,
  NOTHING_TO_SEND,
  claimLoginMasterKey,
  codesAreOn,
  findCodeLogin,
  recordMasterKeyLogin,
  recordSecondStep,
  recordWrongCode,
  requestLoginCode,
  requiresTwoStep,
  sendSignInCode,
  waitText,
} from "../modules/otp/otp.service";
import Admin, { IAdmin, LoginArea } from "../models/Admin";
import Chef, { IChef } from "../models/Chef";
import Order from "../models/Order";
import OrderItem from "../models/OrderItem";
import Restaurant from "../models/Restaurant";
import TableModel from "../models/Table";
import { getBusinessDayStart } from "../utils/businessDay";
import { HttpError } from "../utils/httpError";
import { assertGuestNearby, locationCheckActive } from "../utils/geo";
import {
  AuthTokenPayload,
  nowSeconds,
  signToken,
  staffSessionMaxSeconds,
} from "../utils/jwt";
import { tokenLoginAllowed } from "./restaurant.controller";
import {
  assertCodeLoginOpen,
  assertSecondStepOpen,
  noteWrongCodeLogin,
  noteWrongSecondStep,
  normalizeMasterKey,
  openChallenge,
  otpDisabled,
  signChallenge,
} from "../utils/otp";
import { comparePassword, hashPassword } from "../utils/password";
import { effectivePermissions } from "../utils/permissions";
import { cancelUnsentOrdersForTables } from "../utils/tableRelease";
import { decryptTableToken } from "../utils/tableToken";

function requireString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new HttpError(400, `${field} is required`);
  }
  return value;
}

/** Page names, for the messages that send a login to the right sign-in page. */
const AREA_NAMES: Record<LoginArea | "chef", string> = {
  admin: "admin portal",
  cashier: "Cashier (POS)",
  captain: "Captain app",
  inventory: "Inventory",
  chef: "kitchen screen",
};

/**
 * Each sign-in page lets in only the logins that belong there: a cashier, captain or inventory login uses its own page,
 * while admin logins (and the owner) can use any page they have access to.
 */
export function assertMayUseSignIn(admin: IAdmin, area: LoginArea | "chef") {
  if (admin.isOwner) return;
  const own = admin.loginArea ?? "admin";
  if (own !== "admin" && own !== area) {
    throw new HttpError(
      403,
      `This login is for the ${AREA_NAMES[own]} sign-in page. Please use that page.`,
    );
  }
  const needs =
    area === "cashier"
      ? "pos"
      : area === "captain"
        ? "captain"
        : area === "inventory"
          ? "inventory"
          : area === "chef"
            ? "kot"
            : null;
  if (needs && !effectivePermissions(admin)[needs]) {
    throw new HttpError(
      403,
      `This login does not have access to the ${AREA_NAMES[area]}.`,
    );
  }
}

export const adminLogin = asyncHandler(async (req: Request, res: Response) => {
  const username = requireString(req.body?.username, "username");
  const password = requireString(req.body?.password, "password");

  const admin = await Admin.findOne({
    restaurantId: req.restaurantId,
    username,
  });
  if (!admin || !(await comparePassword(password, admin.passwordHash))) {
    throw new HttpError(401, "Invalid username or password");
  }
  const area = ["admin", "cashier", "captain", "inventory", "chef"].includes(req.body?.area)
    ? req.body.area
    : "admin";

  if (
    !admin.isOwner &&
    !(await Admin.exists({ restaurantId: req.restaurantId, isOwner: true }))
  ) {
    const earliest = await Admin.findOne({
      restaurantId: req.restaurantId,
    }).sort({ createdAt: 1 });
    if (earliest && earliest._id.equals(admin._id)) {
      admin.isOwner = true;
      await admin.save();
    }
  }
  assertMayUseSignIn(admin, area);

  // A login of the admin portal that was allowed sign-in codes needs one more step: the code someone authorised.
  if (requiresTwoStep(admin)) {
    // With a mobile number set for the login, the code is texted now, right after the password.
    const texted = await sendSignInCode(req.restaurantId!, "admin", admin, "two-step");
    res.json({
      otpRequired: true,
      username: admin.username,
      challenge: signChallenge({
        id: admin._id.toString(),
        restaurantId: req.restaurantId!,
        area,
        keepSignedIn: false,
      }),
      /** A mobile number is set, so "Send the code again" works. */
      canText: texted.status !== "none",
      smsSent: texted.status === "sent",
      smsFailed: texted.status === "failed",
      /** How the code went out: `whatsapp`, `sms` or `mixed` (the page says "sent on WhatsApp" or "texted"). */
      channel: texted.status === "sent" ? texted.channel : undefined,
      sentTo: texted.sentTo,
      waitSeconds: texted.status === "throttled" ? texted.waitSeconds : 0,
      /** Nothing was sent because a limit held it back: `wait` (the wait between codes), `hourly` or `restaurant`. */
      throttled: texted.status === "throttled" ? texted.reason : undefined,
      /** The wait between codes the owner set: how long "Send me a new code" waits after a send. */
      resendSeconds: await codeWaitSeconds(req.restaurantId!),
    });
    return;
  }

  res.json(startAdminSession(req, admin));
});

function startAdminSession(req: Request, admin: IAdmin) {
  const token = signToken({
    role: "admin",
    restaurantId: req.restaurantId!,
    id: admin._id.toString(),
    tv: admin.tokenVersion ?? 0,
    sst: nowSeconds(),
  });
  return { token, admin: adminProfile(admin) };
}

const WRONG_CODE =
  "That code is not valid. It may have expired or been used already. Ask the person who authorises your sign-ins for a new one.";

/** Second step: the code that someone authorised for this login, after the password was right. */
export const adminOtpVerify = asyncHandler(async (req: Request, res: Response) => {
  const { data, wrong } = openChallenge(req.body?.challenge);
  if (data.restaurantId !== req.restaurantId) throw new HttpError(401, "This sign-in is not valid. Please start again.");
  const admin = await Admin.findOne({ _id: data.id, restaurantId: req.restaurantId });
  if (!admin) throw new HttpError(401, "This sign-in is not valid. Please start again.");
  // What the password step allowed is checked again: access may have changed in the last minutes.
  assertMayUseSignIn(admin, data.area as LoginArea | "chef");

  if (requiresTwoStep(admin)) {
    assertSecondStepOpen(admin._id.toString());
    const proof = await claimSecondStep(req.restaurantId!, admin, req.body?.code);
    if (!proof) {
      wrong();
      noteWrongSecondStep(admin._id.toString());
      await recordWrongCode(req.restaurantId!, admin);
      throw new HttpError(401, WRONG_CODE);
    }
    await recordSecondStep(req.restaurantId!, { name: admin.username, adminId: admin._id.toString() }, proof);
  }
  res.json(startAdminSession(req, admin));
});

/** Texts a new code to the mobile set for this login, during the second step. */
export const adminOtpResend = asyncHandler(async (req: Request, res: Response) => {
  const { data } = openChallenge(req.body?.challenge);
  if (data.restaurantId !== req.restaurantId) throw new HttpError(401, "This sign-in is not valid. Please start again.");
  const admin = await Admin.findOne({ _id: data.id, restaurantId: req.restaurantId });
  if (!admin || !requiresTwoStep(admin)) throw new HttpError(401, "This sign-in is not valid. Please start again.");
  const texted = await sendSignInCode(req.restaurantId!, "admin", admin, "two-step");
  if (texted.status === "none") {
    throw new HttpError(
      400,
      "No mobile number is set for this login. Ask the person who authorises your sign-ins for a code."
    );
  }
  if (texted.status === "throttled") {
    throw new HttpError(
      429,
      texted.reason === "wait"
        ? `Please wait ${waitText(texted.waitSeconds)} before asking for another code.`
        : `Too many codes were asked for. Please try again in ${waitText(texted.waitSeconds)}.`
    );
  }
  res.json({
    sent: texted.status === "sent",
    /** No phone could be reached: the sign-in page offers the owner's master key. */
    failed: texted.status === "failed",
    channel: texted.status === "sent" ? texted.channel : undefined,
    sentTo: texted.sentTo,
    resendSeconds: await codeWaitSeconds(req.restaurantId!),
    message:
      texted.status === "sent"
        ? `A new code was ${texted.channel === "whatsapp" ? "sent on WhatsApp" : texted.channel === "mixed" ? "sent" : "texted"} to ${texted.sentTo}.`
        : "The code could not be sent. Ask the person who authorises your sign-ins for a code.",
  });
});

/** "Text me a code" for a cashier, captain, inventory or kitchen login. The answer never says whether the login exists. */
export const otpRequest = asyncHandler(async (req: Request, res: Response) => {
  if (otpDisabled()) throw new HttpError(403, "Signing in with a code is switched off on this server. Please use the password.");
  const area = req.body?.area;
  if (!["cashier", "captain", "inventory", "chef"].includes(area)) {
    throw new HttpError(400, "Codes are texted for the cashier, captain, inventory and kitchen sign-in pages.");
  }
  const username = typeof req.body?.username === "string" ? req.body.username.trim() : "";
  if (!username) throw new HttpError(400, "Enter your username");
  await requestLoginCode(req.restaurantId!, username, area);
  res.json({ message: NOTHING_TO_SEND, resendSeconds: await codeWaitSeconds(req.restaurantId!) });
});

/**
 * Signs a cashier, captain, inventory or kitchen login in with a code instead of the password. The code names its login
 * (every code is different) and who issued it; it is used up by the sign-in, and a sign-in refused for the wrong page
 * does not use it up.
 */
export const otpLogin = asyncHandler(async (req: Request, res: Response) => {
  if (otpDisabled()) throw new HttpError(403, "Signing in with a code is switched off on this server. Please use the password.");
  const area = req.body?.area;
  if (!["cashier", "captain", "inventory", "chef"].includes(area)) {
    throw new HttpError(400, "Signing in with a code is for the cashier, captain, inventory and kitchen pages. Use your password and code on the admin portal.");
  }
  const restaurantId = req.restaurantId!;
  assertCodeLoginOpen(restaurantId);
  // The owner's master key typed in place of the code, with the username it is for (the key names no login).
  const username = typeof req.body?.username === "string" ? req.body.username.trim() : "";
  if (username && normalizeMasterKey(req.body?.code)) {
    await otpLoginWithMasterKey(req, res, area, username);
    return;
  }
  const code = await findLoginCode(restaurantId, req.body?.code);
  const target = code ? await findLoginTarget(restaurantId, code) : null;
  const allowed =
    !!code &&
    !!target &&
    codesAreOn(target) &&
    (code.targetKind === "chef" || ((target as IAdmin).loginArea ?? "admin") !== "admin");
  if (!code || !target || !allowed) {
    noteWrongCodeLogin(restaurantId);
    throw new HttpError(401, "Invalid or expired code");
  }

  if (code.targetKind === "chef") {
    if (area !== "chef") {
      throw new HttpError(403, `This login is for the ${AREA_NAMES.chef} sign-in page. Please use that page.`);
    }
    if (!(await claimLoginCode(restaurantId, code._id))) throw new HttpError(401, "Invalid or expired code");
    await recordCodeSignIn(restaurantId, { name: target.username }, "login", code);
    res.json(startChefSession(req, target as IChef));
    return;
  }

  const admin = target as IAdmin;
  assertMayUseSignIn(admin, area);
  if (!(await claimLoginCode(restaurantId, code._id))) throw new HttpError(401, "Invalid or expired code");
  await recordCodeSignIn(restaurantId, { name: admin.username, adminId: admin._id.toString() }, "login", code);
  res.json(startAdminSession(req, admin));
});

function startChefSession(req: Request, chef: IChef) {
  const token = signToken({
    role: "chef",
    restaurantId: req.restaurantId!,
    id: chef._id.toString(),
    tv: chef.tokenVersion ?? 0,
    dev: req.body?.keepSignedIn === true,
    sst: nowSeconds(),
  });
  return { token, chef: { id: chef._id, username: chef.username } };
}

/**
 * The owner's master key used on a cashier, captain, inventory or kitchen page: it stands in for the code, so it signs in
 * a login that has codes on (see `claimLoginMasterKey`) with no password. Every refusal is the same 401 as a wrong code,
 * so the page shows nothing about which usernames exist, and wrong tries count against the account and the restaurant
 * like wrong codes do. The page access check comes first, so a key typed on the wrong page signs nobody in.
 */
async function otpLoginWithMasterKey(req: Request, res: Response, area: string, username: string) {
  const restaurantId = req.restaurantId!;
  const refuse = () => {
    noteWrongCodeLogin(restaurantId);
    throw new HttpError(401, "Invalid or expired code");
  };
  const login = await findCodeLogin(restaurantId, username, area);
  if (!login || !codesAreOn(login.doc)) return refuse();
  const id = login.doc._id.toString();
  assertSecondStepOpen(id);
  if (login.kind === "admin") {
    try {
      assertMayUseSignIn(login.doc, area as LoginArea | "chef");
    } catch {
      return refuse();
    }
  }
  const proof = await claimLoginMasterKey(restaurantId, login, req.body?.code);
  if (!proof) {
    noteWrongSecondStep(id);
    return refuse();
  }
  if (login.kind === "chef") {
    await recordMasterKeyLogin(restaurantId, { name: login.doc.username }, proof);
    res.json(startChefSession(req, login.doc));
    return;
  }
  await recordMasterKeyLogin(restaurantId, { name: login.doc.username, adminId: id }, proof);
  res.json(startAdminSession(req, login.doc));
}

function adminProfile(admin: IAdmin) {
  return {
    id: admin._id,
    username: admin.username,
    isOwner: admin.isOwner,
    loginArea: admin.loginArea ?? "admin",
    permissions: effectivePermissions(admin),
  };
}

export const adminMe = asyncHandler(async (req: Request, res: Response) => {
  const admin = await Admin.findById(req.auth!.id);
  if (!admin) throw new HttpError(401, "Admin account no longer exists");
  res.json(adminProfile(admin));
});

export const adminSecurityQuestion = asyncHandler(
  async (req: Request, res: Response) => {
    const username = requireString(req.query?.username, "username");
    const admin = await Admin.findOne({
      restaurantId: req.restaurantId,
      username,
    });
    if (!admin) throw new HttpError(404, "No admin account with that username");
    res.json({ securityQuestion: admin.securityQuestion });
  },
);

export const adminForgotPassword = asyncHandler(
  async (req: Request, res: Response) => {
    const username = requireString(req.body?.username, "username");
    const securityAnswer = requireString(
      req.body?.securityAnswer,
      "securityAnswer",
    );
    const newPassword = requireString(req.body?.newPassword, "newPassword");
    if (newPassword.length < 6)
      throw new HttpError(400, "newPassword must be at least 6 characters");

    const admin = await Admin.findOne({
      restaurantId: req.restaurantId,
      username,
    });
    if (
      !admin ||
      !(await comparePassword(securityAnswer, admin.securityAnswerHash))
    ) {
      throw new HttpError(401, "Security answer did not match");
    }
    admin.passwordHash = await hashPassword(newPassword);
    admin.tokenVersion = (admin.tokenVersion ?? 0) + 1;
    await admin.save();
    res.json({ message: "Password updated successfully" });
  },
);

export const adminChangePassword = asyncHandler(
  async (req: Request, res: Response) => {
    const oldPassword = requireString(req.body?.oldPassword, "oldPassword");
    const newPassword = requireString(req.body?.newPassword, "newPassword");
    if (newPassword.length < 6)
      throw new HttpError(400, "newPassword must be at least 6 characters");

    const admin = await Admin.findById(req.auth!.id);
    if (!admin || !(await comparePassword(oldPassword, admin.passwordHash))) {
      throw new HttpError(401, "Current password is incorrect");
    }
    admin.passwordHash = await hashPassword(newPassword);
    admin.tokenVersion = (admin.tokenVersion ?? 0) + 1;
    await admin.save();
    const token = signToken({
      role: "admin",
      restaurantId: req.restaurantId!,
      id: admin._id.toString(),
      tv: admin.tokenVersion,
      dev: req.auth!.dev,
      sst: nowSeconds(),
    });
    res.json({ message: "Password updated successfully", token });
  },
);

export const chefLogin = asyncHandler(async (req: Request, res: Response) => {
  const username = requireString(req.body?.username, "username");
  const password = requireString(req.body?.password, "password");

  const chef = await Chef.findOne({ restaurantId: req.restaurantId, username });
  if (!chef || !(await comparePassword(password, chef.passwordHash))) {
    throw new HttpError(401, "Invalid username or password");
  }

  const token = signToken({
    role: "chef",
    restaurantId: req.restaurantId!,
    id: chef._id.toString(),
    tv: chef.tokenVersion ?? 0,
    dev: req.body?.keepSignedIn === true,
    sst: nowSeconds(),
  });
  res.json({ token, chef: { id: chef._id, username: chef.username } });
});

export const tableLogin = asyncHandler(async (req: Request, res: Response) => {
  const {
    code,
    token: qrToken,
    password,
    currentTableId,
    startNewOrder,
    continueOrder,
  } = req.body as {
    code?: unknown;
    token?: unknown;
    password?: unknown;
    currentTableId?: unknown;
    startNewOrder?: unknown;
    continueOrder?: unknown;
  };
  if (!code && !qrToken) throw new HttpError(400, "code or token is required");

  // The admin can switch either way of signing in to a table off (for example when staff take every order).
  const loginRestaurant = await Restaurant.findById(req.restaurantId).select("tableLoginSettings qrLocationCheck");
  const loginSettings = loginRestaurant?.tableLoginSettings;
  if (qrToken && loginSettings?.allowQrLogin === false) {
    throw new HttpError(
      403,
      "Signing in with the table QR code is turned off. Please ask the staff to place your order.",
    );
  }
  if (!qrToken && loginSettings?.allowPinLogin === false) {
    throw new HttpError(
      403,
      "Signing in with a table code and PIN is turned off. Please ask the staff to place your order.",
    );
  }

  let table;
  if (qrToken) {
    const decrypted = decryptTableToken(requireString(qrToken, "token"));
    if (!decrypted || decrypted.restaurantId !== req.restaurantId) {
      throw new HttpError(401, "Invalid or expired QR code");
    }
    table = await TableModel.findOne({
      _id: decrypted.tableId,
      restaurantId: req.restaurantId,
    });
    if (!table) throw new HttpError(401, "Invalid or expired QR code");
    // The owner can require the phone to be at the restaurant to sign in by QR (Tables page).
    const locationCheck = loginRestaurant?.toObject().qrLocationCheck;
    if (locationCheckActive(locationCheck)) assertGuestNearby(locationCheck, req.body?.location);
  } else {
    const tableCode = requireString(code, "code");
    const tablePassword = requireString(password, "password");
    table = await TableModel.findOne({
      restaurantId: req.restaurantId,
      code: tableCode,
    });
    if (!table || !(await comparePassword(tablePassword, table.passwordHash))) {
      throw new HttpError(401, "Invalid table code or password");
    }
  }

  // A table currently held by a confirmed booking can't be grabbed by a walk-in via QR/code
  // login - it stays reserved for the booked party until staff mark them seated (or the
  // booking is cancelled/no-show). Checked before the ordinary occupied-check below, and
  // regardless of table status, since a reserved table might otherwise still show "available".
  const reservation = await findActiveReservationForTable(
    req.restaurantId!,
    table._id.toString(),
  );
  if (reservation) {
    throw new HttpError(
      409,
      "This table is reserved right now. Please check with staff.",
    );
  }

  if (!table.isGuest && table.status !== "available") {
    const provedIdentity =
      !qrToken ||
      (typeof currentTableId === "string" &&
        currentTableId === table._id.toString());
    if (!provedIdentity) {
      throw new HttpError(409, "This table is already occupied");
    }
    if (startNewOrder === true) {
      await cancelUnsentOrdersForTables([table._id]);
      // status/sessionId are overwritten just below regardless, so nothing else to reset here.
    } else if (continueOrder === true) {
      const openOrder = await Order.findOne({
        tableId: table._id,
        status: { $in: ["open", "billed"] },
        payAtCounter: { $ne: true },
      }).sort({
        createdAt: -1,
      });
      const token = signToken({
        role: "table",
        restaurantId: req.restaurantId!,
        id: table._id.toString(),
        tableId: table._id.toString(),
        sessionId: table.sessionId,
        via: qrToken ? "qr" : "code",
        ...(openOrder && { orderId: openOrder._id.toString() }),
      });
      res.json({ token, table: { id: table._id, code: table.code } });
      return;
    } else {
      const openOrder = await Order.exists({
        tableId: table._id,
        status: { $in: ["open", "billed"] },
        payAtCounter: { $ne: true },
      });
      if (openOrder) {
        throw new HttpError(
          409,
          "You already have an order in progress at this table",
        );
      }
      // The same guest scanned again (a reload, the link opened twice) before ordering anything: there is nothing to
      // choose between, so they simply carry on with the same visit and can still leave the table.
      const token = signToken({
        role: "table",
        restaurantId: req.restaurantId!,
        id: table._id.toString(),
        tableId: table._id.toString(),
        sessionId: table.sessionId,
        via: qrToken ? "qr" : "code",
      });
      res.json({ token, table: { id: table._id, code: table.code } });
      return;
    }
  }

  let sessionId: string | undefined;
  if (!table.isGuest) {
    sessionId = randomUUID();
    table.status = "occupied";
    table.sessionId = sessionId;
    table.occupiedAt = new Date();
    await table.save();
  }

  const token = signToken({
    role: "table",
    restaurantId: req.restaurantId!,
    id: table._id.toString(),
    tableId: table._id.toString(),
    sessionId,
    via: qrToken ? "qr" : "code",
  });
  res.json({ token, table: { id: table._id, code: table.code } });
});

/**
 * A guest with a receipt signs in by the token number printed on it (when the admin allows it), to watch their
 * order, see the menu, leave feedback and send quick requests. The session belongs to that one order and cannot
 * order more until the guest picks a table with `tokenSeat`.
 */
export const tokenLogin = asyncHandler(async (req: Request, res: Response) => {
  const tokenNumber = Number(req.body?.token);
  if (
    !Number.isInteger(tokenNumber) ||
    tokenNumber < 1 ||
    tokenNumber > 99999
  ) {
    throw new HttpError(400, "Enter the token number from your receipt");
  }
  const restaurant = await Restaurant.findById(req.restaurantId).select(
    "serviceFlow tableLoginSettings dayEndTime timezone",
  );
  if (!restaurant || !tokenLoginAllowed(restaurant))
    throw new HttpError(404, "Token sign-in is not available here");

  // Tokens restart every business day, so only today's count.
  const since = getBusinessDayStart(
    new Date(),
    restaurant.dayEndTime,
    restaurant.timezone,
  );
  const item = await OrderItem.findOne({
    restaurantId: req.restaurantId,
    tokenNumber,
    kotPrintedAt: { $gte: since },
  })
    .sort({ kotPrintedAt: -1 })
    .select("orderId");
  if (!item)
    throw new HttpError(
      404,
      "We couldn't find that token today. Check the number on your receipt.",
    );

  const token = signToken({
    role: "table",
    restaurantId: req.restaurantId!,
    id: `token-${tokenNumber}`,
    orderId: item.orderId.toString(),
    via: "token",
  });
  res.json({ token, tokenNumber });
});

/**
 * A token session picks the table they are sitting at: the table is taken, the token's order moves to it and the
 * guest gets a normal table session, so they can order from that table from now on.
 */
export const tokenSeat = asyncHandler(async (req: Request, res: Response) => {
  const auth = req.auth!;
  if (auth.via !== "token" || !auth.orderId)
    throw new HttpError(403, "Sign in with your token number first");
  // The table is named by the QR code the guest scanned, or by the number they typed.
  let table;
  if (req.body?.token) {
    const decrypted = decryptTableToken(requireString(req.body.token, "token"));
    if (!decrypted || decrypted.restaurantId !== req.restaurantId)
      throw new HttpError(401, "Invalid or expired QR code");
    table = await TableModel.findOne({
      _id: decrypted.tableId,
      restaurantId: req.restaurantId,
      isGuest: { $ne: true },
    });
  } else {
    const tableCode = requireString(req.body?.code, "code").trim();
    const tables = await TableModel.find({
      restaurantId: req.restaurantId,
      isGuest: { $ne: true },
    });
    table = tables.find(
      (t) => t.code.toLowerCase() === tableCode.toLowerCase(),
    );
  }
  if (!table)
    throw new HttpError(
      404,
      "We couldn't find that table. Check the number on the table.",
    );
  if (
    await findActiveReservationForTable(req.restaurantId!, table._id.toString())
  ) {
    throw new HttpError(
      409,
      "This table is reserved right now. Please check with staff.",
    );
  }
  if (table.status !== "available")
    throw new HttpError(409, "This table is already occupied");

  const order = await Order.findOne({
    _id: auth.orderId,
    restaurantId: req.restaurantId,
  });
  if (!order) throw new HttpError(404, "Order not found");
  if (order.status === "cancelled")
    throw new HttpError(409, "This order was cancelled");

  const sessionId = randomUUID();
  const claimed = await TableModel.updateOne(
    { _id: table._id, status: "available" },
    { $set: { status: "occupied", sessionId, occupiedAt: new Date() } },
  );
  if (claimed.modifiedCount === 0)
    throw new HttpError(409, "This table is already occupied");
  await Order.updateOne(
    { _id: order._id },
    { $set: { tableId: table._id, orderType: "dine-in" } },
  );

  const token = signToken({
    role: "table",
    restaurantId: req.restaurantId!,
    id: table._id.toString(),
    tableId: table._id.toString(),
    sessionId,
    via: req.body?.token ? "qr" : "code",
    orderId: order._id.toString(),
  });
  res.json({ token, table: { id: table._id, code: table.code } });
});

/**
 * A guest who is already signed in to a table can follow an order by its token number: the order is given to
 * their table (if it has none yet) and their table session keeps working, now pointing at that order.
 */
export const tokenLink = asyncHandler(async (req: Request, res: Response) => {
  const auth = req.auth!;
  if (!auth.tableId || auth.via === "token") throw new HttpError(403, "Sign in to your table first");
  const tokenNumber = Number(req.body?.token);
  if (!Number.isInteger(tokenNumber) || tokenNumber < 1 || tokenNumber > 99999) {
    throw new HttpError(400, "Enter the token number from your receipt");
  }
  const restaurant = await Restaurant.findById(req.restaurantId).select("serviceFlow tableLoginSettings dayEndTime timezone");
  if (!restaurant || !tokenLoginAllowed(restaurant)) throw new HttpError(404, "Token tracking is not available here");

  const since = getBusinessDayStart(new Date(), restaurant.dayEndTime, restaurant.timezone);
  const item = await OrderItem.findOne({ restaurantId: req.restaurantId, tokenNumber, kotPrintedAt: { $gte: since } })
    .sort({ kotPrintedAt: -1 })
    .select("orderId");
  if (!item) throw new HttpError(404, "We couldn't find that token today. Check the number on your receipt.");

  const order = await Order.findOne({ _id: item.orderId, restaurantId: req.restaurantId });
  if (!order || order.status === "cancelled") throw new HttpError(404, "We couldn't find that order.");
  if (order.tableId && order.tableId.toString() !== auth.tableId) {
    throw new HttpError(409, "That order already belongs to another table");
  }
  if (!order.tableId) await Order.updateOne({ _id: order._id }, { $set: { tableId: auth.tableId, orderType: "dine-in" } });

  const token = signToken({
    role: "table",
    restaurantId: req.restaurantId!,
    id: auth.id,
    tableId: auth.tableId,
    sessionId: auth.sessionId,
    via: auth.via,
    orderId: order._id.toString(),
  });
  res.json({ token, tokenNumber });
});

export const refreshSession = asyncHandler(
  async (req: Request, res: Response) => {
    const auth = req.auth!;
    const startedAt = auth.sst ?? nowSeconds();
    if (nowSeconds() - startedAt > staffSessionMaxSeconds(auth)) {
      throw new HttpError(401, "Your session has ended. Please sign in again.");
    }

    const payload: AuthTokenPayload = {
      role: auth.role,
      restaurantId: auth.restaurantId,
      id: auth.id,
      tv: auth.tv ?? 0,
      dev: auth.dev,
      sst: startedAt,
    };
    res.json({ token: signToken(payload) });
  },
);
