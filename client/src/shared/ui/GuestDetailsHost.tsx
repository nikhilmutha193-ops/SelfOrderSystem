import { useState, useSyncExternalStore } from "react";

import { loadRequiredDetails } from "../../lib/requiredDetails";
import type { RequiredDetails } from "../../lib/types";
import { BirthdayFields } from "./BirthdayFields";
import { Dialog } from "./Dialog";
import { Button, Input } from "./ui";

/** What staff typed for the guest. Every field is optional: staff can skip all of it. */
export interface StaffGuestDetails {
  customerName?: string;
  members?: number;
  customerPhone?: string;
  /** "MM-DD" */
  customerBirthday?: string;
}

/** Details the screen already has (the captain's guest count, a phone typed in Customer details). */
export interface KnownDetails {
  members?: boolean;
  phone?: boolean;
}


interface Pending {
  id: number;
  tableLabel?: string;
  required: RequiredDetails;
  resolve: (details: StaffGuestDetails) => void;
}

let queue: Pending[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

/**
 * Asks staff for the details the admin turned on (name, number of members, phone, date of birth) before the first
 * order of a table is placed, in the POS and the captain app. Details the screen already has are not asked again.
 * Resolves with what was typed, or `{}` when staff skip it (or nothing is switched on).
 */
export async function askGuestDetails(options: { tableLabel?: string; known?: KnownDetails } = {}): Promise<StaffGuestDetails> {
  const required = await loadRequiredDetails();
  const asked: RequiredDetails = {
    name: required.name,
    members: required.members && !options.known?.members,
    phone: required.phone && !options.known?.phone,
    birthday: required.birthday,
  };
  if (!asked.name && !asked.members && !asked.phone && !asked.birthday) return {};
  return new Promise((resolve) => {
    queue = [...queue, { id: nextId++, tableLabel: options.tableLabel, required: asked, resolve }];
    notify();
  });
}

function settle(id: number, details: StaffGuestDetails) {
  const pending = queue.find((p) => p.id === id);
  if (!pending) return;
  queue = queue.filter((p) => p.id !== id);
  pending.resolve(details);
  notify();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const current = () => queue[0] ?? null;

export default function GuestDetailsHost() {
  const pending = useSyncExternalStore(subscribe, current, current);
  if (!pending) return null;
  return <GuestDetailsForm key={pending.id} pending={pending} />;
}

function GuestDetailsForm({ pending }: { pending: Pending }) {
  const { required } = pending;
  const [name, setName] = useState("");
  const [members, setMembers] = useState(2);
  const [phone, setPhone] = useState("");
  const [birthDay, setBirthDay] = useState("");
  const [birthMonth, setBirthMonth] = useState("");

  function submit() {
    settle(pending.id, {
      ...(required.name && name.trim() && { customerName: name.trim() }),
      ...(required.members && { members }),
      ...(required.phone && phone.length === 10 && { customerPhone: `+91 ${phone}` }),
      ...(required.birthday && birthDay && birthMonth && { customerBirthday: `${birthMonth}-${birthDay}` }),
    });
  }

  return (
    <Dialog
      open
      size="sm"
      title="Guest details"
      description={pending.tableLabel ? `${pending.tableLabel} - you can skip this.` : "You can skip this."}
      onClose={() => settle(pending.id, {})}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      footer={
        <>
          <Button type="button" variant="secondary" onClick={() => settle(pending.id, {})}>
            Skip
          </Button>
          <Button type="submit">Continue</Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {required.name && (
          <label className="block text-sm font-medium text-slate-700">
            Guest name
            <Input
              autoFocus
              className="mt-1"
              placeholder="Guest name"
              maxLength={60}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
        )}

        {required.members && (
          <div>
            <span className="block text-sm font-medium text-slate-700">Number of members</span>
            <div className="mt-1 flex items-center gap-2">
              <Button type="button" variant="secondary" disabled={members <= 1} onClick={() => setMembers((m) => m - 1)}>
                −
              </Button>
              <Input
                aria-label="Number of members"
                type="number"
                inputMode="numeric"
                min={1}
                max={12}
                className="text-center"
                value={members}
                onChange={(e) => setMembers(Math.min(12, Math.max(1, Number(e.target.value) || 1)))}
              />
              <Button type="button" variant="secondary" disabled={members >= 12} onClick={() => setMembers((m) => m + 1)}>
                +
              </Button>
            </div>
          </div>
        )}

        {required.phone && (
          <label className="block text-sm font-medium text-slate-700">
            Phone number <span className="font-normal text-slate-400">(optional)</span>
            <div className="mt-1 flex items-center gap-2">
              <span className="text-sm text-slate-500">+91</span>
              <Input
                type="tel"
                inputMode="tel"
                maxLength={10}
                placeholder="98765 43210"
                value={phone}
                onChange={(e) => setPhone(e.target.value.replace(/\D/g, ""))}
              />
            </div>
          </label>
        )}

        {required.birthday && (
          <div>
            <span className="block text-sm font-medium text-slate-700">
              Date of birth <span className="font-normal text-slate-400">(optional)</span>
            </span>
            <div className="mt-1">
              <BirthdayFields
                day={birthDay}
                month={birthMonth}
                onDayChange={setBirthDay}
                onMonthChange={setBirthMonth}
              />
            </div>
          </div>
        )}
      </div>
    </Dialog>
  );
}
