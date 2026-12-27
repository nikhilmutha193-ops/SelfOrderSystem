import { BellRing, Plus, Send, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";

import { extractErrorMessage } from "../../../shared/api/client";
import { confirmDialog } from "../../../shared/ui/confirm";
import { Alert, Badge, Button, Card, CardHeader, ErrorText, Field, Input, Skeleton, Switch } from "../../../shared/ui/ui";
import type { BookingAlertTest } from "../api";
import {
  useAddBookingAlertMobile,
  useBookingAlerts,
  useRemoveBookingAlertMobile,
  useSetBookingAlertsEnabled,
  useTestBookingAlert,
} from "../queries";

/** Bookings → Settings: text the restaurant's own phones when a guest asks for a table. */
export function BookingAlertsCard({ canEdit }: { canEdit: boolean }) {
  const query = useBookingAlerts();
  const setEnabled = useSetBookingAlertsEnabled();
  const add = useAddBookingAlertMobile();
  const remove = useRemoveBookingAlertMobile();
  const test = useTestBookingAlert();
  const [mobile, setMobile] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<BookingAlertTest | null>(null);

  const data = query.data;
  const digits = mobile.replace(/\D/g, "").replace(/^91(?=\d{10}$)/, "");
  const mobileOk = /^[6-9]\d{9}$/.test(digits);
  const full = !!data && data.mobiles.length >= data.maxMobiles;

  async function run(action: () => Promise<unknown>) {
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  }

  return (
    <Card data-testid="booking-alerts">
      <CardHeader
        icon={BellRing}
        title="Text me new booking requests"
        description="When a guest asks for a table from the website or the table sign-in page, each number below gets a text with the guest's name, mobile, guests, date and time. Bookings staff make themselves are not texted."
      />
      {query.error ? (
        <ErrorText>{extractErrorMessage(query.error)}</ErrorText>
      ) : !data ? (
        <Skeleton className="h-32 rounded-xl" />
      ) : (
        <div className="flex flex-col gap-4">
          <div className="rounded-lg border border-slate-200 px-3 py-2.5">
            <Switch
              id="booking-alerts-enabled"
              checked={data.enabled}
              disabled={!canEdit || setEnabled.isPending || (!data.enabled && data.mobiles.length === 0)}
              onChange={(v) => run(() => setEnabled.mutateAsync(v))}
              label="Text new booking requests to these numbers"
              description={
                data.mobiles.length === 0
                  ? "Add a mobile number first."
                  : data.enabled
                    ? `On: ${data.mobiles.length} number${data.mobiles.length === 1 ? "" : "s"} will get each new request.`
                    : "Off: nothing is texted to the restaurant."
              }
            />
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between gap-2">
              <p className="text-sm font-semibold text-slate-800">Mobile numbers</p>
              <Badge tone={full ? "amber" : "gray"}>
                {data.mobiles.length} of {data.maxMobiles} numbers used
              </Badge>
            </div>
            {data.mobiles.length === 0 ? (
              <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-500">No numbers yet.</p>
            ) : (
              <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200" data-testid="booking-alert-mobiles">
                {data.mobiles.map((m) => (
                  <li key={m.id} className="flex items-center justify-between gap-3 px-3 py-2">
                    <div className="min-w-0">
                      <p className="font-medium text-slate-900 tabular-nums">
                        {m.mobile}
                        {m.name && <span className="font-normal text-slate-600"> · {m.name}</span>}
                      </p>
                      {m.addedByName && <p className="text-xs text-slate-500">Added by {m.addedByName}</p>}
                    </div>
                    {canEdit && (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        icon={Trash2}
                        disabled={remove.isPending}
                        onClick={async () => {
                          const last = data.mobiles.length === 1 && data.enabled;
                          const ok = await confirmDialog({
                            title: `Remove ${m.mobile}${m.name ? ` (${m.name})` : ""}?`,
                            message: last
                              ? "It is the last number, so new booking requests will no longer be texted."
                              : "This number will no longer get new booking requests.",
                            confirmLabel: "Remove",
                          });
                          if (ok) await run(() => remove.mutateAsync(m.id));
                        }}
                      >
                        Remove
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>

          {canEdit && !full && (
            <form
              className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
              onSubmit={(e) => {
                e.preventDefault();
                if (!mobileOk) return;
                void run(async () => {
                  await add.mutateAsync({ mobile: digits, name: name.trim() });
                  setMobile("");
                  setName("");
                });
              }}
            >
              <Field label="Mobile number" htmlFor="booking-alert-mobile">
                <Input
                  id="booking-alert-mobile"
                  inputMode="tel"
                  autoComplete="off"
                  placeholder="98450 12345"
                  value={mobile}
                  onChange={(e) => setMobile(e.target.value)}
                />
              </Field>
              <Field label="Whose phone (optional)" htmlFor="booking-alert-name">
                <Input
                  id="booking-alert-name"
                  maxLength={40}
                  placeholder="Manager"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </Field>
              <Button type="submit" icon={Plus} loading={add.isPending} disabled={!mobileOk}>
                Add number
              </Button>
            </form>
          )}
          {mobile.trim() !== "" && !mobileOk && <ErrorText>Enter a valid 10-digit mobile number.</ErrorText>}

          {canEdit && data.mobiles.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                icon={Send}
                loading={test.isPending}
                onClick={() =>
                  run(async () => {
                    setTestResult(null);
                    setTestResult(await test.mutateAsync());
                  })
                }
              >
                Send a test
              </Button>
              <span className="text-xs text-slate-500">
                Change the wording in{" "}
                <Link className="font-medium text-orange-700 hover:underline" to="/admin/settings?section=sms">
                  Restaurant Settings → Text messages
                </Link>
                .
              </span>
            </div>
          )}
          {testResult && (
            <Alert tone={testResult.results.every((r) => r.ok) ? "success" : "warning"}>
              {testResult.results.map((r) => (
                <span key={r.mobile} className="block">
                  {r.mobile}
                  {r.name ? ` (${r.name})` : ""}: {r.ok ? "sent" : `not sent - ${r.detail}`}
                </span>
              ))}
            </Alert>
          )}
          <ErrorText>{error}</ErrorText>
          <p className="text-xs text-slate-500">
            Texts go through the Fast2SMS key set in Restaurant Settings → Text messages and count towards its texts per
            hour. A text that can't be sent never stops the booking; the reason is in the audit log.
          </p>
        </div>
      )}
    </Card>
  );
}
