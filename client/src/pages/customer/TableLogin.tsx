import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import QrScanner from "qr-scanner";

import { GuestBookingForm } from "../../features/bookings/components/GuestBookingForm";
import { formatSlotLabel, type BookingDone } from "../../features/bookings/format";
import { BrandName } from "../../shared/ui/BrandName";
import type {
  BookingSettings,
  RestaurantNamePart,
  TableLoginSettings,
  TableRow,
} from "../../lib/types";
import { useTableSession } from "../../lib/useTableSession";
import { blockText, inAppBrowser, locationBlock, positionErrorText, readBestPosition } from "../../features/tables/geo";
import {
  activateStoredAuth,
  api,
  clearExpiredFlag,
  extractErrorMessage,
  setActiveAuth,
  storeToken,
  wasSessionExpired,
} from "../../shared/api/client";

import "../../styles/order.css";

/**
 * The printed table QR encodes a full URL like ".../order?t=<token>" (see admin QrCodes.tsx).
 * A camera scan decodes that same string, so pull the "t" param back out of it - falling back
 * to treating the whole scanned text as the token itself, in case it's ever just the bare value.
 */
function extractQrTokenFromScan(text: string): string {
  try {
    const url = new URL(text, window.location.origin);
    const t = url.searchParams.get("t");
    if (t) return t;
  } catch {
    /* not a parseable URL - fall through to the raw-text fallback below */
  }
  return text.trim();
}

