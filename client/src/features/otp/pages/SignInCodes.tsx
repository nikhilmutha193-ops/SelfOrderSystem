import { Check, Copy, History, KeyRound, LifeBuoy, MessageSquareText, Plus, ShieldCheck, Smartphone, Trash2 } from "lucide-react";
import { useState } from "react";

import { useAdmin, useCanEdit } from "../../../lib/adminAuth";
import { formatIstDateTime } from "../../../lib/istDate";
import { extractErrorMessage } from "../../../shared/api/client";
import { confirmDialog } from "../../../shared/ui/confirm";
import { Dialog } from "../../../shared/ui/Dialog";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  Field,
  Input,
  Page,
  PageHeader,
  Select,
  Skeleton,
  Switch,
} from "../../../shared/ui/ui";
import type { CodeRecord, NewCode, OtpContact, OtpUser, TestSendResult } from "../api";
import { AREA_LABELS, VALID_FOR } from "../code";
import {
  useAddOtpMobile,
  useIssueCodes,
  useMakeMasterKey,
  useMasterKey,
  useRemoveSmsSettings,
  useSaveSmsSettings,
  useSmsSettings,
  useOtpCodes,
  useOtpUsers,
  useRemoveMasterKey,
  useRemoveOtpMobile,
  useRevokeCode,
  useSetMasterKeyScope,
  useSetOtpEnabled,
  useTestSend,
} from "../queries";

const NO_USERS: OtpUser[] = [];
const NO_RECORDS: CodeRecord[] = [];

/** "1 hour", "24 hours", "7 days" for how long a code lives. */
function validFor(minutes: number): string {
  const known = VALID_FOR.find((v) => v.minutes === minutes);
  if (known) return known.label;
  if (minutes < 60) return `${minutes} minutes`;
  if (minutes < 24 * 60) return `${Math.round(minutes / 6) / 10} hours`;
  return `${Math.round(minutes / 144) / 10} days`;
}

function howItWorks(user: OtpUser): string {
  return user.mode === "two-step" ? "Password first, then a code" : "Password, or a code on its own";
}

/** `Ravi · ******3210`, or just the number when the authoriser gave no name. */
function contactText(c: Pick<OtpContact, "mobile" | "name">): string {
  return c.name ? `${c.name} · ${c.mobile}` : c.mobile;
}

/** The codes just made. They are shown here once and never again: only a keyed hash is kept on the server. */
function CodesShown({
  username,
  validMinutes,
  codes,
  title,
  onClose,
}: {
  username: string;
  validMinutes: number;
  codes: NewCode[];
  title: string;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState<string | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);

  async function copy(text: string, key: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setCopyFailed(false);
      setTimeout(() => setCopied((current) => (current === key ? null : current)), 2000);
    } catch {
      // Plain http on a local network has no clipboard: the codes are big enough to read out or write down.
      setCopyFailed(true);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={title}
      description={`For ${username}. Valid for ${validFor(validMinutes)} from now; each code works once.`}
      footer={
        <>
          {codes.length > 1 && (
            <Button
              variant="outline"
              icon={copied === "all" ? Check : Copy}
              onClick={() => void copy(codes.map((c) => c.display).join("\n"), "all")}
            >
              {copied === "all" ? "Copied" : "Copy all"}
            </Button>
          )}
          <Button onClick={onClose}>Done</Button>
        </>
      }
    >
      <Alert tone="warning" title="Shown only once">
        Give each code to {username} now. It cannot be shown again; if it is lost, revoke it and issue a new one.
      </Alert>
      <ul className="mt-3 flex flex-col gap-2" role="list">
        {codes.map((c) => (
          <li
            key={c.id}
            className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2"
          >
            <span className="font-mono text-2xl font-bold tracking-[0.25em] text-slate-900 select-all">{c.display}</span>
            <Button
              size="sm"
              variant="outline"
              icon={copied === c.id ? Check : Copy}
              onClick={() => void copy(c.display, c.id)}
              aria-label={`Copy code ${c.display}`}
            >
              {copied === c.id ? "Copied" : "Copy"}
            </Button>
          </li>
        ))}
      </ul>
      {copyFailed && (
        <p className="mt-2 text-xs text-slate-500">
          This browser could not copy for you. Select the code and copy it, or write it down.
        </p>
      )}
      <p className="mt-3 text-xs text-slate-500">
        Every code is different and is linked to your name in the audit log, so it is known who authorised each
        sign-in.
      </p>
    </Dialog>
  );
}

