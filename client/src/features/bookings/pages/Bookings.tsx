import { useMemo, useState } from "react";

import { useCanEdit } from "../../../lib/adminAuth";
import type { BookingSettings } from "../../../lib/types";
import { extractErrorMessage } from "../../../shared/api/client";
import { usePageTour, type TourStep } from "../../../shared/ui/PageTour";
import { Button, Card, ErrorText, Field, Input, PageHeader, Switch } from "../../../shared/ui/ui";
import { useBookingSettings, useSaveBookingSettings } from "../queries";
import { BookingAlertsCard } from "../components/BookingAlertsCard";
import { BookingsBrowser } from "../components/BookingsBrowser";

function SettingsCard({ canEdit }: { canEdit: boolean }) {
  const settings = useBookingSettings();
  const save = useSaveBookingSettings();
  const [draft, setDraft] = useState<BookingSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const form = draft ?? settings.data;
  if (!form) return null;

  const set = (patch: Partial<BookingSettings>) => {
    setSaved(false);
    setDraft({ ...form, ...patch });
  };

  return (
    <Card data-tour="booking-settings">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-slate-900">Booking settings</h2>
        <div className="flex items-center gap-3">
          <label htmlFor="booking-enabled" className="text-sm font-medium text-slate-700">
            Take table bookings
          </label>
          <Switch id="booking-enabled" disabled={!canEdit} checked={form.enabled} onChange={(v) => set({ enabled: v })} />
        </div>
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <Field label="Opens at" htmlFor="booking-open">
          <Input
            id="booking-open"
            type="time"
            disabled={!canEdit}
            value={form.openTime}
            onChange={(e) => set({ openTime: e.target.value })}
          />
        </Field>
        <Field label="Closes at" htmlFor="booking-close">
          <Input
            id="booking-close"
            type="time"
            disabled={!canEdit}
            value={form.closeTime}
            onChange={(e) => set({ closeTime: e.target.value })}
          />
        </Field>
        <Field label="Slot length (minutes)" htmlFor="booking-slot-minutes">
          <Input
            id="booking-slot-minutes"
            type="number"
            min={5}
            max={240}
            disabled={!canEdit}
            value={form.slotMinutes}
            onChange={(e) => set({ slotMinutes: Number(e.target.value) })}
          />
        </Field>
      </div>
      <h3 className="mt-4 text-sm font-semibold text-slate-900">Booking online (the website and the table sign-in page)</h3>
      <p className="text-xs text-slate-500">Staff can still book any free time here, whatever these say.</p>
      <div className="mt-2 grid gap-3 sm:grid-cols-3">
        <Field label="Book up to (days ahead)" htmlFor="booking-days-ahead" hint="1 to 180 days">
          <Input
            id="booking-days-ahead"
            type="number"
            min={1}
            max={180}
            disabled={!canEdit}
            value={form.maxDaysAhead ?? 30}
            onChange={(e) => set({ maxDaysAhead: Number(e.target.value) })}
          />
        </Field>
        <Field label="Minimum notice (minutes)" htmlFor="booking-notice" hint="Times sooner than this show as Not available. 0 to 1440.">
          <Input
            id="booking-notice"
            type="number"
            min={0}
            max={1440}
            step={15}
            disabled={!canEdit}
            value={form.minNoticeMinutes ?? 60}
            onChange={(e) => set({ minNoticeMinutes: Number(e.target.value) })}
          />
        </Field>
        <Field label="Largest party online" htmlFor="booking-max-party" hint="Bigger groups are asked to call. 1 to 100.">
          <Input
            id="booking-max-party"
            type="number"
            min={1}
            max={100}
            disabled={!canEdit}
            value={form.maxPartySize ?? 10}
            onChange={(e) => set({ maxPartySize: Number(e.target.value) })}
          />
        </Field>
      </div>
      <div className="mt-4 flex items-start justify-between gap-3 rounded-lg bg-slate-50 p-3">
        <div>
          <label htmlFor="booking-show-pos" className="text-sm font-semibold text-slate-900">
            Show bookings in the POS
          </label>
          <p className="text-xs text-slate-500">
            A Bookings button in the POS lists today's and the next 6 days' bookings, and the cashier seats a booked party
            at its table. Off: the POS has no Bookings button (Reserved marks on the tables still show).
          </p>
        </div>
        <Switch
          id="booking-show-pos"
          disabled={!canEdit}
          checked={form.showInPos !== false}
          onChange={(v) => set({ showInPos: v })}
        />
      </div>
      <ErrorText>{error}</ErrorText>
      {canEdit && (
        <div className="mt-3 flex items-center gap-3">
          <Button
            type="button"
            disabled={save.isPending || !draft}
            onClick={async () => {
              setError(null);
              try {
                await save.mutateAsync(form);
                setDraft(null);
                setSaved(true);
              } catch (err) {
                setError(extractErrorMessage(err));
              }
            }}
          >
            Save settings
          </Button>
          {saved && <span className="text-sm font-medium text-emerald-700">Saved</span>}
        </div>
      )}
    </Card>
  );
}

export default function Bookings() {
  const canEdit = useCanEdit("bookings");

  const tourSteps: TourStep[] = useMemo(
    () => [
      {
        target: "booking-settings",
        title: "Booking settings",
        description: "Turn bookings on or off, and set the hours and slot length guests can book into.",
      },
      ...(canEdit
        ? [
            {
              target: "booking-new",
              title: "New booking",
              description: "Take a booking over the phone or in person - pick an open time slot and a party size.",
            },
          ]
        : []),
      {
        target: "booking-list",
        title: "Requests, upcoming and history",
        description:
          "Requests lists every booking still to be confirmed, Upcoming what is coming up day by day, By date one day, and History what happened to past bookings. Confirm a booking to a table, seat the guest when they arrive, or mark it cancelled/no-show.",
      },
    ],
    [canEdit]
  );
  usePageTour(tourSteps);

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 sm:gap-6">
      <PageHeader
        title="Table Bookings"
        description="Bookings are taken over the phone or in person. A confirmed booking holds its table until the guest is seated."
      />
      <SettingsCard canEdit={canEdit} />
      <BookingAlertsCard canEdit={canEdit} />
      <BookingsBrowser canEdit={canEdit} />
    </div>
  );
}
