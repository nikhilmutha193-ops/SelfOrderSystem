import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import Restaurant from "../src/models/Restaurant";
import TableModel from "../src/models/Table";
import { distanceMeters, formatDistance } from "../src/utils/geo";
import { encryptTableToken } from "../src/utils/tableToken";
import { api, bearer, createWorld, loginAdmin, World } from "./fixtures";

// The restaurant stands at this point (Bengaluru); 0.001 degrees of latitude is about 111 m.
const HOME = { lat: 12.9716, lng: 77.5946 };
const north = (meters: number) => ({ lat: HOME.lat + meters / 111_195, lng: HOME.lng });

let world: World;
let owner: string;
let manager: string;

beforeAll(async () => {
  world = await createWorld();
  owner = await loginAdmin();
  manager = await loginAdmin("manager", "Manager@123");
});

beforeEach(async () => {
  // Every test starts with free tables and the check off.
  await TableModel.updateMany({ restaurantId: world.restaurantId }, { $set: { status: "available" } });
  await Restaurant.updateOne(
    { _id: world.restaurantId },
    { $set: { qrLocationCheck: { enabled: false, lat: null, lng: null, radiusMeters: 100 } } }
  );
});

const qr = (i = 0) => encryptTableToken(world.tableIds[i], world.restaurantId);
const qrLogin = (body: object, i = 0) => api().post("/api/auth/table/login").send({ token: qr(i), startNewOrder: true, ...body });
const saveCheck = (body: object, token = owner) => api().put("/api/tables/qr-location").set(bearer(token)).send(body);
const turnOn = () => saveCheck({ enabled: true, ...HOME, radiusMeters: 100 });

describe("distance", () => {
  it("works out metres between two points and reads them out", () => {
    expect(Math.round(distanceMeters(HOME, north(100)))).toBe(100);
    expect(Math.round(distanceMeters(HOME, north(1500)))).toBe(1500);
    expect(formatDistance(347)).toBe("350 m");
    expect(formatDistance(1234)).toBe("1.2 km");
    expect(formatDistance(25_000)).toBe("25 km");
  });
});

describe("the admin setting", () => {
  it("is off by default and needs a location before it can be turned on", async () => {
    const start = await api().get("/api/tables/qr-location").set(bearer(owner));
    expect(start.status).toBe(200);
    expect(start.body).toMatchObject({ enabled: false, lat: null, lng: null, radiusMeters: 100, active: false });
    expect(start.body.limits).toEqual({ min: 20, max: 2000, default: 100 });

    const noPlace = await saveCheck({ enabled: true });
    expect(noPlace.status).toBe(400);
    expect(noPlace.body.message).toBe("Set the restaurant's location before turning the check on");

    expect((await saveCheck({ lat: 91, lng: 77 })).status).toBe(400);
    expect((await saveCheck({ radiusMeters: 10 })).body.message).toBe(
      "The allowed distance must be a whole number of metres from 20 to 2000"
    );
    expect((await saveCheck({ radiusMeters: 2001 })).status).toBe(400);

    const on = await saveCheck({ enabled: true, lat: 12.97160049, lng: 77.5946, radiusMeters: 150 });
    expect(on.status).toBe(200);
    expect(on.body).toMatchObject({ enabled: true, lat: 12.9716, lng: 77.5946, radiusMeters: 150, active: true, updatedByName: "owner" });

    // Changing only the distance keeps the rest.
    expect((await saveCheck({ radiusMeters: 80 })).body).toMatchObject({ enabled: true, lat: 12.9716, radiusMeters: 80 });

    const audit = await api().get("/api/audit").set(bearer(owner));
    const text = JSON.stringify(audit.body.entries);
    expect(text).toContain("QR sign-in location check: turned on, location set to 12.9716, 77.5946, distance 100 m → 150 m");
    expect(text).toContain("distance 150 m → 80 m");
  });

  it("keeps how precise the reading behind the saved point was, and forgets it for typed coordinates", async () => {
    const fromPhone = await saveCheck({ ...HOME, accuracyMeters: 12.4 });
    expect(fromPhone.body).toMatchObject({ lat: 12.9716, accuracyMeters: 12 });
    // Changing only the distance keeps it.
    expect((await saveCheck({ radiusMeters: 120 })).body.accuracyMeters).toBe(12);
    const typed = await saveCheck({ lat: 12.97, lng: 77.59 });
    expect(typed.body.accuracyMeters).toBeNull();
    const audit = JSON.stringify((await api().get("/api/audit").set(bearer(owner))).body.entries);
    expect(audit).toContain("(reading accurate to 12 m)");
  });

  it("needs Tables access, and the guest pages only learn whether it is on", async () => {
    expect((await api().get("/api/tables/qr-location")).status).toBe(401);
    // The fixture manager has no Tables access.
    expect((await saveCheck({ radiusMeters: 50 }, manager)).status).toBe(403);

    await turnOn();
    const pub = await api().get("/api/restaurant/public");
    expect(pub.body.qrLocationRequired).toBe(true);
    expect(JSON.stringify(pub.body)).not.toContain("12.9716");
    expect(pub.body.qrLocationCheck).toBeUndefined();

    await saveCheck({ enabled: false });
    expect((await api().get("/api/restaurant/public")).body.qrLocationRequired).toBe(false);
  });
});