function IssueDialog({
  user,
  maxActive,
  onClose,
  onIssued,
}: {
  user: OtpUser;
  maxActive: number;
  onClose: () => void;
  onIssued: (result: { validMinutes: number; codes: NewCode[] }) => void;
}) {
  const issue = useIssueCodes();
  const [minutes, setMinutes] = useState(user.mode === "two-step" ? 24 * 60 : 60);
  const [count, setCount] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const room = Math.max(0, maxActive - user.activeCodes);

  async function submit() {
    setError(null);
    try {
      const res = await issue.mutateAsync({ kind: user.kind, id: user.id, validMinutes: minutes, count });
      onIssued({ validMinutes: res.validMinutes, codes: res.codes });
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={`Issue a sign-in code for ${user.username}`}
      description={
        user.mode === "two-step"
          ? "After the password, this login must type a code. Each code works once."
          : "This login can type the code instead of the password. Each code works once."
      }
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" icon={KeyRound} loading={issue.isPending} disabled={room === 0}>
            Make {count === 1 ? "code" : `${count} codes`}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Valid for" htmlFor="otp-valid">
          <Select id="otp-valid" value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
            {VALID_FOR.map((v) => (
              <option key={v.minutes} value={v.minutes}>
                {v.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label="How many codes"
          htmlFor="otp-count"
          hint={`${user.username} has ${user.activeCodes} unused; at most ${maxActive} can wait at once.`}
        >
          <Select id="otp-count" value={count} onChange={(e) => setCount(Number(e.target.value))}>
            {Array.from({ length: Math.max(1, Math.min(10, room)) }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </Select>
        </Field>
        {error && <Alert tone="error">{error}</Alert>}
      </div>
    </Dialog>
  );
}

const STATUS_TONE: Record<CodeRecord["status"], { tone: "green" | "gray" | "red" | "amber"; label: string }> = {
  active: { tone: "green", label: "Unused" },
  used: { tone: "gray", label: "Used" },
  revoked: { tone: "red", label: "Revoked" },
  expired: { tone: "amber", label: "Expired" },
};

function HistoryDialog({ user, canEdit, onClose }: { user: OtpUser; canEdit: boolean; onClose: () => void }) {
  const { data, isLoading, error } = useOtpCodes(user.kind, user.id, true);
  const revoke = useRevokeCode();
  const [message, setMessage] = useState<string | null>(null);
  const records = data ?? NO_RECORDS;

  async function revokeCode(record: CodeRecord) {
    const ok = await confirmDialog({
      title: "Revoke this code?",
      message: `The unused code issued by ${record.issuedByName} will stop working.`,
      confirmLabel: "Revoke",
    });
    if (!ok) return;
    setMessage(null);
    try {
      await revoke.mutateAsync(record.id);
    } catch (err) {
      setMessage(extractErrorMessage(err));
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={`Codes for ${user.username}`}
      description="Who issued each code, and when it was used. The codes themselves are never kept, so they cannot be shown again."
      footer={<Button onClick={onClose}>Close</Button>}
    >
      {message && (
        <Alert tone="error" className="mb-3">
          {message}
        </Alert>
      )}
      {isLoading ? (
        <Skeleton className="h-24 w-full" />
      ) : error ? (
        <Alert tone="error">{extractErrorMessage(error)}</Alert>
      ) : records.length === 0 ? (
        <p className="py-6 text-center text-sm text-slate-500">No code has been issued for this login yet.</p>
      ) : (
        <ul className="flex flex-col gap-2" role="list">
          {records.map((r) => {
            const status = STATUS_TONE[r.status];
            return (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 p-3">
                <div className="min-w-0 text-sm">
                  <p className="font-medium text-slate-800">
                    {r.channel === "sms"
                      ? `Texted to ${r.sentToName ? `${r.sentToName} · ` : ""}${r.sentTo} (mobile authorised by ${r.selfIssued ? "themselves" : r.issuedByName})`
                      : `Issued by ${r.selfIssued ? "themselves" : r.issuedByName}`}
                    <span className="ml-2 text-xs font-normal text-slate-500">
                      {r.purpose === "two-step" ? "second step" : "sign in"}
                    </span>
                  </p>
                  <p className="text-xs text-slate-500">
                    {formatIstDateTime(r.issuedAt)}
                    {r.usedAt
                      ? ` · used ${formatIstDateTime(r.usedAt)}`
                      : r.revokedAt
                        ? ` · revoked${r.revokedByName ? ` by ${r.revokedByName}` : ""} ${formatIstDateTime(r.revokedAt)}`
                        : ` · ${r.status === "expired" ? "expired" : "expires"} ${formatIstDateTime(r.expiresAt)}`}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge tone={status.tone}>{status.label}</Badge>
                  {r.status === "active" && canEdit && (
                    <Button size="sm" variant="outline" loading={revoke.isPending} onClick={() => void revokeCode(r)}>
                      Revoke
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Dialog>
  );
}

function AllowDialog({
  user,
  smsConfigured,
  busy,
  error,
  onClose,
  onAllow,
}: {
  user: OtpUser;
  smsConfigured: boolean;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onAllow: (mobile: string, name: string) => void;
}) {
  const [mobile, setMobile] = useState("");
  const [name, setName] = useState("");
  const self = user.you && user.mode === "two-step";
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Allow sign-in codes for ${user.username}?`}
      description={
        self
          ? "From the next sign-in you will need a code after your password. A first code is made now and shown once: keep it safe."
          : user.mode === "two-step"
            ? `After this, ${user.username} must type a code after the password to get into the admin portal.`
            : `${user.username} will be able to sign in with a code, instead of the password.`
      }
      onSubmit={(e) => {
        e.preventDefault();
        onAllow(mobile, name);
      }}
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" icon={ShieldCheck} loading={busy} disabled={!mobile.trim()}>
            Allow codes
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field
          label="Mobile number to text the codes to"
          htmlFor="otp-mobile"
          hint={
            user.mode === "two-step"
              ? "Required: sign-in codes are texted, so a login with no number has no codes. Right after the password is typed, a new code is texted to this number. You can add more numbers afterwards, one for each person who authorises this login."
              : "Required: sign-in codes are texted, so a login with no number has no codes. The person types their username on the sign-in page and a code is texted to this number. You can add more numbers afterwards, one for each person who authorises this login."
          }
        >
          <Input
            id="otp-mobile"
            type="tel"
            inputMode="tel"
            autoComplete="off"
            required
            placeholder="98765 43210"
            value={mobile}
            onChange={(e) => setMobile(e.target.value)}
          />
        </Field>
        {mobile.trim() && (
          <Field label="Whose phone is it? (optional)" htmlFor="otp-mobile-name" hint="Shown next to the number, e.g. Ravi, manager.">
            <Input
              id="otp-mobile-name"
              autoComplete="off"
              maxLength={40}
              placeholder="Ravi, manager"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
        )}
        <p className="text-xs text-slate-500">
          Your name is kept as the one who authorised it. The audit log shows it each time a code is used.
        </p>
        {!smsConfigured && (
          <Alert tone="warning">
            Text messages are not set up yet (no Fast2SMS key is saved), so no code can be sent. The owner adds the key in
            Text message settings on this page; until then only the owner's master key gets past the code step.
          </Alert>
        )}
        {error && <Alert tone="error">{error}</Alert>}
      </div>
    </Dialog>
  );
}

/**
 * The mobile numbers a login's codes are texted to. A login can have several: each person who authorises its sign-ins
 * adds their own phone. Every number gets its own code when the login signs in, and the audit log names the person who
 * added the number the used code went to.
 */
function NumbersDialog({
  user,
  maxMobiles,
  smsConfigured,
  onClose,
  onSwitchedOff,
}: {
  user: OtpUser;
  maxMobiles: number;
  smsConfigured: boolean;
  onClose: () => void;
  /** The last number was removed, so the login's codes are off now: the page says so and this dialog closes. */
  onSwitchedOff: (username: string) => void;
}) {
  const add = useAddOtpMobile();
  const remove = useRemoveOtpMobile();
  const [mobile, setMobile] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const full = user.contacts.length >= maxMobiles;

  async function submit() {
    setError(null);
    setSaved(null);
    try {
      const res = await add.mutateAsync({ kind: user.kind, id: user.id, mobile, ...(name.trim() ? { name } : {}) });
      const made = res.user.contacts[res.user.contacts.length - 1];
      setSaved(`Added ${made ? contactText(made) : "the number"}.`);
      setMobile("");
      setName("");
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  }

  async function removeNumber(contact: OtpContact) {
    const ok = await confirmDialog({
      title: `Remove ${contactText(contact)}?`,
      message:
        user.contacts.length <= 1
          ? `This is the last number for ${user.username}. Sign-in codes need a number, so they will be switched off for this login and it goes back to the password only. Unused codes stop working.`
          : `Codes for ${user.username} will no longer be texted to this number, and codes already texted to it stop working.`,
      confirmLabel: "Remove",
    });
    if (!ok) return;
    setError(null);
    setSaved(null);
    const wasLast = user.contacts.length <= 1;
    try {
      await remove.mutateAsync({ kind: user.kind, id: user.id, contactId: contact.id });
      if (wasLast) {
        onSwitchedOff(user.username);
        return;
      }
      setSaved(`Removed ${contactText(contact)}.`);
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={`Mobile numbers for ${user.username}`}
      description="Add the phone of each person who authorises this login. When it signs in, every number is texted its own code and any one of them signs in; the audit log names who added the number that was used."
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            Close
          </Button>
          <Button type="submit" icon={Plus} loading={add.isPending} disabled={!mobile.trim() || full}>
            Add number
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {user.contacts.length === 0 ? (
          <p className="rounded-lg border border-dashed border-slate-300 px-3 py-4 text-center text-sm text-slate-500">
            No mobile number yet. Sign-in codes are off for this login until you add one.
          </p>
        ) : (
          <ul className="flex flex-col gap-2" role="list" aria-label="Mobile numbers">
            {user.contacts.map((c) => (
              <li
                key={c.id}
                className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 px-3 py-2"
              >
                <div className="min-w-0 text-sm">
                  <p className="font-medium text-slate-800">
                    {c.name ? `${c.name} · ` : ""}
                    <span className="font-mono">{c.mobile}</span>
                  </p>
                  <p className="text-xs text-slate-500">
                    Authorised by <span className="font-medium text-slate-700">{c.addedByName}</span> ·{" "}
                    {formatIstDateTime(c.addedAt)}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  icon={Trash2}
                  loading={remove.isPending}
                  onClick={() => void removeNumber(c)}
                  aria-label={`Remove ${contactText(c)}`}
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        )}

        {full ? (
          <Alert tone="info">
            {user.username} has {maxMobiles} numbers, the most there can be. Remove one to add another.
          </Alert>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Whose phone is it? (optional)" htmlFor="otp-number-name" hint="Shown next to the number, e.g. Ravi, manager.">
              <Input
                id="otp-number-name"
                autoComplete="off"
                maxLength={40}
                placeholder="Ravi, manager"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
            <Field label="Mobile number" htmlFor="otp-number-mobile" hint="A 10-digit Indian mobile number.">
              <Input
                id="otp-number-mobile"
                type="tel"
                inputMode="tel"
                autoComplete="off"
                placeholder="98765 43210"
                value={mobile}
                onChange={(e) => setMobile(e.target.value)}
              />
            </Field>
          </div>
        )}
        <p className="text-xs text-slate-500">
          You are recorded as the one who authorised each number you add. {user.contacts.length} of {maxMobiles} numbers used.
        </p>
        {!smsConfigured && (
          <Alert tone="warning">Text messages are not set up yet: the owner adds the Fast2SMS key in Text message settings.</Alert>
        )}
        {saved && <Alert tone="success">{saved}</Alert>}
        {error && <Alert tone="error">{error}</Alert>}
      </div>
    </Dialog>
  );
}

/** The master key just made. It is shown here once and never again: only a keyed hash is kept on the server. */
function MasterKeyShown({ keyText, onClose }: { keyText: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(keyText);
      setCopied(true);
      setCopyFailed(false);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopyFailed(true);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title="Your master key"
      description="Type it in place of the code: at the second sign-in step, or with the username on the cashier, captain, inventory and kitchen pages."
      footer={<Button onClick={onClose}>Done</Button>}
    >
      <Alert tone="warning" title="Shown only once">
        Write it down or save it in a password manager, somewhere the staff who sign in cannot reach. It cannot be shown
        again; if it is lost, make a new one.
      </Alert>
      <div className="mt-3 flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-3">
        <span className="font-mono text-lg font-bold tracking-[0.12em] break-all text-slate-900 select-all sm:text-xl">
          {keyText}
        </span>
        <Button size="sm" variant="outline" icon={copied ? Check : Copy} onClick={() => void copy()} aria-label="Copy the master key">
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
      {copyFailed && (
        <p className="mt-2 text-xs text-slate-500">This browser could not copy for you. Select the key and copy it, or write it down.</p>
      )}
    </Dialog>
  );
}

/** The owner's emergency key for the second sign-in step. Owner only. */
/**
 * The owner's check on how codes leave the server: what is set up (the Fast2SMS key, the WhatsApp template id) and a
 * test message to one number that shows what Fast2SMS answered, which is the quickest way to find out why a code did
 * not arrive. The test code is made up and signs nobody in.
 */
const SOURCE_TEXT: Record<"admin" | "env" | "none", string> = {
  admin: "Saved here",
  env: "From the server settings",
  none: "Not set",
};

/**
 * The owner enters the Fast2SMS API key (checked with Fast2SMS's balance call, which sends nothing; kept sealed and
 * never shown again) and the WhatsApp OTP ID here, instead of in the server settings. What is saved here wins; the
 * server's FAST2SMS_API_KEY / FAST2SMS_OTP_ID are used when nothing is saved.
 */
function SmsSettingsCard() {
  const { data, isLoading, error } = useSmsSettings(true);
  const save = useSaveSmsSettings();
  const remove = useRemoveSmsSettings();
  const [apiKey, setApiKey] = useState("");
  const [otpId, setOtpId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "success" | "warning" | "error"; text: string } | null>(null);
  const otpValue = otpId ?? data?.otpId ?? "";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    try {
      const body: { apiKey?: string; otpId?: string } = {};
      if (apiKey.trim()) body.apiKey = apiKey.trim();
      if (otpId !== null) body.otpId = otpId.trim();
      const result = await save.mutateAsync(body);
      setApiKey("");
      setOtpId(null);
      if (result.check && !result.check.ok) {
        setNotice({ tone: "warning", text: `Saved, but the key could not be checked: ${result.check.detail}` });
      } else {
        setNotice({
          tone: "success",
          text: result.check
            ? `Saved. Fast2SMS accepted the key${result.check.balance ? ` (wallet balance ₹${Number(result.check.balance).toFixed(2)})` : ""}.`
            : "Saved.",
        });
      }
    } catch (err) {
      setNotice({ tone: "error", text: extractErrorMessage(err) });
    }
  }

  async function removeSaved() {
    const ok = await confirmDialog({
      title: "Remove the saved Fast2SMS settings?",
      message: data?.serverKeySet
        ? "Texts will use the key in the server settings again."
        : "No key is set in the server settings, so no code or text can be sent until a key is saved again.",
      confirmLabel: "Remove",
    });
    if (!ok) return;
    setNotice(null);
    try {
      await remove.mutateAsync(undefined);
      setNotice({ tone: "success", text: "Removed." });
    } catch (err) {
      setNotice({ tone: "error", text: extractErrorMessage(err) });
    }
  }

  return (
    <Card>
      <CardHeader
        icon={KeyRound}
        title="Text message settings (owner only)"
        description="The Fast2SMS account that sends sign-in codes, booking texts and birthday wishes. What you save here is used instead of the server settings."
      />
      {isLoading ? (
        <Skeleton className="h-24" />
      ) : error ? (
        <Alert tone="error">{extractErrorMessage(error)}</Alert>
      ) : (
        data && (
          <form className="flex flex-col gap-3" onSubmit={submit} data-testid="sms-settings">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Badge tone={data.source === "none" ? "red" : "green"} dot>
                API key: {SOURCE_TEXT[data.source]}
              </Badge>
              {data.savedKey && <span className="text-slate-600">ends in …{data.keyLast4}</span>}
              <Badge tone={data.otpIdSource === "none" ? "gray" : "green"} dot>
                WhatsApp OTP ID: {SOURCE_TEXT[data.otpIdSource]}
              </Badge>
            </div>
            {data.savedKey && data.updatedByName && (
              <p className="text-xs text-slate-500">
                Saved by {data.updatedByName}
                {data.updatedAt ? ` on ${formatIstDateTime(data.updatedAt)}` : ""}.
              </p>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <Field
                label={data.savedKey ? "New Fast2SMS API key (leave empty to keep the saved one)" : "Fast2SMS API key"}
                htmlFor="sms-api-key"
              >
                <Input
                  id="sms-api-key"
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={data.savedKey ? `Saved key …${data.keyLast4}` : "From Fast2SMS → Dev API"}
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                />
              </Field>
              <Field label="WhatsApp OTP ID (optional)" htmlFor="sms-otp-id">
                <Input
                  id="sms-otp-id"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="From Fast2SMS → WhatsApp OTP template"
                  value={otpValue}
                  onChange={(e) => setOtpId(e.target.value)}
                />
              </Field>
            </div>
            <p className="text-xs text-slate-500">
              The key is checked with Fast2SMS (nothing is sent), kept locked and never shown again, and left out of
              backups. With a WhatsApp OTP ID, codes go out on WhatsApp first.
            </p>
            {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
            <div className="flex flex-wrap gap-2">
              <Button
                type="submit"
                size="sm"
                loading={save.isPending}
                disabled={!apiKey.trim() && otpId === null}
              >
                Save
              </Button>
              {(data.savedKey || data.otpId) && (
                <Button type="button" size="sm" variant="ghost" icon={Trash2} loading={remove.isPending} onClick={() => void removeSaved()}>
                  Remove saved settings
                </Button>
              )}
            </div>
          </form>
        )
      )}
    </Card>
  );
}

function SendingCard({ smsConfigured, whatsappConfigured }: { smsConfigured: boolean; whatsappConfigured: boolean }) {
  const test = useTestSend();
  const [mobile, setMobile] = useState("");
  const [result, setResult] = useState<TestSendResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(via: "whatsapp" | "sms") {
    setError(null);
    setResult(null);
    try {
      setResult(await test.mutateAsync({ mobile, via }));
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  }

  return (
    <Card>
      <CardHeader
        icon={MessageSquareText}
        title="How codes are sent (owner only)"
        description="A code goes to every mobile number added for a login. Send a test message to a number to see what Fast2SMS answers when a code does not arrive."
      />
      <ul className="flex flex-col gap-1.5 text-sm" data-testid="sending-status">
        <li className="flex flex-wrap items-center gap-2">
          <Badge tone={whatsappConfigured ? "green" : "gray"} dot>
            {whatsappConfigured ? "WhatsApp is set up" : "WhatsApp is not set up"}
          </Badge>
          <span className="text-slate-600">
            {whatsappConfigured
              ? "Codes go out on WhatsApp first, and as a text message when WhatsApp cannot deliver."
              : "Add the WhatsApp OTP ID in Text message settings above to send codes on WhatsApp."}
          </span>
        </li>
        <li className="flex flex-wrap items-center gap-2">
          <Badge tone={smsConfigured ? "green" : "red"} dot>
            {smsConfigured ? "Fast2SMS key is set" : "Fast2SMS key is missing"}
          </Badge>
          <span className="text-slate-600">
            {smsConfigured
              ? "Text messages use Fast2SMS's quick route, which needs a recharge of 100 rupees or more on the Fast2SMS account. If it refuses, the test below says why."
              : "Nothing can be sent until a Fast2SMS API key is saved in Text message settings above."}
          </span>
        </li>
      </ul>
      <form
        className="mt-3 flex flex-col gap-2 border-t border-slate-100 pt-3 sm:flex-row sm:items-end"
        onSubmit={(e) => e.preventDefault()}
      >
        <Field label="Send a test to" className="sm:w-56" htmlFor="otp-test-mobile">
          <Input
            id="otp-test-mobile"
            inputMode="tel"
            autoComplete="off"
            placeholder="10-digit mobile number"
            value={mobile}
            onChange={(e) => setMobile(e.target.value)}
          />
        </Field>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            icon={MessageSquareText}
            loading={test.isPending && test.variables?.via === "whatsapp"}
            disabled={!mobile.trim() || test.isPending}
            onClick={() => void run("whatsapp")}
          >
            Test WhatsApp
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            icon={Smartphone}
            loading={test.isPending && test.variables?.via === "sms"}
            disabled={!mobile.trim() || test.isPending}
            onClick={() => void run("sms")}
          >
            Test text message
          </Button>
        </div>
      </form>
      {error && (
        <div className="mt-3">
          <Alert tone="error">{error}</Alert>
        </div>
      )}
      {result && (
        <div className="mt-3" data-testid="test-send-result">
          <Alert
            tone={result.ok ? "success" : "error"}
            title={
              result.ok
                ? `Fast2SMS accepted the ${result.via === "whatsapp" ? "WhatsApp message" : "text message"} for ${result.to}`
                : `The ${result.via === "whatsapp" ? "WhatsApp message" : "text message"} to ${result.to} was not sent`
            }
          >
            {result.ok
              ? `Check the phone. If nothing arrives, look at the delivery report in the Fast2SMS panel${result.requestId ? ` (this message's request id is ${result.requestId})` : ""}: ${result.via === "whatsapp" ? "the number may not be on WhatsApp" : "the number may be on the Do Not Disturb list, or the message may be held up or filtered by the operator"}.`
              : result.detail}
          </Alert>
        </div>
      )}
    </Card>
  );
}

function MasterKeyCard({ onMessage }: { onMessage: (m: { tone: "success" | "error"; text: string }) => void }) {
  const { data: status, isLoading, error } = useMasterKey(true);
  const make = useMakeMasterKey();
  const remove = useRemoveMasterKey();
  const setScope = useSetMasterKeyScope();
  const [shown, setShown] = useState<string | null>(null);

  async function changeScope(onlyWhenTextFails: boolean) {
    try {
      await setScope.mutateAsync(onlyWhenTextFails);
      onMessage({
        tone: "success",
        text: onlyWhenTextFails
          ? "The master key now works only for a login whose text message could not be sent."
          : "The master key now works at any time.",
      });
    } catch (err) {
      onMessage({ tone: "error", text: extractErrorMessage(err) });
    }
  }

  async function makeKey() {
    if (status?.exists) {
      const ok = await confirmDialog({
        title: "Make a new master key?",
        message: "The current master key stops working at once. The new one is shown once.",
        confirmLabel: "Make a new key",
      });
      if (!ok) return;
    }
    try {
      const res = await make.mutateAsync();
      setShown(res.key);
    } catch (err) {
      onMessage({ tone: "error", text: extractErrorMessage(err) });
    }
  }

  async function removeKey() {
    const ok = await confirmDialog({
      title: "Remove the master key?",
      message: "Nobody will be able to get past the code step, or sign in on the cashier, captain, inventory and kitchen pages, with it. You can make a new one at any time.",
      confirmLabel: "Remove",
    });
    if (!ok) return;
    try {
      await remove.mutateAsync();
      onMessage({ tone: "success", text: "The master key was removed." });
    } catch (err) {
      onMessage({ tone: "error", text: extractErrorMessage(err) });
    }
  }

  return (
    <Card>
      <CardHeader
        icon={LifeBuoy}
        title="Master key (owner only)"
        description="The owner's bypass for the sign-in code. At the second sign-in step it is typed in place of the code (the password is still needed). On the cashier, captain, inventory and kitchen pages it is typed with a username, instead of the code or the password, and signs in any of those logins that has codes on. Anyone who has it gets into those logins, so keep it away from the people who sign in. Every use is in the audit log."
      />
      {isLoading ? (
        <Skeleton className="h-12 w-full" />
      ) : error ? (
        <Alert tone="error">{extractErrorMessage(error)}</Alert>
      ) : (
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="min-w-0 text-sm">
            {status?.exists ? (
              <>
                <p className="flex flex-wrap items-center gap-2 font-medium text-slate-800">
                  Master key <span className="font-mono">{status.hint}</span>
                  <Badge tone="green" dot>
                    Active
                  </Badge>
                </p>
                <p className="text-xs text-slate-500">
                  Made by {status.createdByName}
                  {status.createdAt ? ` · ${formatIstDateTime(status.createdAt)}` : ""}
                </p>
                <p className="text-xs text-slate-500">
                  {status.useCount > 0
                    ? `Used ${status.useCount} time${status.useCount === 1 ? "" : "s"}; last by ${status.lastUsedByName}${
                        status.lastUsedAt ? ` · ${formatIstDateTime(status.lastUsedAt)}` : ""
                      }`
                    : "Never used"}
                </p>
              </>
            ) : (
              <p className="text-slate-500">There is no master key yet. Make one and keep it somewhere safe.</p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" icon={KeyRound} loading={make.isPending} onClick={() => void makeKey()}>
              {status?.exists ? "Make a new key" : "Make master key"}
            </Button>
            {status?.exists && (
              <Button size="sm" variant="outline" icon={Trash2} loading={remove.isPending} onClick={() => void removeKey()}>
                Remove
              </Button>
            )}
          </div>
        </div>
      )}
      {status?.exists && (
        <div className="mt-3 border-t border-slate-100 pt-3">
          <Switch
            id="otp-master-key-scope"
            checked={status.onlyWhenTextFails}
            disabled={setScope.isPending}
            onChange={(on) => void changeScope(on)}
            label="Only when a text message could not be sent"
            description="Off: it works at any time. On: it works only for a login whose text just failed (at the second step, or after Send me a code on the other pages), so it is no way round a code that was sent."
          />
        </div>
      )}
      {shown && <MasterKeyShown keyText={shown} onClose={() => setShown(null)} />}
    </Card>
  );
}

interface Shown {
  user: OtpUser;
  title: string;
  validMinutes: number;
  codes: NewCode[];
}

function UserRow({
  user,
  canEdit,
  serverSwitchedOff,
  onToggle,
  onIssue,
  onHistory,
  onNumbers,
  busy,
}: {
  user: OtpUser;
  canEdit: boolean;
  serverSwitchedOff: boolean;
  onToggle: (user: OtpUser, enabled: boolean) => void;
  onIssue: (user: OtpUser) => void;
  onHistory: (user: OtpUser) => void;
  onNumbers: (user: OtpUser) => void;
  busy: boolean;
}) {
  const manageable = canEdit && user.canManage;
  return (
    <li className="flex flex-col gap-3 rounded-xl border border-slate-200 p-3 sm:p-4 md:flex-row md:items-center md:justify-between">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold break-all text-slate-900">{user.username}</span>
          {user.isOwner && <Badge tone="violet">Owner</Badge>}
          {user.you && <Badge tone="blue">You</Badge>}
          <Badge tone="gray">{AREA_LABELS[user.area] ?? user.area}</Badge>
        </div>
        <p className="mt-1 text-sm text-slate-500">{howItWorks(user)}</p>
        {user.enabled && user.authorizedByName && (
          <p className="mt-0.5 text-xs text-slate-500">
            Authorised by <span className="font-medium text-slate-700">{user.authorizedByName}</span>
            {user.authorizedAt ? ` · ${formatIstDateTime(user.authorizedAt)}` : ""}
          </p>
        )}
        {user.enabled && (
          <p className="mt-0.5 flex items-start gap-1 text-xs text-slate-500">
            <Smartphone size={12} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>Codes are texted to {user.contacts.map(contactText).join(" and ")}</span>
          </p>
        )}
        {user.needsNumber && (
          <p className="mt-0.5 text-xs text-amber-700" data-testid="needs-number">
            No mobile number is set, so sign-in codes are off and this login signs in with the password only. Turn on Allow
            codes and enter a number to use them.
          </p>
        )}
        {!user.canManage && <p className="mt-0.5 text-xs text-amber-700">Only the owner can manage this login's codes.</p>}
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex items-center gap-2">
          <Switch
            id={`otp-${user.kind}-${user.id}`}
            checked={user.enabled}
            disabled={!manageable || busy}
            onChange={(enabled) => onToggle(user, enabled)}
          />
          <label htmlFor={`otp-${user.kind}-${user.id}`} className="text-sm font-medium text-slate-800">
            Allow codes
          </label>
        </div>
        {user.enabled && (
          <Badge tone={user.activeCodes > 0 ? "green" : "gray"} dot>
            {user.activeCodes} unused
          </Badge>
        )}
        {user.enabled && serverSwitchedOff && <Badge tone="amber">Switched off on the server</Badge>}
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            icon={KeyRound}
            disabled={!user.enabled || !manageable}
            onClick={() => onIssue(user)}
          >
            Issue code
          </Button>
          <Button
            size="sm"
            variant="outline"
            icon={Smartphone}
            disabled={!user.enabled || !manageable}
            onClick={() => onNumbers(user)}
          >
            {user.contacts.length ? `Numbers (${user.contacts.length})` : "Add number"}
          </Button>
          <Button size="sm" variant="outline" icon={History} disabled={!user.canManage} onClick={() => onHistory(user)}>
            History
          </Button>
        </div>
      </div>
    </li>
  );
}

export default function SignInCodes() {
  const canEdit = useCanEdit("admins");
  const isOwner = useAdmin().profile?.isOwner === true;
  const { data, isLoading, error } = useOtpUsers();
  const setEnabled = useSetOtpEnabled();
  const [issueFor, setIssueFor] = useState<OtpUser | null>(null);
  const [historyFor, setHistoryFor] = useState<OtpUser | null>(null);
  const [allowFor, setAllowFor] = useState<OtpUser | null>(null);
  const [allowError, setAllowError] = useState<string | null>(null);
  const [numbersFor, setNumbersFor] = useState<{ kind: OtpUser["kind"]; id: string } | null>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  const [message, setMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  const users = data?.users ?? NO_USERS;
  const adminPortal = users.filter((u) => u.mode === "two-step");
  const others = users.filter((u) => u.mode === "code-login");
  // Looked up again on every render, so the dialog shows the numbers as they are right after an add or a remove.
  const numbersUser = numbersFor ? users.find((u) => u.kind === numbersFor.kind && u.id === numbersFor.id) : undefined;

  /** Turning codes off asks first; turning them on opens the dialog where the mobile number is given. */
  async function toggle(user: OtpUser, enabled: boolean) {
    setMessage(null);
    if (enabled) {
      setAllowError(null);
      setAllowFor(user);
      return;
    }
    const ok = await confirmDialog({
      title: `Turn off sign-in codes for ${user.username}?`,
      message: `Unused codes for ${user.username} stop working and the login goes back to the password only.`,
      confirmLabel: "Turn off",
    });
    if (!ok) return;
    try {
      await setEnabled.mutateAsync({ kind: user.kind, id: user.id, enabled: false });
      setMessage({ tone: "success", text: `Sign-in codes are off for ${user.username}.` });
    } catch (err) {
      setMessage({ tone: "error", text: extractErrorMessage(err) });
    }
  }

  async function allow(user: OtpUser, mobile: string, name: string) {
    setAllowError(null);
    try {
      const res = await setEnabled.mutateAsync({
        kind: user.kind,
        id: user.id,
        enabled: true,
        ...(mobile.trim() ? { number: { mobile, name } } : {}),
      });
      setAllowFor(null);
      if (res.codes.length > 0) {
        setShown({ user: res.user, title: "Your first sign-in code", validMinutes: 24 * 60, codes: res.codes });
      } else {
        setMessage({
          tone: "success",
          text: `${user.username} can now use sign-in codes. A code is texted to ${res.user.contacts.map((c) => c.mobile).join(" and ")} when they sign in.`,
        });
      }
    } catch (err) {
      setAllowError(extractErrorMessage(err));
    }
  }

  return (
    <Page className="max-w-5xl">
      <PageHeader
        title="Sign-in codes"
        description="One-time codes of 6 letters and digits. The admin portal asks for one after the password; cashier, captain, inventory and kitchen logins can use one instead of the password. Only logins you allow are asked. Give a login mobile numbers (one for each person who authorises it) and a code is sent to each (on WhatsApp or as a text) when it signs in; otherwise you hand them out. Either way the audit log names who authorised each code."
      />

      {data?.serverSwitchedOff && (
        <Alert tone="warning" title="Sign-in codes are switched off on the server">
          OTP_DISABLED is set in the server settings, so nobody is asked for a code and no code signs anyone in. Remove it
          and restart the server to use sign-in codes again.
        </Alert>
      )}
      {data && !data.smsConfigured && users.some((u) => u.contacts.length > 0) && (
        <Alert tone="warning" title="Text messages are not set up">
          Some logins have mobile numbers, but no Fast2SMS key is saved, so no code can be sent. The owner adds it in
          Text message settings on this page; issue codes by hand until then.
        </Alert>
      )}
      {message && (
        <Alert tone={message.tone} onClose={() => setMessage(null)}>
          {message.text}
        </Alert>
      )}
      {!canEdit && (
        <Alert tone="info">You can look at who may use codes. Changing them needs Edit access to Admin Users.</Alert>
      )}
      {isOwner && <SmsSettingsCard />}
      {isOwner && (
        <SendingCard smsConfigured={data?.smsConfigured ?? false} whatsappConfigured={data?.whatsappConfigured ?? false} />
      )}
      {isOwner && <MasterKeyCard onMessage={setMessage} />}

      {isLoading ? (
        <Skeleton className="h-40 w-full" />
      ) : error ? (
        <Alert tone="error">{extractErrorMessage(error)}</Alert>
      ) : users.length === 0 ? (
        <EmptyState icon={ShieldCheck} title="No logins yet" description="Create logins under Admin Users first." />
      ) : (
        <>
          <Card>
            <CardHeader
              icon={ShieldCheck}
              title="Admin portal logins: password, then a code"
              description="Allowing codes for one of these makes its sign-in a two-step sign-in. Turning it on for your own login makes a first code for you at once, so you cannot lock yourself out."
            />
            {adminPortal.length === 0 ? (
              <p className="text-sm text-slate-500">No admin portal logins.</p>
            ) : (
              <ul className="flex flex-col gap-2" role="list">
                {adminPortal.map((u) => (
                  <UserRow
                    key={`${u.kind}-${u.id}`}
                    user={u}
                    canEdit={canEdit}
                    serverSwitchedOff={data?.serverSwitchedOff ?? false}
                    busy={setEnabled.isPending}
                    onToggle={(user, enabled) => void toggle(user, enabled)}
                    onIssue={setIssueFor}
                    onHistory={setHistoryFor}
                    onNumbers={(user) => setNumbersFor({ kind: user.kind, id: user.id })}
                  />
                ))}
              </ul>
            )}
          </Card>

          <Card>
            <CardHeader
              icon={KeyRound}
              title="Cashier, captain, inventory and kitchen logins: password or a code"
              description="These can still sign in with their password. Once allowed, a code you issue also signs them in on their own page, once."
            />
            {others.length === 0 ? (
              <p className="text-sm text-slate-500">No other logins.</p>
            ) : (
              <ul className="flex flex-col gap-2" role="list">
                {others.map((u) => (
                  <UserRow
                    key={`${u.kind}-${u.id}`}
                    user={u}
                    canEdit={canEdit}
                    serverSwitchedOff={data?.serverSwitchedOff ?? false}
                    busy={setEnabled.isPending}
                    onToggle={(user, enabled) => void toggle(user, enabled)}
                    onIssue={setIssueFor}
                    onHistory={setHistoryFor}
                    onNumbers={(user) => setNumbersFor({ kind: user.kind, id: user.id })}
                  />
                ))}
              </ul>
            )}
          </Card>
        </>
      )}

      {issueFor && (
        <IssueDialog
          user={issueFor}
          maxActive={data?.maxActiveCodes ?? 10}
          onClose={() => setIssueFor(null)}
          onIssued={(res) => {
            setShown({ user: issueFor, title: "Sign-in code ready", ...res });
            setIssueFor(null);
          }}
        />
      )}
      {allowFor && (
        <AllowDialog
          user={allowFor}
          smsConfigured={data?.smsConfigured ?? false}
          busy={setEnabled.isPending}
          error={allowError}
          onClose={() => setAllowFor(null)}
          onAllow={(mobile, name) => void allow(allowFor, mobile, name)}
        />
      )}
      {numbersUser && (
        <NumbersDialog
          user={numbersUser}
          maxMobiles={data?.maxMobiles ?? 5}
          smsConfigured={data?.smsConfigured ?? false}
          onClose={() => setNumbersFor(null)}
          onSwitchedOff={(username) => {
            setNumbersFor(null);
            setMessage({ tone: "success", text: `Sign-in codes are off for ${username}: the last number was removed, and codes need one.` });
          }}
        />
      )}
      {historyFor && <HistoryDialog user={historyFor} canEdit={canEdit} onClose={() => setHistoryFor(null)} />}
      {shown && (
        <CodesShown
          username={shown.user.username}
          title={shown.title}
          validMinutes={shown.validMinutes}
          codes={shown.codes}
          onClose={() => setShown(null)}
        />
      )}
    </Page>
  );
}
