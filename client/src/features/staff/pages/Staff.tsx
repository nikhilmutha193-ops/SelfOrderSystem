import { Camera, Fingerprint, FileText, Pencil, Plus, Trash2, Wallet, X } from "lucide-react";
import { useMemo, useRef, useState } from "react";

import { useCanEdit } from "../../../lib/adminAuth";
import { todayIst } from "../../../lib/istDate";
import { extractErrorMessage } from "../../../shared/api/client";
import { MONEY, sheet, type ExcelColumn } from "../../../shared/export/excel";
import { confirmDialog } from "../../../shared/ui/confirm";
import { Dialog } from "../../../shared/ui/Dialog";
import { ExcelButton } from "../../../shared/ui/ExcelButton";
import {
  Alert, Badge, Button, Card, EmptyState, Field, IconButton, Input, Page, PageHeader, Select, Skeleton,
  Switch, Tabs, TableWrap, Textarea, type BadgeTone,
} from "../../../shared/ui/ui";
import { PunchImportDialog } from "../components/PunchImportDialog";
import { compressPhoto } from "../photo";
import { dayThresholds, overtimeFromTimes, statusFromHours, workedHours, workedLabel } from "../time";
import { openPdfInTab } from "../../kitchen/api";
import {
  ADJUSTMENT_LABELS, ID_PROOF_LABELS, STATUS_LABELS, staffApi,
  type Adjustment, type AdjustmentType, type AttendanceRow, type AttendanceStatus, type IdProofType,
  type PayrollRow, type StaffInput, type StaffMember,
} from "../api";
import { useAdjustments, useAttendance, usePayroll, useStaffList, useStaffMutation } from "../queries";

const NO_STAFF: StaffMember[] = [];
const NO_ATT: AttendanceRow[] = [];
const NO_ADJ: Adjustment[] = [];
const inr = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const monthNow = () => todayIst().slice(0, 7);

type Tab = "people" | "attendance" | "payroll";

export default function Staff() {
  const [tab, setTab] = useState<Tab>("people");
  return (
    <Page>
      <PageHeader title="Staff & Payroll" description="Staff details, daily attendance with overtime, and monthly payslips." />
      <Tabs<Tab>
        value={tab}
        onChange={setTab}
        items={[
          { value: "people", label: "Staff" },
          { value: "attendance", label: "Attendance" },
          { value: "payroll", label: "Payroll & payslips" },
        ]}
      />
      {tab === "people" && <PeopleTab />}
      {tab === "attendance" && <AttendanceTab />}
      {tab === "payroll" && <PayrollTab />}
    </Page>
  );
}

/* ---------------------------------- Staff ---------------------------------- */

const BLANK: StaffInput = {
  photo: undefined, workExperience: "", education: "", emergencyName: "", emergencyRelation: "", emergencyPhone: "",
  name: "", designation: "", mobile: "", email: "", currentAddress: "", sameAddress: false, permanentAddress: "",
  idProofType: undefined, idProofNumber: "", joiningDate: todayIst(), active: true, salaryType: "monthly",
  baseSalary: 0, workingDaysPerMonth: 26, dutyHours: 8, overtimeRate: 0, overtimePercent: 100, autoOvertime: true, autoStatus: true, fullDayHours: 0, halfDayHours: 0, notes: "",
};

