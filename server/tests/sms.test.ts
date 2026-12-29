import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { sendSms, sendWhatsappOtp, trySendSms, whatsappOtpConfigured } from "../src/utils/sms";

const originalKey = process.env.FAST2SMS_API_KEY;
const originalOtpId = process.env.FAST2SMS_OTP_ID;

afterEach(() => {
  process.env.FAST2SMS_API_KEY = originalKey;
  if (originalOtpId === undefined) delete process.env.FAST2SMS_OTP_ID;
  else process.env.FAST2SMS_OTP_ID = originalOtpId;
  vi.unstubAllGlobals();
});

describe("sendSms", () => {
  it("does nothing when no API key is configured", async () => {
    delete process.env.FAST2SMS_API_KEY;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(sendSms("919845000000", "Hello")).resolves.toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("calls Fast2SMS the way its Quick SMS page documents it, with the number stripped of its 91 prefix", async () => {
    process.env.FAST2SMS_API_KEY = "test-key";
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ return: true }) });
    vi.stubGlobal("fetch", fetchMock);

    await expect(sendSms("919845000000", "Your table is confirmed")).resolves.toBe(true);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, options] = fetchMock.mock.calls[0];
    // A GET with the parameters in the query string and the key in the Authorization header, as documented.
    const called = new URL(url);
    expect(`${called.origin}${called.pathname}`).toBe("https://www.fast2sms.com/dev/bulkV2");
    expect(options.method).toBe("GET");
    expect(options.body).toBeUndefined();
    expect(options.headers.authorization).toBe("test-key");
    expect(Object.fromEntries(called.searchParams)).toEqual({
      route: "q",
      message: "Your table is confirmed",
      numbers: "9845000000",
    });
  });

  it("keeps a code's dash and punctuation in the message and passes a non-91-prefixed number through unchanged", async () => {
    process.env.FAST2SMS_API_KEY = "test-key";
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ return: true }) });
    vi.stubGlobal("fetch", fetchMock);

    await sendSms("9845000000", "K7M-2QX is your sign-in code for Cafe & Co. It works once.");
    const params = new URL(fetchMock.mock.calls[0][0]).searchParams;
    expect(params.get("numbers")).toBe("9845000000");
    expect(params.get("message")).toBe("K7M-2QX is your sign-in code for Cafe & Co. It works once.");
  });

  it("never throws when Fast2SMS reports failure or the request itself fails", async () => {
    process.env.FAST2SMS_API_KEY = "test-key";

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 500, json: async () => ({ return: false }) })
    );
    await expect(sendSms("919845000000", "Hi")).resolves.toBe(false);

    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new Error("network down"))
    );
    await expect(sendSms("919845000000", "Hi")).resolves.toBe(false);
  });
});

describe("trySendSms", () => {
  it("says in Fast2SMS's own words why a text was refused", async () => {
    process.env.FAST2SMS_API_KEY = "test-key";
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ return: false, message: "Complete website verification first" }) })
    );
    await expect(trySendSms("919845000000", "Hi")).resolves.toEqual({ ok: false, detail: "Complete website verification first" });
  });

  it("turns Fast2SMS's documented error codes into what to do about them", async () => {
    process.env.FAST2SMS_API_KEY = "test-key";
    const refuse = (status_code: number, message: unknown) =>
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ return: false, status_code, message }) }));

    refuse(999, ["You need to complete one transaction of 100 INR or more before using API route."]);
    const first = await trySendSms("919845000000", "Hi");
    expect(first.ok).toBe(false);
    expect(first.detail).toContain("one transaction of 100 INR");
    expect(first.detail).toContain("needs one recharge of 100 rupees");

    refuse(416, "You don't have sufficient wallet balance");
    expect((await trySendSms("919845000000", "Hi")).detail).toContain("recharge it");
    refuse(427, "Number blocked in Fast2SMS DND list");
    expect((await trySendSms("919845000000", "Hi")).detail).toContain("Do Not Disturb");
    // An unknown code keeps Fast2SMS's own words only.
    refuse(777, "Something new");
    expect((await trySendSms("919845000000", "Hi")).detail).toBe("Something new");
    // The WhatsApp OTP API's own 400 and 401 already say what is wrong, so nothing is added to them.
    process.env.FAST2SMS_OTP_ID = "11111111";
    refuse(401, "Invalid Authorization key");
    expect((await sendWhatsappOtp("919845000000", "K7M2QX", 10)).detail).toBe("Invalid Authorization key");
  });

  it("gives back Fast2SMS's request id for a message it took, so it can be found in the delivery report", async () => {
    process.env.FAST2SMS_API_KEY = "test-key";
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ return: true, request_id: "lwdtp7cjyqxvfe9", message: ["Message sent successfully"] }) })
    );
    expect(await trySendSms("919845000000", "Hi")).toEqual({ ok: true, detail: "", requestId: "lwdtp7cjyqxvfe9" });
    // An answer with no id is still a success.
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ return: true }) }));
    expect((await trySendSms("919845000000", "Hi")).ok).toBe(true);
    process.env.FAST2SMS_OTP_ID = "11111111";
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ return: true, request_id: "wa123", message: "OTP sent successfully" }) })
    );
    expect(await sendWhatsappOtp("919845000000", "K7M2QX", 10)).toEqual({ ok: true, detail: "", requestId: "wa123" });
  });

  it("says what is missing when there is no key", async () => {
    delete process.env.FAST2SMS_API_KEY;
    const result = await trySendSms("919845000000", "Hi");
    expect(result.ok).toBe(false);
    expect(result.detail).toContain("FAST2SMS_API_KEY");
  });
});

