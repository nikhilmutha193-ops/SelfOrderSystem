import { FileUp } from "lucide-react";
import { useRef, useState } from "react";

import { extractErrorMessage } from "../../../shared/api/client";
import { readTable, type TableCell } from "../../../shared/export/readSpreadsheet";
import { useMediaQuery } from "../../../shared/useMediaQuery";
import { confirmDialog } from "../../../shared/ui/confirm";
import { Dialog } from "../../../shared/ui/Dialog";
import { Alert, Badge, Button, ErrorText, Field, Input } from "../../../shared/ui/ui";
import { staffApi, type PunchImportResult } from "../api";
import { useStaffMutation } from "../queries";

const plural = (n: number, word: string) => `${n} ${n === 1 ? word : /(ch|sh|s|x)$/.test(word) ? `${word}es` : `${word}s`}`;

/**
 * Brings a biometric attendance machine's punch file (the Excel, CSV or text file it saves to a pen drive) into
 * attendance: each person's first punch of the day is the check-in and the last the check-out. Machine ids are matched
 * to the Machine ID on each person; the preview says what would happen before anything is saved.
 */
export function PunchImportDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [rows, setRows] = useState<TableCell[][] | null>(null);
  const [fileName, setFileName] = useState("");
  const [cutoff, setCutoff] = useState("04:00");
  const [linkByName, setLinkByName] = useState(true);
  const [preview, setPreview] = useState<PunchImportResult | null>(null);
  const [result, setResult] = useState<PunchImportResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);
  const wide = useMediaQuery("(min-width: 768px)");
  const apply = useStaffMutation((options: Parameters<typeof staffApi.importPunches>[1]) =>
    staffApi.importPunches("apply", options)
  );

  function close() {
    requestId.current++;
    setLoading(false);
    setRows(null);
    setFileName("");
    setPreview(null);
    setResult(null);
    setError(null);
    onClose();
  }

  const validCutoff = (v: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v);

  // Ask the server what the file would do (nothing is saved). Only the newest answer is kept.
  function runPreview(table: TableCell[][], nightCutoff: string, link: boolean) {
    if (!validCutoff(nightCutoff)) return;
    const id = ++requestId.current;
    setLoading(true);
    staffApi
      .importPunches("preview", { rows: table, nightCutoff, linkByName: link })
      .then((data) => {
        if (id !== requestId.current) return;
        setPreview(data);
        setError(null);
      })
      .catch((err) => {
        if (id !== requestId.current) return;
        setPreview(null);
        setError(extractErrorMessage(err));
      })
      .finally(() => {
        if (id === requestId.current) setLoading(false);
      });
  }

  async function pickFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError(null);
    setResult(null);
    setPreview(null);
    try {
      const table = await readTable(file);
      setRows(table);
      setFileName(file.name);
      runPreview(table, cutoff, linkByName);
    } catch (err) {
      requestId.current++;
      setRows(null);
      setFileName("");
      setLoading(false);
      setError(extractErrorMessage(err));
    }
  }

  function changeCutoff(value: string) {
    if (!value) return;
    setCutoff(value);
    if (rows) runPreview(rows, value, linkByName);
  }

  function changeLink(value: boolean) {
    setLinkByName(value);
    if (rows) runPreview(rows, cutoff, value);
  }

  const totals = preview?.totals;
  const changes = totals ? totals.newDays + totals.updatedDays : 0;

  async function runImport() {
    if (!rows || !preview || !totals) return;
    const ok = await confirmDialog({
      title: "Import this attendance?",
      message:
        `${plural(totals.newDays, "day")} added and ${plural(totals.updatedDays, "day")} updated for ${plural(preview.people.length, "person")}` +
        (totals.linked > 0 ? `, and ${plural(totals.linked, "machine ID")} linked to staff by name` : "") +
        `. Days already on file keep their status unless the hours say otherwise.`,
      confirmLabel: "Import",
      tone: "primary",
    });
    if (!ok) return;
    setError(null);
    try {
      setResult(await apply.mutateAsync({ rows, nightCutoff: cutoff, linkByName }));
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  }

  return (
    <Dialog
      open={open}
      onClose={close}
      size="xl"
      title="Import from the biometric machine"
      description="Copy the attendance file from the machine with a pen drive and choose it here. Each person's first punch of the day is the check-in and the last is the check-out."
      footer={
        result ? (
          <Button onClick={close}>Done</Button>
        ) : (
          <>
            <Button variant="secondary" onClick={close}>
              Cancel
            </Button>
            <Button onClick={runImport} loading={apply.isPending} disabled={!preview || loading || changes === 0}>
              {changes === 0 ? "Nothing to import" : `Import ${plural(changes, "day")}`}
            </Button>
          </>
        )
      }
    >
      {result ? (
        <div className="flex flex-col gap-3 text-sm">
          <Alert tone="success" title="Attendance imported">
            {plural(result.totals.newDays, "day")} added and {plural(result.totals.updatedDays, "day")} updated from{" "}
            {plural(result.file.punches, "punch")} ({result.file.from} to {result.file.to})
            {result.totals.linked > 0 ? `; ${plural(result.totals.linked, "machine ID")} linked to staff` : ""}
            {result.totals.skippedDays > 0 ? `; ${plural(result.totals.skippedDays, "day")} skipped` : ""}.
          </Alert>
          {result.skipped.length > 0 && <SkippedList items={result.skipped} />}
        </div>
      ) : (
        <div className="flex flex-col gap-4 text-sm">
          <label className="flex cursor-pointer items-center gap-3 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-3 hover:bg-slate-100">
            <FileUp size={20} aria-hidden="true" className="shrink-0 text-slate-500" />
            <span className="min-w-0 flex-1 truncate">
              {fileName ? <strong>{fileName}</strong> : "Choose the file from the machine (.xlsx, .csv, .txt or .dat)"}
            </span>
            <input
              type="file"
              accept=".xlsx,.csv,.txt,.dat,.tsv,.log,.xls,text/csv,text/plain"
              className="hidden"
              onChange={pickFile}
              aria-label="Attendance file from the machine"
            />
          </label>
          <ErrorText>{error}</ErrorText>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Night shifts: a day starts at"
              htmlFor="punch-cutoff"
              hint="Punches before this time count to the day before, so a shift that ends at 2 am closes the evening's day. Set 00:00 for plain calendar days."
            >
              <Input id="punch-cutoff" type="time" value={cutoff} onChange={(e) => changeCutoff(e.target.value)} />
            </Field>
            <label className="flex items-start gap-2 text-slate-700">
              <input type="checkbox" className="mt-1" checked={linkByName} onChange={(e) => changeLink(e.target.checked)} />
              <span>
                Link machine IDs to staff by name
                <span className="block text-xs text-slate-500">
                  A machine ID not saved on anyone yet is given to the one person whose name matches exactly. You can
                  also type the ID on each person's page.
                </span>
              </span>
            </label>
          </div>

          {preview && totals && (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-2" aria-live="polite">
                <Badge tone="gray">
                  {plural(preview.file.punches, "punch")} · {preview.file.from} to {preview.file.to}
                </Badge>
                <Badge tone="green">{plural(totals.newDays, "new day")}</Badge>
                {totals.updatedDays > 0 && <Badge tone="blue">{totals.updatedDays} updated</Badge>}
                {totals.sameDays > 0 && <Badge tone="gray">{totals.sameDays} already there</Badge>}
                {totals.skippedDays > 0 && <Badge tone="amber">{totals.skippedDays} skipped</Badge>}
                {preview.unmatched.length > 0 && <Badge tone="red">{plural(preview.unmatched.length, "unknown ID")}</Badge>}
                {loading && <span className="text-xs text-slate-500">Checking...</span>}
              </div>

              {preview.people.length > 0 && wide && (
                <div className="max-h-64 overflow-auto rounded-lg border border-slate-200">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-slate-50 text-slate-500">
                      <tr>
                        <th className="px-2 py-1.5">Person</th>
                        <th className="px-2 py-1.5">Machine ID</th>
                        <th className="px-2 py-1.5 text-right">Punches</th>
                        <th className="px-2 py-1.5 text-right">New</th>
                        <th className="px-2 py-1.5 text-right">Updated</th>
                        <th className="px-2 py-1.5 text-right">Skipped</th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.people.map((p) => (
                        <tr key={p.staffId} className="border-t border-slate-100">
                          <td className="px-2 py-1.5 font-medium text-slate-800">
                            {p.name}
                            {p.linkedByName && (
                              <span className="ml-2">
                                <Badge tone="violet">ID linked by name</Badge>
                              </span>
                            )}
                          </td>
                          <td className="px-2 py-1.5 tabular-nums">{p.machineId}</td>
                          <td className="px-2 py-1.5 text-right tabular-nums">{p.punches}</td>
                          <td className="px-2 py-1.5 text-right tabular-nums">{p.newDays}</td>
                          <td className="px-2 py-1.5 text-right tabular-nums">{p.updatedDays}</td>
                          <td className="px-2 py-1.5 text-right tabular-nums">{p.skippedDays}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {preview.people.length > 0 && !wide && (
                <ul className="flex max-h-72 flex-col divide-y divide-slate-100 overflow-auto rounded-lg border border-slate-200">
                  {preview.people.map((p) => (
                    <li key={p.staffId} className="flex flex-col gap-1 px-3 py-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-slate-800">{p.name}</span>
                        {p.linkedByName && <Badge tone="violet">ID linked by name</Badge>}
                      </div>
                      <div className="text-xs text-slate-500">
                        Machine ID {p.machineId} · {plural(p.punches, "punch")} · {p.newDays} new · {p.updatedDays} updated
                        {p.skippedDays > 0 ? ` · ${p.skippedDays} skipped` : ""}
                      </div>
                    </li>
                  ))}
                </ul>
              )}

              {preview.unmatched.length > 0 && (
                <Alert tone="warning" title="These machine IDs are not matched to anyone, so their punches are left out">
                  <ul className="mt-1 list-disc pl-5">
                    {preview.unmatched.map((u) => (
                      <li key={u.machineId}>
                        ID <b>{u.machineId}</b>
                        {u.name ? ` (${u.name} on the machine)` : ""}: {plural(u.punches, "punch")}
                      </li>
                    ))}
                  </ul>
                  <p className="mt-1">Type the ID as the Machine ID on that person's page under People, then choose the file again.</p>
                </Alert>
              )}
              {preview.skipped.length > 0 && <SkippedList items={preview.skipped} />}
              {preview.problemCount > 0 && (
                <p className="text-xs text-slate-500">
                  {plural(preview.problemCount, "row")} could not be read and {preview.problemCount === 1 ? "was" : "were"} left out
                  {preview.problems.length > 0 && `: row ${preview.problems[0].line} (${preview.problems[0].reason})`}.
                </p>
              )}
              {changes === 0 && totals.sameDays > 0 && (
                <p className="text-xs text-slate-500">Everything in this file is already in attendance.</p>
              )}
            </div>
          )}
        </div>
      )}
    </Dialog>
  );
}

function SkippedList({ items }: { items: { name: string; date: string; reason: string }[] }) {
  return (
    <Alert tone="info" title="Days left out">
      <ul className="mt-1 list-disc pl-5">
        {items.slice(0, 10).map((s, i) => (
          <li key={i}>
            {s.name}, {s.date}: {s.reason}
          </li>
        ))}
        {items.length > 10 && <li>and {items.length - 10} more</li>}
      </ul>
    </Alert>
  );
}