/** "14:30" -> "2:30 PM", for the slot picker boxes. */
export default function TableLogin() {
  const [searchParams] = useSearchParams();
  const urlQrToken = searchParams.get("t") || "";
  const [sessionExpired] = useState(
    () => searchParams.get("expired") === "1" || wasSessionExpired("table"),
  );
  const [code, setCode] = useState(() => searchParams.get("code") || "");
  const [password, setPassword] = useState("");
  const [showPin, setShowPin] = useState(false);
  const [available, setAvailable] = useState<TableRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [brand, setBrand] = useState<{ name: string; logoUrl: string; nameStyle?: RestaurantNamePart[] }>({
    name: "Benne Kaffi",
    logoUrl: "",
  });
  const [needsOrderChoice, setNeedsOrderChoice] = useState(false);
  // In-page camera QR scanning, as an alternative to arriving via a scanned-elsewhere link
  // (?t=) or typing the code+PIN by hand. Once a scan succeeds, its token is kept here and
  // treated exactly like a URL-provided one everywhere else (retry, the continue/new-order
  // choice, etc.) via `qrToken` below - only the *source* of the token differs.
  const [scannedToken, setScannedToken] = useState("");
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scannerError, setScannerError] = useState<string | null>(null);
  const [cameraAvailable, setCameraAvailable] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const qrScannerRef = useRef<QrScanner | null>(null);
  const navigate = useNavigate();
  const session = useTableSession();
  const qrToken = urlQrToken || scannedToken;

  // Prebooking - a guest can reserve a table for a later time slot without needing to be at a
  // table (or logged in) at all. Staff then confirm it and assign a table from the admin side.
  const [bookingSettings, setBookingSettings] =
    useState<BookingSettings | null>(null);
  const [bookingOpen, setBookingOpen] = useState(false);
  const [bkDone, setBkDone] = useState<BookingDone | null>(null);
  // Defaults to true so the button doesn't flash away then back while this loads.
  const [allowQrScan, setAllowQrScan] = useState(true);
  // The admin can turn either way of signing in to a table off.
  const [allowQrLogin, setAllowQrLogin] = useState(true);
  const [allowPinLogin, setAllowPinLogin] = useState(true);
  // The owner can require the phone's location for a QR sign-in: the server says so, and the guest shares it.
  const [locationAsk, setLocationAsk] = useState<{ kind: string; message: string; token: string } | null>(null);
  const [locating, setLocating] = useState(false);
  const lastLocation = useRef<{ lat: number; lng: number; accuracy: number } | null>(null);

  useEffect(() => {
    api
      .get<{
        name?: string;
        nameStyle?: RestaurantNamePart[];
        logoUrl?: string;
        serviceFlow?: string;
        tableLoginSettings?: TableLoginSettings;
      }>("/restaurant/public")
      .then((res) => {
        setBrand({
          name: res.data.name || "Benne Kaffi",
          nameStyle: res.data.nameStyle,
          logoUrl: res.data.logoUrl || "",
        });
        setAllowQrScan(res.data.tableLoginSettings?.allowQrScan ?? true);
        setAllowQrLogin(res.data.tableLoginSettings?.allowQrLogin ?? true);
        setAllowPinLogin(res.data.tableLoginSettings?.allowPinLogin ?? true);
      })
      .catch(() => {});
  }, []);

  // Camera access (getUserMedia/enumerateDevices) only exists in a "secure context" - HTTPS,
  // or the special case of "localhost". Loaded over plain HTTP via a LAN IP (e.g. a phone
  // opening the Docker deployment's http://192.168.x.x:8080 during local testing), the browser
  // doesn't expose navigator.mediaDevices at all, so QrScanner.hasCamera() harmlessly resolves
  // to false regardless of whether a camera actually exists - the button then just vanishes
  // with no explanation ("not able to see the QR scan option"). Distinguish that case so the
  // guest (or whoever's testing it) sees why, instead of a silently missing button.
  const insecureContext =
    typeof window !== "undefined" && !window.isSecureContext;

  // Only offer "Scan QR code" where a camera can plausibly exist - avoids a button that would
  // just fail on a desktop with no webcam.
  useEffect(() => {
    if (insecureContext) return;
    QrScanner.hasCamera()
      .then(setCameraAvailable)
      .catch(() => setCameraAvailable(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const OWN_TABLE_OCCUPIED_MESSAGE =
    "You already have an order in progress at this table";

  async function attemptLogin(
    opts: {
      startNewOrder?: boolean;
      continueOrder?: boolean;
      qrTokenOverride?: string;
      location?: { lat: number; lng: number; accuracy: number };
    } = {},
  ) {
    const tokenToUse = opts.qrTokenOverride ?? qrToken;
    const location = opts.location ?? lastLocation.current;
    setError(null);
    setLocationAsk(null);
    setNeedsOrderChoice(false);
    setLoading(true);
    // A guest who is following an order by token number and scans a table: give that table to the order if it
    // is free, otherwise just show the order status.
    if (tokenToUse && session.via === "token" && session.orderId) {
      try {
        const res = await api.post("/auth/table/token-seat", {
          token: tokenToUse,
        });
        storeToken("table", res.data.token);
        setActiveAuth({ role: "table", token: res.data.token });
        navigate("/order/menu", { replace: true });
      } catch (err) {
        navigate("/order/invoice", {
          replace: true,
          state: { notice: extractErrorMessage(err) },
        });
      }
      return;
    }
    try {
      const res = await api.post("/auth/table/login", {
        ...(tokenToUse ? { token: tokenToUse } : { code, password }),
        ...(session.tableId ? { currentTableId: session.tableId } : {}),
        ...(opts.startNewOrder ? { startNewOrder: true } : {}),
        ...(opts.continueOrder ? { continueOrder: true } : {}),
        ...(tokenToUse && location ? { location } : {}),
      });
      storeToken("table", res.data.token);
      setActiveAuth({ role: "table", token: res.data.token });
      try {
        localStorage.setItem(
          "selforder_table_code",
          res.data.table?.code || code,
        );
      } catch {
        /* ignore */
      }
      navigate("/order/menu");
    } catch (err) {
      const message = extractErrorMessage(err);
      const locationKind = (err as { response?: { data?: { location?: string } } }).response?.data?.location;
      if (tokenToUse && locationKind) {
        // The QR sign-in needs the phone to be at the restaurant: ask for (or again for) the location.
        setLocationAsk({ kind: locationKind, message, token: tokenToUse });
        setLoading(false);
        return;
      }
      if (message === OWN_TABLE_OCCUPIED_MESSAGE) {
        // Own table, still occupied - let the guest choose rather than guessing.
        setNeedsOrderChoice(true);
        setLoading(false);
        return;
      }
      if (tokenToUse && session.tableId) {
        navigate("/order/menu", { replace: true });
        return;
      }
      setError(message);
      setLoading(false);
    }
  }

  async function shareLocation() {
    if (!locationAsk) return;
    const ask = locationAsk;
    setLocating(true);
    try {
      // Waits for a good (GPS) fix for a few seconds, and falls back to a normal reading indoors.
      const location = await readBestPosition({ goodEnoughMeters: 30, maxWaitMs: 12_000 });
      lastLocation.current = location;
      await attemptLogin({ qrTokenOverride: ask.token, location });
    } catch (err) {
      setLocationAsk({ ...ask, kind: "error", message: positionErrorText(err, true) });
    } finally {
      setLocating(false);
    }
  }

  function continueExistingOrder() {
    if (session.tableId) {
      navigate("/order/menu", { replace: true });
      return;
    }
    attemptLogin({ continueOrder: true });
  }

  function stopScanner() {
    qrScannerRef.current?.stop();
    qrScannerRef.current?.destroy();
    qrScannerRef.current = null;
  }

  function closeScanner() {
    stopScanner();
    setScannerOpen(false);
  }

  function openScanner() {
    setScannerError(null);
    setError(null);
    setScannerOpen(true);
  }

  // Starts the camera once the <video> element for it exists (i.e. once scannerOpen renders
  // the overlay), and always tears it down again on close/unmount - a live camera stream left
  // running would keep draining the guest's battery and showing the "camera in use" indicator.
  useEffect(() => {
    if (!scannerOpen || !videoRef.current) return;
    const scanner = new QrScanner(
      videoRef.current,
      (result) => {
        const token = extractQrTokenFromScan(result.data);
        closeScanner();
        setScannedToken(token);
        attemptLogin({ qrTokenOverride: token });
      },
      {
        preferredCamera: "environment",
        highlightScanRegion: true,
        highlightCodeOutline: true,
        onDecodeError: () => {
          /* fires continuously while no code is in frame - not a real error */
        },
      },
    );
    qrScannerRef.current = scanner;
    scanner.start().catch(() => {
      setScannerError(
        "Couldn't access the camera. Check your browser's camera permission and try again.",
      );
    });
    return stopScanner;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scannerOpen]);

  // Sign in from a QR link only once per page load: a second sign-in would start another session and leave the
  // first one holding the table with nobody able to leave it (React runs effects twice in development).
  const autoLoginStarted = useRef(false);

  useEffect(() => {
    clearExpiredFlag("table");
    const token = activateStoredAuth("table");

    if (qrToken) {
      if (autoLoginStarted.current) return;
      autoLoginStarted.current = true;
      attemptLogin();
      return;
    }

    if (token && !sessionExpired) {
      if (session.tableId) navigate("/order/menu", { replace: true });
      else if (session.orderId) navigate("/order/invoice", { replace: true });
      return;
    }

    api
      .get<TableRow[]>("/tables/available")
      .then((res) => setAvailable(res.data))
      .catch(() => setAvailable([]));
    api
      .get<BookingSettings>("/bookings/public/settings")
      .then((res) => setBookingSettings(res.data))
      .catch(() => setBookingSettings(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function openBooking() {
    setBkDone(null);
    setBookingOpen(true);
  }

  function closeBooking() {
    setBookingOpen(false);
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    attemptLogin();
  }

  return (
    <div className="order-page">
      <header className="order-header">
        <div className="container order-header__inner">
          <a className="order-header__brand" href="/">
            {brand.logoUrl ? (
              <img
                className="order-header__logo"
                src={brand.logoUrl}
                alt=""
                width={40}
                height={40}
              />
            ) : (
              <span
                className="order-header__logo"
                aria-hidden
                style={{
                  display: "grid",
                  placeItems: "center",
                  background: "var(--color-primary-tint)",
                  fontSize: 20,
                }}
              >
                ☕
              </span>
            )}
            <span className="order-header__name">
              <BrandName name={brand.name} parts={brand.nameStyle} />
            </span>
          </a>
          <a className="order-header__back" href="/">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M19 12H5" />
              <path d="M12 19l-7-7 7-7" />
            </svg>
            Back to site
          </a>
        </div>
      </header>

      <main className="order">
        <div className="order__layout">
          <aside className="order__aside">
            {brand.logoUrl ? (
              <img
                className="order__aside-art order__aside-art--logo"
                src={brand.logoUrl}
                alt=""
                aria-hidden
              />
            ) : (
              <div className="order__aside-art" aria-hidden>
                ☕
              </div>
            )}
            <div className="order__aside-copy">
              <p className="order__aside-eyebrow">Dine-in ordering</p>
              <h2 className="order__aside-title">Order from your table</h2>
              <p className="order__aside-text">
                Sign in with the code on your table and we'll bring your kaffi
                and dosas straight to you.
              </p>
              <ul className="order__perks">
                <li className="order__perk">
                  No queue, no waving for the waiter
                </li>
                <li className="order__perk">Live menu with today's specials</li>
                <li className="order__perk">
                  Pay at the table when you're done
                </li>
              </ul>
            </div>
          </aside>

          <section className="order__panel">
            <form className="order-form" onSubmit={submit} noValidate>
              <ol className="stepper" aria-label="Progress">
                <li
                  className="stepper__step stepper__step--active"
                  aria-current="step"
                >
                  <span className="stepper__num" aria-hidden>
                    1
                  </span>
                  <span className="stepper__label">Your table</span>
                </li>
                <li className="stepper__step">
                  <span className="stepper__num" aria-hidden>
                    2
                  </span>
                  <span className="stepper__label">Your visit</span>
                </li>
              </ol>

              <h1 className="step__title">Welcome</h1>
              <p className="step__lead">
                {allowPinLogin
                  ? "Enter your table code and PIN to start ordering."
                  : allowQrLogin
                    ? "Scan the QR code on your table to start ordering."
                    : "Welcome to our restaurant."}
              </p>

              {sessionExpired && (
                <p className="order-note order-note--warn">
                  Your session has ended. Please scan the QR code again or sign
                  in to continue.
                </p>
              )}
              {qrToken && !error && !needsOrderChoice && !locationAsk && (
                <p className="order-note order-note--info">
                  Table identified from QR code — signing you in…
                </p>
              )}
              {error && <p className="order-note order-note--error">{error}</p>}

              {locationAsk && (
                <div className="order-choice" data-testid="location-ask">
                  <p
                    className={`order-note ${locationAsk.kind === "required" ? "order-note--info" : "order-note--warn"}`}
                  >
                    {locationAsk.kind === "required"
                      ? "To sign in with the table QR code, please share your location so we can check you're at the restaurant."
                      : locationAsk.message}
                  </p>
                  {(() => {
                    const block = locationBlock() ?? (inAppBrowser() ? "in-app" : null);
                    return block ? (
                      <p className="order-note order-note--warn" data-testid="location-block">
                        {blockText(block)}
                      </p>
                    ) : null;
                  })()}
                  <div className="order-choice__actions">
                    <button
                      className="btn btn--primary btn--lg btn--block"
                      type="button"
                      onClick={shareLocation}
                      disabled={locating || loading}
                    >
                      {locating
                        ? "Finding your location… (a few seconds)"
                        : locationAsk.kind === "required"
                          ? "Share location"
                          : "Try again"}
                    </button>
                  </div>
                  <p className="order-note">We only use it to check you're here. It isn't saved.</p>
                </div>
              )}

              {needsOrderChoice && (
                <div className="order-choice">
                  <p className="order-note order-note--info">
                    You already have an order in progress at this table. Would
                    you like to continue it, or start a new order?
                  </p>
                  <div className="order-choice__actions">
                    <button
                      className="btn btn--primary btn--lg btn--block"
                      type="button"
                      onClick={continueExistingOrder}
                      disabled={loading}
                    >
                      Continue my order
                    </button>
                    <button
                      className="btn btn--secondary btn--lg btn--block"
                      type="button"
                      onClick={() => attemptLogin({ startNewOrder: true })}
                      disabled={loading}
                    >
                      {loading ? "Starting…" : "Start a new order"}
                    </button>
                  </div>
                </div>
              )}

              {!qrToken && !needsOrderChoice && (
                <>
                  {allowQrLogin && allowQrScan && cameraAvailable && (
                    <>
                      <button
                        type="button"
                        className="btn btn--primary btn--lg btn--block"
                        onClick={openScanner}
                      >
                        <svg
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                          style={{ width: 20, height: 20 }}
                        >
                          <path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2" />
                          <rect x="7" y="7" width="10" height="10" rx="1" />
                        </svg>
                        Scan table QR code
                      </button>
                      {allowPinLogin && (
                        <p className="field__divider">
                          or enter your table code and PIN
                        </p>
                      )}
                    </>
                  )}
                  {allowQrLogin && allowQrScan && insecureContext && (
                    <p className="order-note order-note--warn">
                      Camera scanning needs a secure (https) connection, so it
                      isn't available here - enter your table code and PIN below
                      instead.
                    </p>
                  )}

                  {!allowQrLogin && !allowPinLogin && (
                    <p className="order-note order-note--info">
                      Table sign-in is switched off. Please ask our staff to
                      place your order.
                    </p>
                  )}
                  {allowPinLogin && (
                    <>
                      <div className="field">
                        <label className="field__label" htmlFor="table-code">
                          Table code
                        </label>
                        <input
                          className="field__input field__input--code"
                          id="table-code"
                          type="text"
                          autoComplete="off"
                          autoCapitalize="characters"
                          spellCheck={false}
                          placeholder="e.g. tbl1"
                          value={code}
                          onChange={(e) => setCode(e.target.value)}
                          required
                        />
                      </div>

                      <div className="field">
                        <label className="field__label" htmlFor="pin">
                          PIN
                        </label>
                        <div className="field__pin">
                          <input
                            className="field__input field__input--pin"
                            id="pin"
                            type={showPin ? "text" : "password"}
                            inputMode="text"
                            autoCapitalize="none"
                            autoCorrect="off"
                            spellCheck={false}
                            autoComplete="one-time-code"
                            placeholder="e.g. A1B2"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            required
                          />
                          <button
                            className="field__toggle"
                            type="button"
                            aria-label={showPin ? "Hide PIN" : "Show PIN"}
                            aria-pressed={showPin}
                            onClick={() => setShowPin((v) => !v)}
                          >
                            {showPin ? (
                              <svg
                                className="field__toggle-icon"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                aria-hidden="true"
                              >
                                <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
                                <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
                                <path d="M14.12 14.12a3 3 0 1 1-4.24-4.24" />
                                <path d="M1 1l22 22" />
                              </svg>
                            ) : (
                              <svg
                                className="field__toggle-icon"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                aria-hidden="true"
                              >
                                <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                                <circle cx="12" cy="12" r="3" />
                              </svg>
                            )}
                          </button>
                        </div>
                        <p className="field__hint">
                          The PIN is printed on the card on your table.
                        </p>
                      </div>

                      <button
                        className="btn btn--primary btn--lg btn--block"
                        type="submit"
                        disabled={loading}
                      >
                        {loading ? "Signing in…" : "Sign in"}
                      </button>

                      {available.length > 0 && (
                        <div className="tables">
                          <div className="tables__head">
                            <p className="tables__title">Available tables</p>
                            <p className="tables__hint">
                              Tap to fill in your code
                            </p>
                          </div>
                          <ul
                            className="tables__list"
                            aria-label="Available tables"
                          >
                            {available.map((t) => (
                              <li key={t._id}>
                                <button
                                  type="button"
                                  className="table-chip"
                                  onClick={() => setCode(t.code)}
                                >
                                  <span className="table-chip__code">
                                    {t.code}
                                  </span>
                                </button>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </>
                  )}

                  {bookingSettings?.enabled && (
                    <>
                      {(allowPinLogin || allowQrLogin) && (
                        <p className="field__divider">or</p>
                      )}
                      <button
                        type="button"
                        className="btn btn--secondary btn--lg btn--block"
                        onClick={openBooking}
                      >
                        Reserve a table for later
                      </button>
                    </>
                  )}
                </>
              )}

              {qrToken && error && !needsOrderChoice && (
                <button
                  className="btn btn--primary btn--lg btn--block"
                  type="button"
                  onClick={() => attemptLogin()}
                  disabled={loading}
                >
                  {loading ? "Signing in…" : "Try again"}
                </button>
              )}
            </form>
          </section>
        </div>
      </main>

      <footer className="order-footer">
        <p className="order-footer__copy">
          © {new Date().getFullYear()} {brand.name} · Taste of Bengaluru
        </p>
      </footer>

      {scannerOpen && (
        <div
          className="scanner-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Scan table QR code"
        >
          <div className="scanner-overlay__inner">
            <div className="scanner-overlay__head">
              <p className="scanner-overlay__title">
                Scan the QR code on your table
              </p>
              <button
                type="button"
                className="scanner-overlay__close"
                onClick={closeScanner}
                aria-label="Close scanner"
              >
                ✕
              </button>
            </div>
            <div className="scanner-overlay__video-wrap">
              {/* muted+playsInline are required for iOS Safari to auto-play the camera stream inline. */}
              <video
                ref={videoRef}
                className="scanner-overlay__video"
                muted
                playsInline
              />
            </div>
            {scannerError ? (
              <p className="order-note order-note--error">{scannerError}</p>
            ) : (
              <p className="scanner-overlay__hint">
                Line the QR code up inside the frame.
              </p>
            )}
            <button
              type="button"
              className="btn btn--secondary btn--lg btn--block"
              onClick={closeScanner}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {bookingOpen && (
        <div
          className="scanner-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Reserve a table"
        >
          <div className="scanner-overlay__inner">
            <div className="scanner-overlay__head">
              <p className="scanner-overlay__title">
                {bkDone ? "Booking requested" : "Reserve a table"}
              </p>
              <button
                type="button"
                className="scanner-overlay__close"
                onClick={closeBooking}
                aria-label="Close"
              >
                ✕
              </button>
            </div>

            {bkDone ? (
              <>
                <p className="order-note order-note--info">
                  Thanks, {bkDone.name}! We have your request for {bkDone.date} at {formatSlotLabel(bkDone.slot)}. We will text{" "}
                  {bkDone.phone} once your table is confirmed.
                </p>
                <button
                  type="button"
                  className="btn btn--primary btn--lg btn--block"
                  onClick={closeBooking}
                >
                  Done
                </button>
              </>
            ) : (
              bookingSettings && <GuestBookingForm settings={bookingSettings} source="table" onDone={setBkDone} />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