describe("signing in by QR while the check is on", () => {
  it("asks for the location when none is sent", async () => {
    await turnOn();
    const res = await qrLogin({});
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ location: "required", message: "Share your location to sign in with the table QR code." });
    expect((await qrLogin({ location: { lat: "x", lng: 77 } })).body.location).toBe("required");
  });

  it("signs in from inside the distance, allowing a little GPS drift", async () => {
    await turnOn();
    const inside = await qrLogin({ location: { ...north(60), accuracy: 15 } });
    expect(inside.status).toBe(200);
    expect(inside.body.token).toBeTruthy();

    // 130 m away with a 40 m reading is within 100 m plus the drift margin.
    const drift = await qrLogin({ location: { ...north(130), accuracy: 40 } }, 1);
    expect(drift.status).toBe(200);
  });

  it("refuses a phone too far away, saying how far", async () => {
    await turnOn();
    const far = await qrLogin({ location: { ...north(1200), accuracy: 20 } });
    expect(far.status).toBe(403);
    expect(far.body).toMatchObject({
      location: "too_far",
      message: "You seem to be about 1.2 km from the restaurant. Please scan the QR code at your table.",
    });
    // The drift margin is at most 50 m, however rough the reading.
    expect((await qrLogin({ location: { ...north(200), accuracy: 400 } })).status).toBe(403);
    // The table was not taken.
    expect((await TableModel.findById(world.tableIds[0]))!.status).toBe("available");
  });

  it("asks for a more precise reading when the phone's is too rough", async () => {
    await turnOn();
    const rough = await qrLogin({ location: { ...north(10), accuracy: 900 } });
    expect(rough.status).toBe(400);
    expect(rough.body.location).toBe("imprecise");
    expect(rough.body.message).toBe("Your location isn't precise enough (about 900 m). Turn on precise location and try again.");
  });

  it("still refuses a bad QR code first, and leaves the table code sign-in alone", async () => {
    await turnOn();
    const bad = await api().post("/api/auth/table/login").send({ token: "not-a-token", location: north(10) });
    expect(bad.status).toBe(401);
    const byCode = await api().post("/api/auth/table/login").send({ code: "tbl3", password: "pass3", startNewOrder: true });
    expect(byCode.status).toBe(200);
  });

  it("does nothing while switched off", async () => {
    await saveCheck({ ...HOME });
    const res = await qrLogin({});
    expect(res.status).toBe(200);
  });
});