function PeopleTab() {
  const canEdit = useCanEdit("staff");
  const { data, isLoading } = useStaffList();
  const list = data ?? NO_STAFF;
  const [editing, setEditing] = useState<StaffMember | "new" | null>(null);
  const [showLeft, setShowLeft] = useState(false);
  const remove = useStaffMutation((id: string) => staffApi.remove(id));
  const [error, setError] = useState<string | null>(null);
  const shown = list.filter((s) => showLeft || s.active);

  async function del(s: StaffMember) {
    const ok = await confirmDialog({
      title: `Delete ${s.name}?`,
      message: "Their attendance and bonuses are deleted too. A person with payslips can only be marked as left.",
      confirmLabel: "Delete",
    });
    if (!ok) return;
    setError(null);
    try { await remove.mutateAsync(s._id); } catch (e) { setError(extractErrorMessage(e)); }
  }

  return (
    <div className="flex flex-col gap-4">
      {error && <Alert tone="error" onClose={() => setError(null)}>{error}</Alert>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Switch checked={showLeft} onChange={setShowLeft} label="Show people who left" />
        {canEdit && <Button icon={Plus} onClick={() => setEditing("new")}>Add staff</Button>}
      </div>
      {isLoading ? <Skeleton className="h-40" /> : shown.length === 0 ? (
        <EmptyState title="No staff yet" description="Add the people who work here to track attendance and pay." />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map((s) => (
            <Card key={s._id} className="relative flex flex-col gap-3">
              {canEdit && (
                <div className="absolute top-2 right-2 flex">
                  <IconButton icon={Pencil} label="Edit" size="sm" onClick={() => setEditing(s)} />
                  <IconButton icon={Trash2} label="Delete" size="sm" onClick={() => del(s)} />
                </div>
              )}
              <div className="flex flex-col items-center gap-1 text-center">
                <Avatar name={s.name} photo={s.photo} size={160} />
                <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
                  <span className="font-semibold text-slate-900">{s.name}</span>
                  {!s.active && <Badge tone="gray">Left</Badge>}
                </div>
                <div className="text-sm text-slate-500">{s.designation || "Staff"}</div>
              </div>
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
                <Detail label="Mobile" value={s.mobile} />
                <Detail label="Email" value={s.email} />
                <Detail label="ID proof" value={s.idProofType ? `${ID_PROOF_LABELS[s.idProofType]} ${s.idProofNumber ?? ""}` : undefined} />
                <Detail label="Education" value={s.education} />
                <Detail label="Experience" value={s.workExperience} />
                <Detail label="Joined" value={s.joiningDate} />
                <Detail label="Machine ID" value={s.biometricId} />
                <Detail label="Address" value={s.currentAddress} />
                <Detail label="Emergency" value={s.emergencyName ? `${s.emergencyName}${s.emergencyRelation ? ` (${s.emergencyRelation})` : ""}${s.emergencyPhone ? ` · ${s.emergencyPhone}` : ""}` : s.emergencyPhone} />
              </dl>
            </Card>
          ))}
        </div>
      )}
      {editing && <StaffDialog key={editing === "new" ? "new" : editing._id} staff={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function Avatar({ name, photo, size = 56 }: { name: string; photo?: string; size?: number }) {
  const box = { width: size, height: size, fontSize: size / 2.5 };
  return photo ? (
    <img src={photo} alt={name} style={box} className="shrink-0 rounded-full object-cover ring-1 ring-slate-200" />
  ) : (
    <span style={box} className="flex shrink-0 items-center justify-center rounded-full bg-orange-100 font-semibold text-orange-700">
      {name.trim().slice(0, 1).toUpperCase() || "?"}
    </span>
  );
}

function Detail({ label, value }: { label: string; value?: string }) {
  if (!value?.trim()) return null;
  return (
    <>
      <dt className="text-slate-400">{label}</dt>
      <dd className="min-w-0 break-words text-slate-800">{value}</dd>
    </>
  );
}

function StaffDialog({ staff, onClose }: { staff: StaffMember | null; onClose: () => void }) {
  const [d, setD] = useState<StaffInput>(() => (staff ? { ...BLANK, ...staff } : BLANK));
  const [error, setError] = useState<string | null>(null);
  const save = useStaffMutation((input: StaffInput) =>
    staff ? staffApi.update(staff._id, input) : staffApi.create(input));
  const fileRef = useRef<HTMLInputElement>(null);
  async function pickPhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try { set("photo", await compressPhoto(file)); } catch { setError("That file could not be read as a photo"); }
  }
  const leave = useStaffMutation((id: string) => staffApi.update(id, { leftOn: todayIst() }));
  const set = <K extends keyof StaffInput>(k: K, v: StaffInput[K]) => setD((p) => ({ ...p, [k]: v }));
  const num = (v: string) => (v === "" ? 0 : Number(v));

  async function submit() {
    setError(null);
    try {
      await save.mutateAsync({ ...d, photo: d.photo ?? "", permanentAddress: d.sameAddress ? d.currentAddress : d.permanentAddress });
      onClose();
    } catch (e) { setError(extractErrorMessage(e)); }
  }

  async function markLeft() {
    if (!staff) return;
    const ok = await confirmDialog({ title: `Mark ${staff.name} as left?`, message: "They stay on file for old payslips.", confirmLabel: "Mark as left", tone: "danger" });
    if (!ok) return;
    try { await leave.mutateAsync(staff._id); onClose(); } catch (e) { setError(extractErrorMessage(e)); }
  }

  return (
    <Dialog open onClose={onClose} size="lg" title={staff ? "Edit staff" : "Add staff"} onSubmit={submit}
      footer={<>
        {staff?.active && <Button type="button" variant="secondary" onClick={markLeft}>Mark as left</Button>}
        <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
        <Button type="submit" loading={save.isPending} disabled={!d.name.trim() || !d.mobile.trim()}>Save</Button>
      </>}>
      <div className="flex flex-col gap-4">
        {error && <Alert tone="error">{error}</Alert>}
        <div className="flex items-center gap-4">
          <Avatar name={d.name} photo={d.photo} size={72} />
          <div className="flex flex-wrap gap-2">
            <input ref={fileRef} type="file" accept="image/*" capture="user" hidden onChange={pickPhoto} />
            <Button type="button" variant="secondary" size="sm" icon={Camera} onClick={() => fileRef.current?.click()}>
              {d.photo ? "Change photo" : "Add photo"}
            </Button>
            {d.photo && <Button type="button" variant="ghost" size="sm" onClick={() => set("photo", undefined)}>Remove photo</Button>}
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name" htmlFor="st-name"><Input id="st-name" value={d.name} onChange={(e) => set("name", e.target.value)} /></Field>
          <Field label="Designation" htmlFor="st-des"><Input id="st-des" value={d.designation ?? ""} onChange={(e) => set("designation", e.target.value)} placeholder="Waiter, cook..." /></Field>
          <Field label="Mobile" htmlFor="st-mob"><Input id="st-mob" inputMode="tel" value={d.mobile} onChange={(e) => set("mobile", e.target.value)} /></Field>
          <Field label="Email" htmlFor="st-mail"><Input id="st-mail" type="email" value={d.email ?? ""} onChange={(e) => set("email", e.target.value)} /></Field>
        </div>
        <Field label="Current address" htmlFor="st-cur"><Textarea id="st-cur" rows={2} value={d.currentAddress ?? ""} onChange={(e) => set("currentAddress", e.target.value)} /></Field>
        <Switch checked={d.sameAddress} onChange={(v) => set("sameAddress", v)} label="Permanent address is the same" />
        {!d.sameAddress && (
          <Field label="Permanent address" htmlFor="st-perm"><Textarea id="st-perm" rows={2} value={d.permanentAddress ?? ""} onChange={(e) => set("permanentAddress", e.target.value)} /></Field>
        )}
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="ID proof" htmlFor="st-idt">
            <Select id="st-idt" value={d.idProofType ?? ""} onChange={(e) => set("idProofType", (e.target.value || undefined) as IdProofType | undefined)}>
              <option value="">None</option>
              {Object.entries(ID_PROOF_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select>
          </Field>
          <Field label="ID number" htmlFor="st-idn" className="sm:col-span-2"><Input id="st-idn" value={d.idProofNumber ?? ""} onChange={(e) => set("idProofNumber", e.target.value)} /></Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Joining date" htmlFor="st-join"><Input id="st-join" type="date" value={d.joiningDate ?? ""} onChange={(e) => set("joiningDate", e.target.value || undefined)} /></Field>
          <Field label="Biometric machine ID" htmlFor="st-bio" hint="The user ID this person has on the attendance machine, to match its file.">
            <Input id="st-bio" inputMode="numeric" maxLength={20} value={d.biometricId ?? ""} onChange={(e) => set("biometricId", e.target.value)} placeholder="e.g. 12" />
          </Field>
          <Field label="Salary type" htmlFor="st-sty">
            <Select id="st-sty" value={d.salaryType} onChange={(e) => set("salaryType", e.target.value as StaffInput["salaryType"])}>
              <option value="monthly">Monthly salary</option>
              <option value="daily">Daily wage</option>
            </Select>
          </Field>
          <Field label={d.salaryType === "daily" ? "Wage per day (₹)" : "Salary per month (₹)"} htmlFor="st-sal">
            <Input id="st-sal" type="number" min={0} value={d.baseSalary} onChange={(e) => set("baseSalary", num(e.target.value))} />
          </Field>
          {d.salaryType === "monthly" && (
            <Field label="Working days a month" htmlFor="st-wd" hint="A day's pay is salary ÷ this.">
              <Input id="st-wd" type="number" min={1} max={31} value={d.workingDaysPerMonth} onChange={(e) => set("workingDaysPerMonth", num(e.target.value))} />
            </Field>
          )}
          <Field label="Duty hours a day" htmlFor="st-dh"><Input id="st-dh" type="number" min={1} max={24} value={d.dutyHours} onChange={(e) => set("dutyHours", num(e.target.value))} /></Field>
          <Field label="Overtime ₹ per hour" htmlFor="st-ot" hint="0 uses the normal hourly rate.">
            <Input id="st-ot" type="number" min={0} value={d.overtimeRate} onChange={(e) => set("overtimeRate", num(e.target.value))} />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Top education" htmlFor="st-edu"><Input id="st-edu" value={d.education ?? ""} onChange={(e) => set("education", e.target.value)} placeholder="e.g. 12th pass, Hotel management diploma" /></Field>
          <Field label="Working experience" htmlFor="st-exp"><Input id="st-exp" value={d.workExperience ?? ""} onChange={(e) => set("workExperience", e.target.value)} placeholder="e.g. 3 years as a cook" /></Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Emergency contact" htmlFor="st-en"><Input id="st-en" value={d.emergencyName ?? ""} onChange={(e) => set("emergencyName", e.target.value)} placeholder="Name" /></Field>
          <Field label="Relation" htmlFor="st-er"><Input id="st-er" value={d.emergencyRelation ?? ""} onChange={(e) => set("emergencyRelation", e.target.value)} placeholder="e.g. Father" /></Field>
          <Field label="Emergency number" htmlFor="st-ep"><Input id="st-ep" inputMode="tel" value={d.emergencyPhone ?? ""} onChange={(e) => set("emergencyPhone", e.target.value)} /></Field>
        </div>
        <Switch checked={d.autoOvertime !== false} onChange={(v) => set("autoOvertime", v)} label="Work out overtime from check-in and check-out" description="Hours worked beyond the duty hours become overtime hours (half the duty hours on a half day)." />
        <Switch checked={d.autoStatus !== false} onChange={(v) => set("autoStatus", v)} label="Set full day, half day or absent from check-in and check-out" description="Checking out marks the day by the hours worked." />
        {d.autoStatus !== false && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Hours for a full day" htmlFor="st-fdh" hint="0 uses the duty hours.">
              <Input id="st-fdh" type="number" min={0} max={24} step={0.5} value={d.fullDayHours ?? 0} onChange={(e) => set("fullDayHours", num(e.target.value))} />
            </Field>
            <Field label="Hours for a half day" htmlFor="st-hdh" hint="0 uses half of a full day. Less than this is absent.">
              <Input id="st-hdh" type="number" min={0} max={24} step={0.5} value={d.halfDayHours ?? 0} onChange={(e) => set("halfDayHours", num(e.target.value))} />
            </Field>
          </div>
        )}
        <Field label="Notes" htmlFor="st-notes"><Textarea id="st-notes" rows={2} value={d.notes ?? ""} onChange={(e) => set("notes", e.target.value)} /></Field>
        <Switch checked={d.active} onChange={(v) => set("active", v)} label="Working here now" />
      </div>
    </Dialog>
  );
}

/* -------------------------------- Attendance -------------------------------- */

const STATUS_TONE: Record<AttendanceStatus, BadgeTone> = { full: "green", half: "amber", leave: "blue", absent: "red", off: "gray" };

function AttendanceTab() {
  const [view, setView] = useState<"day" | "person">("day");
  const canEdit = useCanEdit("staff");
  const [importing, setImporting] = useState(false);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs<"day" | "person"> size="sm" value={view} onChange={setView} items={[{ value: "day", label: "By day" }, { value: "person", label: "By person (date wise)" }]} />
        {canEdit && (
          <Button variant="secondary" icon={Fingerprint} onClick={() => setImporting(true)}>
            Import from biometric machine
          </Button>
        )}
      </div>
      {view === "day" ? <DayView /> : <PersonView />}
      {importing && <PunchImportDialog open onClose={() => setImporting(false)} />}
    </div>
  );
}

function DayView() {
  const canEdit = useCanEdit("staff");
  const [date, setDate] = useState(todayIst());
  const month = date.slice(0, 7);
  const staff = (useStaffList().data ?? NO_STAFF).filter((s) => s.active);
  const att = useAttendance(month).data ?? NO_ATT;
  const [ot, setOt] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const mark = useStaffMutation(staffApi.mark);
  const clock = useStaffMutation(({ staffId, action }: { staffId: string; action: "in" | "out" }) => staffApi.clock(staffId, action));
  const unmark = useStaffMutation(({ staffId, date: d }: { staffId: string; date: string }) => staffApi.unmark(staffId, d));
  const byStaff = useMemo(() => new Map(att.filter((a) => a.date === date).map((a) => [a.staffId, a])), [att, date]);

  async function set(staffId: string, status: AttendanceStatus) {
    setError(null);
    const hours = Number(ot[staffId] ?? byStaff.get(staffId)?.overtimeHours ?? 0) || 0;
    const prev = byStaff.get(staffId);
    try { await mark.mutateAsync({ staffId, date, status, overtimeHours: hours, checkIn: prev?.checkIn ?? "", checkOut: prev?.checkOut ?? "" }); } catch (e) { setError(extractErrorMessage(e)); }
  }
  async function stamp(staffId: string, action: "in" | "out") {
    setError(null);
    try { await clock.mutateAsync({ staffId, action }); } catch (e) { setError(extractErrorMessage(e)); }
  }
  const isToday = date === todayIst();
  async function clear(staffId: string) {
    setError(null);
    try { await unmark.mutateAsync({ staffId, date }); setOt((p) => ({ ...p, [staffId]: "" })); } catch (e) { setError(extractErrorMessage(e)); }
  }

  return (
    <div className="flex flex-col gap-4">
      {error && <Alert tone="error" onClose={() => setError(null)}>{error}</Alert>}
      {!isToday && <Alert tone="info">Check in and Check out stamp the time now, so they work for today only. To set or change the times of another day, use <b>By person (date wise)</b>.</Alert>}
      <Field label="Day" htmlFor="att-date" className="max-w-xs"><Input id="att-date" type="date" value={date} max={todayIst()} onChange={(e) => e.target.value && setDate(e.target.value)} /></Field>
      {staff.length === 0 ? <EmptyState title="No staff to mark" description="Add staff first." /> : (
        <Card padding="none"><TableWrap className="!mx-0"><table>
          <thead><tr><th>Name</th><th>Today</th><th>Check in / out</th><th>Overtime hours</th><th>Mark</th></tr></thead>
          <tbody>
            {staff.map((s) => {
              const a = byStaff.get(s._id);
              return (
                <tr key={s._id}>
                  <td className="font-medium text-slate-900">{s.name}<div className="text-xs font-normal text-slate-500">{s.designation}</div></td>
                  <td>{a ? <Badge tone={STATUS_TONE[a.status]}>{STATUS_LABELS[a.status]}</Badge> : <span className="text-slate-400">Not marked</span>}</td>
                  <td className="whitespace-nowrap">
                    <div className="flex items-center gap-1.5">
                      <Button size="sm" variant="secondary" disabled={!canEdit || !isToday || !!a?.checkIn} onClick={() => stamp(s._id, "in")}>Check in</Button>
                      <Button size="sm" variant="secondary" disabled={!canEdit || !isToday} onClick={() => stamp(s._id, "out")}>Check out</Button>
                    </div>
                    {(a?.checkIn || a?.checkOut) && (
                      <div className="mt-0.5 text-xs text-slate-500">
                        In {a?.checkIn ?? "-"} · Out {a?.checkOut ?? "-"}
                        {workedLabel(a?.checkIn, a?.checkOut) && ` · Worked ${workedLabel(a?.checkIn, a?.checkOut)}`}
                      </div>
                    )}
                  </td>
                  <td className="w-32">
                    <Input type="number" min={0} max={24} step={0.5} disabled={!canEdit}
                      value={ot[s._id] ?? (a ? String(a.overtimeHours || "") : "")}
                      onChange={(e) => setOt((p) => ({ ...p, [s._id]: e.target.value }))} placeholder="0" />
                  </td>
                  <td>
                    {canEdit && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {(Object.keys(STATUS_LABELS) as AttendanceStatus[]).map((st) => (
                          <Button key={st} size="sm" variant={a?.status === st ? "primary" : "secondary"} onClick={() => set(s._id, st)}>{STATUS_LABELS[st]}</Button>
                        ))}
                        {a && <IconButton icon={X} label="Remove mark" size="sm" onClick={() => clear(s._id)} />}
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table></TableWrap></Card>
      )}
    </div>
  );
}

function daysOfMonth(month: string): string[] {
  const [y, m] = month.split("-").map(Number);
  const n = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: n }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);
}

/** One person's month, every date on its own row: status, check-in and check-out, and overtime hours can be set or removed. */
function PersonView() {
  const canEdit = useCanEdit("staff");
  const staff = (useStaffList().data ?? NO_STAFF).filter((s) => s.active);
  const [staffId, setStaffId] = useState("");
  const [month, setMonth] = useState(monthNow());
  const att = useAttendance(month).data ?? NO_ATT;
  const person = staffId || staff[0]?._id || "";
  const byDate = useMemo(() => new Map(att.filter((a) => a.staffId === person).map((a) => [a.date, a])), [att, person]);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-3">
        <Field label="Person" htmlFor="pv-staff"><Select id="pv-staff" value={person} onChange={(e) => setStaffId(e.target.value)}>
          {staff.map((s) => <option key={s._id} value={s._id}>{s.name}</option>)}
        </Select></Field>
        <Field label="Month" htmlFor="pv-month"><Input id="pv-month" type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} /></Field>
      </div>
      {!person ? <EmptyState title="No staff to show" /> : (
        <Card padding="none"><TableWrap className="!mx-0"><table>
          <thead><tr><th>Date</th><th>Status</th><th>Check-in / out (optional)</th><th>Overtime hours</th><th /></tr></thead>
          <tbody>
            {daysOfMonth(month).map((d) => (
              <DateRow key={`${person}-${d}-${byDate.get(d)?._id ?? ""}-${byDate.get(d)?.status ?? ""}-${byDate.get(d)?.overtimeHours ?? 0}-${byDate.get(d)?.checkIn ?? ""}-${byDate.get(d)?.checkOut ?? ""}`} staffId={person} date={d} row={byDate.get(d)} canEdit={canEdit} staff={staff.find((x) => x._id === person)} />
            ))}
          </tbody>
        </table></TableWrap></Card>
      )}
    </div>
  );
}

function DateRow({ staffId, date, row, canEdit, staff }: { staffId: string; date: string; row?: AttendanceRow; canEdit: boolean; staff?: StaffMember }) {
  const [status, setStatus] = useState<AttendanceStatus | "">(row?.status ?? "");
  const [hours, setHours] = useState(row?.overtimeHours ? String(row.overtimeHours) : "");
  const [checkIn, setCheckIn] = useState(row?.checkIn ?? "");
  const [checkOut, setCheckOut] = useState(row?.checkOut ?? "");
  const [error, setError] = useState<string | null>(null);
  const mark = useStaffMutation(staffApi.mark);
  const unmark = useStaffMutation(() => staffApi.unmark(staffId, date));
  /** With auto overtime on, changing the times or status fills the overtime hours from the clock (they can still be typed over). */
  function refill(nextStatus: string, inT: string, outT: string, statusChosenByHand = false) {
    const worked = workedHours(inT, outT);
    if (!staff || worked === null) return;
    const rules = { dutyHours: staff.dutyHours, fullDayHours: staff.fullDayHours, halfDayHours: staff.halfDayHours };
    let st = nextStatus;
    // Hours decide full, half or absent, unless the day was set by hand to leave or weekly off.
    if (staff.autoStatus !== false && !statusChosenByHand && (st === "" || st === "full" || st === "half" || st === "absent")) {
      st = statusFromHours(worked, rules);
      setStatus(st as AttendanceStatus);
    }
    if (staff.autoOvertime === false || !st) return;
    const h =
      staff.autoStatus !== false && (st === "full" || st === "half" || st === "absent")
        ? st === "full" ? Math.max(0, Math.round((worked - dayThresholds(rules).full) * 100) / 100) : 0
        : overtimeFromTimes(st, inT, outT, staff.dutyHours);
    setHours(h ? String(h) : "");
  }
  const dirty = status !== (row?.status ?? "") || Number(hours || 0) !== (row?.overtimeHours ?? 0) || checkIn !== (row?.checkIn ?? "") || checkOut !== (row?.checkOut ?? "");
  const label = new Date(`${date}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "2-digit", month: "short", timeZone: "UTC" });

  async function save() {
    if (!status) return;
    setError(null);
    try { await mark.mutateAsync({ staffId, date, status, overtimeHours: Number(hours) || 0, checkIn, checkOut }); } catch (e) { setError(extractErrorMessage(e)); }
  }
  async function remove() {
    setError(null);
    try { await unmark.mutateAsync(undefined); } catch (e) { setError(extractErrorMessage(e)); }
  }
  return (
    <tr>
      <td className="whitespace-nowrap font-medium text-slate-900">{label}{error && <div className="text-xs font-normal text-red-600">{error}</div>}</td>
      <td><Select disabled={!canEdit} value={status} onChange={(e) => { setStatus(e.target.value as AttendanceStatus | ""); refill(e.target.value, checkIn, checkOut, true); }}>
        <option value="">Not marked</option>
        {(Object.keys(STATUS_LABELS) as AttendanceStatus[]).map((st) => <option key={st} value={st}>{STATUS_LABELS[st]}</option>)}
      </Select></td>
      <td className="whitespace-nowrap">
        <div className="flex items-center gap-1.5">
          <Input type="time" aria-label="Check-in" className="!w-28" disabled={!canEdit || !status} value={checkIn} onChange={(e) => { setCheckIn(e.target.value); refill(status, e.target.value, checkOut); }} />
          <span className="text-slate-400">–</span>
          <Input type="time" aria-label="Check-out" className="!w-28" disabled={!canEdit || !status} value={checkOut} onChange={(e) => { setCheckOut(e.target.value); refill(status, checkIn, e.target.value); }} />
        </div>
        {workedLabel(checkIn, checkOut) && <div className="mt-0.5 text-xs text-slate-500">Worked {workedLabel(checkIn, checkOut)}</div>}
      </td>
      <td className="w-32"><Input type="number" min={0} max={24} step={0.5} disabled={!canEdit || !status} value={hours} onChange={(e) => setHours(e.target.value)} placeholder="0" /></td>
      <td className="text-right whitespace-nowrap">
        {canEdit && <Button size="sm" disabled={!dirty || !status} loading={mark.isPending} onClick={save}>Save</Button>}{" "}
        {canEdit && row && <IconButton icon={X} label="Remove" size="sm" onClick={remove} />}
      </td>
    </tr>
  );
}

/* ---------------------------------- Payroll --------------------------------- */

function PayrollTab() {
  const canEdit = useCanEdit("staff");
  const [month, setMonth] = useState(monthNow());
  const { data, isLoading } = usePayroll(month);
  const adjustments = useAdjustments(month).data ?? NO_ADJ;
  const [adjFor, setAdjFor] = useState<PayrollRow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const make = useStaffMutation((staffId: string) => staffApi.makePayslip(staffId, month));
  const pay = useStaffMutation((id: string) => staffApi.payPayslip(id, "cash"));
  const del = useStaffMutation((id: string) => staffApi.deletePayslip(id));

  async function run(fn: () => Promise<unknown>) {
    setError(null);
    try { await fn(); } catch (e) { setError(extractErrorMessage(e)); }
  }
  async function openPdf(id: string) {
    const tab = window.open("", "_blank");
    await run(() => openPdfInTab(tab, () => staffApi.payslipPdf(id)));
  }
  async function payOut(r: PayrollRow) {
    const ok = await confirmDialog({ title: `Mark ${r.name} as paid?`, message: `${inr(r.figures.netPay)} for ${month}. The month is locked after this.`, confirmLabel: "Mark paid", tone: "primary" });
    if (ok && r.payslipId) run(() => pay.mutateAsync(r.payslipId!));
  }
  async function removeSlip(r: PayrollRow) {
    const ok = await confirmDialog({ title: `Delete the payslip of ${r.name}?`, message: "The month opens again for changes.", confirmLabel: "Delete payslip" });
    if (ok && r.payslipId) run(() => del.mutateAsync(r.payslipId!));
  }

  const rows = data?.rows ?? [];
  const sheets = () => {
    const columns: ExcelColumn<PayrollRow>[] = [
      { header: "Name", value: (r) => r.name, width: 22 },
      { header: "Full days", value: (r) => r.figures.fullDays },
      { header: "Half days", value: (r) => r.figures.halfDays },
      { header: "Leave", value: (r) => r.figures.leaveDays },
      { header: "Absent", value: (r) => r.figures.absentDays },
      { header: "Payable days", value: (r) => r.figures.payableDays },
      { header: "Overtime hours", value: (r) => r.figures.overtimeHours },
      { header: "Salary", value: (r) => r.figures.earnedSalary, format: MONEY },
      { header: "Overtime pay", value: (r) => r.figures.overtimePay, format: MONEY },
      { header: "Bonus", value: (r) => r.figures.bonus, format: MONEY },
      { header: "Allowance", value: (r) => r.figures.allowance, format: MONEY },
      { header: "Advance", value: (r) => r.figures.advance, format: MONEY },
      { header: "Deduction", value: (r) => r.figures.deduction, format: MONEY },
      { header: "Net pay", value: (r) => r.figures.netPay, format: MONEY },
      { header: "Payslip", value: (r) => r.status },
    ];
    return [sheet({ name: "Payroll", columns, rows })];
  };

  return (
    <div className="flex flex-col gap-4">
      {error && <Alert tone="error" onClose={() => setError(null)}>{error}</Alert>}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Field label="Month" htmlFor="pay-month"><Input id="pay-month" type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} /></Field>
        <ExcelButton fileName={`payroll-${month}`} sheets={sheets} disabled={rows.length === 0} />
      </div>
      {isLoading ? <Skeleton className="h-40" /> : rows.length === 0 ? (
        <EmptyState icon={Wallet} title="Nothing for this month" description="Mark attendance first; pay is worked out from it." />
      ) : (
        <>
          <Card padding="none"><TableWrap className="!mx-0"><table>
            <thead><tr><th>Name</th><th>Days</th><th>OT hrs</th><th>Salary</th><th>OT pay</th><th>Bonus / allowance</th><th>Advance / deduction</th><th>Net pay</th><th>Payslip</th><th /></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.staffId}>
                  <td className="font-medium text-slate-900">{r.name}{!r.active && <> <Badge tone="gray">Left</Badge></>}</td>
                  <td title={`${r.figures.fullDays} full, ${r.figures.halfDays} half, ${r.figures.leaveDays} leave, ${r.figures.absentDays} absent`}>{r.figures.payableDays}</td>
                  <td>{r.figures.overtimeHours} h</td>
                  <td>{inr(r.figures.earnedSalary)}</td>
                  <td>{inr(r.figures.overtimePay)}</td>
                  <td>{inr(r.figures.bonus + r.figures.allowance)}</td>
                  <td>{inr(r.figures.totalDeductions)}</td>
                  <td className="font-semibold">{inr(r.figures.netPay)}</td>
                  <td>{r.status === "none" ? <span className="text-slate-400">Not made</span> : <Badge tone={r.status === "paid" ? "green" : "amber"}>{r.status === "paid" ? "Paid" : "Draft"}</Badge>}</td>
                  <td className="text-right whitespace-nowrap">
                    {canEdit && r.status !== "paid" && <Button size="sm" variant="secondary" onClick={() => setAdjFor(r)}>Bonus / advance</Button>}{" "}
                    {canEdit && r.status !== "paid" && <Button size="sm" variant="secondary" onClick={() => run(() => make.mutateAsync(r.staffId))}>{r.payslipId ? "Refresh" : "Make payslip"}</Button>}{" "}
                    {r.payslipId && <IconButton icon={FileText} label="Open payslip" size="sm" onClick={() => openPdf(r.payslipId!)} />}
                    {canEdit && r.status === "draft" && <Button size="sm" onClick={() => payOut(r)}>Mark paid</Button>}
                    {canEdit && r.payslipId && <IconButton icon={Trash2} label="Delete payslip" size="sm" onClick={() => removeSlip(r)} />}
                  </td>
                </tr>
              ))}
            </tbody>
          </table></TableWrap></Card>
          <p className="text-sm text-slate-600">Net pay for the month: <b>{inr(data?.totals.netPay ?? 0)}</b> (overtime {inr(data?.totals.overtimePay ?? 0)})</p>
        </>
      )}
      {adjFor && <AdjustDialog row={adjFor} month={month} entries={adjustments.filter((a) => a.staffId === adjFor.staffId)} onClose={() => setAdjFor(null)} />}
    </div>
  );
}

function AdjustDialog({ row, month, entries, onClose }: { row: PayrollRow; month: string; entries: Adjustment[]; onClose: () => void }) {
  const [type, setType] = useState<AdjustmentType>("advance");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const add = useStaffMutation(staffApi.addAdjustment);
  const remove = useStaffMutation((id: string) => staffApi.removeAdjustment(id));

  async function submit() {
    setError(null);
    try {
      await add.mutateAsync({ staffId: row.staffId, month, type, amount: Number(amount), note: note.trim() || undefined });
      setAmount(""); setNote("");
    } catch (e) { setError(extractErrorMessage(e)); }
  }

  return (
    <Dialog open onClose={onClose} title={`${row.name} · ${month}`} description="Bonus and allowance add to the pay; advance and deduction are taken off."
      onSubmit={submit}
      footer={<><Button type="button" variant="secondary" onClick={onClose}>Close</Button><Button type="submit" loading={add.isPending} disabled={!(Number(amount) > 0)}>Add</Button></>}>
      <div className="flex flex-col gap-4">
        {error && <Alert tone="error">{error}</Alert>}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Type" htmlFor="adj-type"><Select id="adj-type" value={type} onChange={(e) => setType(e.target.value as AdjustmentType)}>
            {Object.entries(ADJUSTMENT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </Select></Field>
          <Field label="Amount (₹)" htmlFor="adj-amt"><Input id="adj-amt" type="number" min={0} value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
        </div>
        <Field label="Note" htmlFor="adj-note"><Input id="adj-note" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        {entries.length > 0 && (
          <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
            {entries.map((a) => (
              <li key={a._id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                <span>{ADJUSTMENT_LABELS[a.type]} {inr(a.amount)}{a.note && <span className="text-slate-500"> · {a.note}</span>}</span>
                <IconButton icon={Trash2} label="Remove" size="sm" onClick={async () => { try { await remove.mutateAsync(a._id); } catch (e) { setError(extractErrorMessage(e)); } }} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </Dialog>
  );
}
