import { useState } from "react";

import type { Booking } from "../../../lib/types";
import { extractErrorMessage } from "../../../shared/api/client";
import { Dialog } from "../../../shared/ui/Dialog";
import { Button, ErrorText, Field, Input, Select } from "../../../shared/ui/ui";
import { useBookingAvailability, useConfirmBooking, useCreateBooking, useTablesForBooking } from "../queries";
import { formatDate, formatSlot } from "../format";

/** Staff's own booking. `pickDate` adds a date field (the POS); the Bookings page books the day it shows. */
export function NewBookingDialog({
  date: initialDate,
  onClose,
  pickDate = false,
  onDone,
}: {
  date: string;
  onClose: () => void;
  pickDate?: boolean;
  onDone?: (name: string) => void;
}) {
  const [date, setDate] = useState(initialDate);
  const availability = useBookingAvailability(date);
  const create = useCreateBooking();
  const [customerName, setCustomerName] = useState("");
  const [phone, setPhone] = useState("");
  const [partySize, setPartySize] = useState(2);
  const [slotStart, setSlotStart] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);

  const openSlots = (availability.data ?? []).filter((s) => s.available);

  return (
    <Dialog
      open
      onClose={onClose}
      title="New booking"
      description={formatDate(date)}
      onSubmit={async (e) => {
        e.preventDefault();
        setError(null);
        if (!slotStart) {
          setError("Choose a time slot");
          return;
        }
        try {
          await create.mutateAsync({
            customerName: customerName.trim(),
            phone: phone.trim(),
            partySize,
            bookingDate: date,
            slotStart,
            notes: notes.trim() || undefined,
          });
          onDone?.(customerName.trim());
          onClose();
        } catch (err) {
          setError(extractErrorMessage(err));
        }
      }}
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={create.isPending}>
            Book table
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        {pickDate && (
          <Field label="Date" htmlFor="booking-date" className="sm:col-span-2">
            <Input
              id="booking-date"
              type="date"
              required
              min={initialDate}
              value={date}
              onChange={(e) => {
                setDate(e.target.value || initialDate);
                setSlotStart("");
              }}
            />
          </Field>
        )}
        <Field label="Guest name" htmlFor="booking-name">
          <Input id="booking-name" required value={customerName} onChange={(e) => setCustomerName(e.target.value)} />
        </Field>
        <Field label="Contact number" htmlFor="booking-phone" hint="Mandatory - used to confirm the booking">
          <Input
            id="booking-phone"
            required
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            autoFocus={false}
          />
        </Field>
        <Field label="Party size" htmlFor="booking-party">
          <Input
            id="booking-party"
            type="number"
            min={1}
            max={100}
            required
            value={partySize}
            onChange={(e) => setPartySize(Number(e.target.value))}
          />
        </Field>
        <Field label="Time slot" htmlFor="booking-slot">
          <Select id="booking-slot" required value={slotStart} onChange={(e) => setSlotStart(e.target.value)}>
            <option value="" disabled>
              {availability.isLoading ? "Loading slots..." : openSlots.length === 0 ? "No slots available" : "Choose a slot"}
            </option>
            {openSlots.map((s) => (
              <option key={s.slotStart} value={s.slotStart}>
                {s.slotStart} - {s.slotEnd} ({s.remaining} table{s.remaining === 1 ? "" : "s"} free)
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Notes" htmlFor="booking-notes" className="sm:col-span-2">
          <Input id="booking-notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional" />
        </Field>
      </div>
      <ErrorText>{error}</ErrorText>
    </Dialog>
  );
}

export function ConfirmBookingDialog({
  booking,
  onClose,
  onDone,
}: {
  booking: Pick<Booking, "_id" | "customerName" | "slotStart" | "slotEnd">;
  onClose: () => void;
  onDone?: () => void;
}) {
  const tables = useTablesForBooking(booking._id);
  const confirm = useConfirmBooking();
  const [tableId, setTableId] = useState("");
  const [error, setError] = useState<string | null>(null);

  return (
    <Dialog
      open
      onClose={onClose}
      title={`Confirm ${booking.customerName}'s booking`}
      description={formatSlot(booking.slotStart, booking.slotEnd)}
      size="sm"
      onSubmit={async (e) => {
        e.preventDefault();
        setError(null);
        if (!tableId) {
          setError("Choose a table");
          return;
        }
        try {
          await confirm.mutateAsync({ id: booking._id, tableId });
          onDone?.();
          onClose();
        } catch (err) {
          setError(extractErrorMessage(err));
        }
      }}
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={confirm.isPending}>
            Confirm booking
          </Button>
        </>
      }
    >
      <Field label="Table" htmlFor="confirm-table">
        <Select id="confirm-table" required value={tableId} onChange={(e) => setTableId(e.target.value)}>
          <option value="" disabled>
            {tables.isLoading ? "Loading tables..." : "Choose a table"}
          </option>
          {(tables.data ?? []).map((t) => (
            <option key={t.tableId} value={t.tableId} disabled={!t.available}>
              {t.code}
              {t.available ? "" : " (booked in this slot)"}
            </option>
          ))}
        </Select>
      </Field>
      <ErrorText>{error}</ErrorText>
    </Dialog>
  );
}

