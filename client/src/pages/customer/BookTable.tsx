import { useEffect, useState } from "react";

import { GuestBookingForm } from "../../features/bookings/components/GuestBookingForm";
import { formatSlotLabel, type BookingDone } from "../../features/bookings/format";
import type { BookingSettings, RestaurantNamePart } from "../../lib/types";
import { BrandName } from "../../shared/ui/BrandName";
import { api } from "../../shared/api/client";

import "../../styles/order.css";

interface Branding {
  name: string;
  nameStyle?: RestaurantNamePart[];
  logoUrl: string;
}

/**
 * The page the landing page's "Book a table" button opens: a guest asks for a table ahead of time without signing in.
 * It looks like the table sign-in and feedback pages. The request lands in Admin → Bookings as Pending.
 */
export default function BookTable() {
  const [brand, setBrand] = useState<Branding>({ name: "", logoUrl: "" });
  const [settings, setSettings] = useState<BookingSettings | null | undefined>(undefined);
  const [done, setDone] = useState<BookingDone | null>(null);

  useEffect(() => {
    api
      .get<Branding>("/reviews/public/info")
      .then((res) => setBrand(res.data))
      .catch(() => undefined);
    api
      .get<BookingSettings>("/bookings/public/settings")
      .then((res) => setSettings(res.data))
      .catch(() => setSettings(null));
  }, []);

  return (
    <div className="order-page">
      <header className="order-header">
        <div className="container order-header__inner">
          <a className="order-header__brand" href="/">
            {brand.logoUrl ? (
              <img className="order-header__logo" src={brand.logoUrl} alt="" width={40} height={40} />
            ) : (
              <span
                className="order-header__logo"
                aria-hidden
                style={{ display: "grid", placeItems: "center", background: "var(--color-primary-tint)", fontSize: 20 }}
              >
                ☕
              </span>
            )}
            <span className="order-header__name">
              <BrandName name={brand.name} parts={brand.nameStyle} />
            </span>
          </a>
        </div>
      </header>
      <main className="order">
        <div className="order__layout">
          <aside className="order__aside">
            {brand.logoUrl ? (
              <img className="order__aside-art order__aside-art--logo" src={brand.logoUrl} alt="" aria-hidden />
            ) : (
              <div className="order__aside-art" aria-hidden>
                🍽️
              </div>
            )}
            <div className="order__aside-copy">
              <p className="order__aside-eyebrow">Book a table</p>
              <h2 className="order__aside-title">Reserve your table</h2>
              <p className="order__aside-text">Pick a day and a time. We confirm by text message. No sign-in needed.</p>
            </div>
          </aside>
          <section className="order__panel">
            {settings === undefined ? (
              <p className="step__lead">Loading…</p>
            ) : !settings?.enabled ? (
              <div className="order-form">
                <h1 className="step__title">Table booking is closed</h1>
                <p className="step__lead">We aren't taking bookings online right now. Please call us, or just walk in.</p>
                <a className="btn btn--primary btn--lg btn--block" href="/">
                  Back to the home page
                </a>
              </div>
            ) : done ? (
              <div className="order-form" data-testid="booking-done">
                <h1 className="step__title">Request sent</h1>
                <p className="step__lead">
                  Thanks, {done.name}! We have your request for {done.date} at {formatSlotLabel(done.slot)}. We will text {done.phone}{" "}
                  once your table is confirmed.
                </p>
                <a className="btn btn--primary btn--lg btn--block" href="/">
                  Back to the home page
                </a>
              </div>
            ) : (
              <GuestBookingForm
                settings={settings}
                source="website"
                onDone={setDone}
                heading={
                  <>
                    <h1 className="step__title">Book a table</h1>
                    <p className="step__lead">Times that are taken show as Not available.</p>
                  </>
                }
              />
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