describe("sendWhatsappOtp", () => {
  it("is set up only with both the key and the template id", async () => {
    delete process.env.FAST2SMS_API_KEY;
    delete process.env.FAST2SMS_OTP_ID;
    expect(await whatsappOtpConfigured()).toBe(false);
    process.env.FAST2SMS_API_KEY = "test-key";
    expect(await whatsappOtpConfigured()).toBe(false);
    process.env.FAST2SMS_OTP_ID = "  ";
    expect(await whatsappOtpConfigured()).toBe(false);
    process.env.FAST2SMS_OTP_ID = "11111111";
    expect(await whatsappOtpConfigured()).toBe(true);
  });

  it("posts our own code to the OTP endpoint with a bare 10-digit number and the template id", async () => {
    process.env.FAST2SMS_API_KEY = "test-key";
    process.env.FAST2SMS_OTP_ID = "11111111";
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ return: true, status_code: 200, request_id: "abc123", message: "OTP sent successfully" }),
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(sendWhatsappOtp("919845000000", "K7M2QX", 10)).resolves.toMatchObject({ ok: true, detail: "" });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe("https://www.fast2sms.com/dev/otp/send");
    expect(options.method).toBe("POST");
    expect(options.headers.authorization).toBe("test-key");
    expect(JSON.parse(options.body)).toEqual({ mobile: "9845000000", otp_id: "11111111", otp: "K7M2QX", otp_expiry: 10 });
  });

  it("reports Fast2SMS's reason when it refuses, and never throws", async () => {
    process.env.FAST2SMS_API_KEY = "test-key";
    process.env.FAST2SMS_OTP_ID = "11111111";
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 400, json: async () => ({ return: false, status_code: 400, message: "Invalid OTP ID" }) })
    );
    await expect(sendWhatsappOtp("919845000000", "K7M2QX", 10)).resolves.toEqual({ ok: false, detail: "Invalid OTP ID" });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 401, json: async () => ({ return: false, message: "Invalid Authorization key" }) })
    );
    expect((await sendWhatsappOtp("919845000000", "K7M2QX", 10)).detail).toBe("Invalid Authorization key");

    // An answer that is not JSON, and one that says "return": false with a 200.
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 502, json: async () => Promise.reject(new Error("html")) }));
    expect((await sendWhatsappOtp("919845000000", "K7M2QX", 10)).detail).toContain("502");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ return: false, message: "No credit" }) }));
    expect(await sendWhatsappOtp("919845000000", "K7M2QX", 10)).toEqual({ ok: false, detail: "No credit" });

    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network down")));
    await expect(sendWhatsappOtp("919845000000", "K7M2QX", 10)).resolves.toMatchObject({ ok: false });
  });

  it("does nothing, and says what is missing, when it is not set up", async () => {
    process.env.FAST2SMS_API_KEY = "test-key";
    delete process.env.FAST2SMS_OTP_ID;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const result = await sendWhatsappOtp("919845000000", "K7M2QX", 10);
    expect(result.ok).toBe(false);
    expect(result.detail).toContain("FAST2SMS_OTP_ID");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
