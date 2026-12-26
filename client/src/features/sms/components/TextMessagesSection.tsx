import { Check, KeyRound, Megaphone, MessageSquareText, Pencil, Plus, RotateCcw, Smartphone, Trash2 } from "lucide-react";
import { useState } from "react";

import { useAdmin, useCanEdit } from "../../../lib/adminAuth";
import { formatIstDateTime } from "../../../lib/istDate";
import { extractErrorMessage } from "../../../shared/api/client";
import { confirmDialog } from "../../../shared/ui/confirm";
import { Alert, Badge, Button, Card, CardHeader, Field, Input, Skeleton, Switch, Textarea } from "../../../shared/ui/ui";
import type { SmsLimits, SmsSettings, TestSendResult } from "../../otp/api";
import {
  useClearSmsCounters,
  useRemoveSmsSettings,
  useResetSmsLimits,
  useSaveSmsLimits,
  useSaveSmsSettings,
  useSmsSettings,
  useTestSend,
} from "../../otp/queries";
import { renderSms, smsParts, type CampaignTemplate, type SmsText } from "../api";
import {
  useCampaignTemplates,
  useCreateCampaignTemplate,
  useDeleteCampaignTemplate,
  useSaveSmsTexts,
  useSmsTexts,
  useUpdateCampaignTemplate,
} from "../queries";

// Restaurant Settings → Text messages: the Fast2SMS account, how often texts may be sent, a test message, and the
// wording of every text the app sends. The account, limits and test are the owner's; the wording follows the
// Restaurant Settings access.

const SOURCE_TEXT: Record<"admin" | "env" | "none", string> = {
  admin: "Saved here",
  env: "From the server settings",
  none: "Not set",
};

const LIMIT_FIELDS: { key: keyof SmsLimits; label: string; unit: string; hint: string }[] = [
  { key: "codeWaitSeconds", label: "Wait between codes to one login", unit: "seconds", hint: "After a code is sent, a new one can be asked for after this." },
  { key: "codesPerHour", label: "Codes per hour to one login", unit: "an hour", hint: "Each send counts once, however many numbers the login has." },
  { key: "restaurantPerHour", label: "Texts per hour for the restaurant", unit: "an hour", hint: "Every message, codes and tests together (a login with 3 numbers uses 3)." },
  { key: "testWaitSeconds", label: "Wait between test messages", unit: "seconds", hint: "For the Test WhatsApp / Test text message buttons below." },
  { key: "testsPerHour", label: "Test messages per hour", unit: "an hour", hint: "Tests have their own limit, so they don't use up a login's codes." },
];

/**
 * The owner's sending limits: how often codes and test messages may be sent, with defaults, ranges and a way to clear
 * the counters at once (they are kept in memory and otherwise only reset with a restart or as the hour passes).
 */
function SendingLimits({ settings }: { settings: SmsSettings }) {
  const save = useSaveSmsLimits();
  const reset = useResetSmsLimits();
  const clear = useClearSmsCounters();
  const [draft, setDraft] = useState<Partial<Record<keyof SmsLimits, string>>>({});
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const value = (key: keyof SmsLimits) => draft[key] ?? String(settings.limits[key]);
  const changed = (Object.keys(draft) as (keyof SmsLimits)[]).some((k) => draft[k] !== String(settings.limits[k]));
  const atDefaults = (Object.keys(settings.defaultLimits) as (keyof SmsLimits)[]).every(
    (k) => settings.limits[k] === settings.defaultLimits[k]
  );

  async function run(action: () => Promise<unknown>, done: string) {
    setNotice(null);
    try {
      await action();
      setDraft({});
      setNotice({ tone: "success", text: done });
    } catch (err) {
      setNotice({ tone: "error", text: extractErrorMessage(err) });
    }
  }

  return (
    <form
      className="mt-4 flex flex-col gap-3 border-t border-slate-100 pt-4"
      data-testid="sms-limits"
      onSubmit={(e) => {
        e.preventDefault();
        const body: Partial<SmsLimits> = {};
        for (const key of Object.keys(draft) as (keyof SmsLimits)[]) body[key] = Number(draft[key]);
        void run(() => save.mutateAsync(body), "Sending limits saved.");
      }}
    >
      <div>
        <p className="text-sm font-semibold text-slate-900">Sending limits</p>
        <p className="text-xs text-slate-500">
          Keep a stuck button or a misuse from emptying the Fast2SMS wallet. They apply within a few seconds of saving.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {LIMIT_FIELDS.map((field) => {
          const range = settings.limitRanges[field.key];
          return (
            <Field key={field.key} label={field.label} htmlFor={`sms-limit-${field.key}`} hint={`${field.hint} ${range.min} to ${range.max}; default ${settings.defaultLimits[field.key]}.`}>
              <div className="flex items-center gap-2">
                <Input
                  id={`sms-limit-${field.key}`}
                  type="number"
                  inputMode="numeric"
                  min={range.min}
                  max={range.max}
                  step={1}
                  className="w-28"
                  value={value(field.key)}
                  onChange={(e) => setDraft((d) => ({ ...d, [field.key]: e.target.value }))}
                />
                <span className="text-sm whitespace-nowrap text-slate-500">{field.unit}</span>
              </div>
            </Field>
          );
        })}
      </div>
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" loading={save.isPending} disabled={!changed}>
          Save limits
        </Button>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          loading={reset.isPending}
          disabled={atDefaults && !changed}
          onClick={() => void run(() => reset.mutateAsync(undefined), "Sending limits are back to the defaults.")}
        >
          Back to defaults
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          loading={clear.isPending}
          onClick={() =>
            void run(
              () => clear.mutateAsync(undefined),
              "The counters are cleared. Codes and tests can be sent again now."
            )
          }
        >
          Clear the counters now
        </Button>
      </div>
    </form>
  );
}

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
      {data && <SendingLimits settings={data} />}
    </Card>
  );
}

/**
 * What is set up for sending and a test message to one number that shows what Fast2SMS answered: the quickest way to
 * find out why a text did not arrive. The test code is made up and signs nobody in.
 */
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


/** One text message's wording, with its switch, placeholders, live preview and Reset to default. */
function TextTemplate({ text, maxLength, canEdit }: { text: SmsText; maxLength: number; canEdit: boolean }) {
  const save = useSaveSmsTexts();
  const [draft, setDraft] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const value = draft ?? text.template;
  const preview = renderSms(value, text.sample);
  const dirty = draft !== null && draft.trim() !== text.template;

  async function run(change: { template?: string; enabled?: boolean }, done: string) {
    setNotice(null);
    try {
      await save.mutateAsync({ [text.kind]: change });
      setDraft(null);
      setNotice({ tone: "success", text: done });
    } catch (err) {
      setNotice({ tone: "error", text: extractErrorMessage(err) });
    }
  }

  return (
    <div className="flex flex-col gap-2 border-t border-slate-100 pt-4 first:border-t-0 first:pt-0" data-testid={`sms-text-${text.kind}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold text-slate-900">{text.label}</p>
        {text.switchable ? (
          <Switch
            checked={text.enabled}
            disabled={!canEdit || save.isPending}
            onChange={(on) => void run({ enabled: on }, on ? `${text.label}: switched on.` : `${text.label}: switched off.`)}
            label={text.enabled ? "On" : "Off"}
          />
        ) : (
          <Badge tone="gray">Always sent</Badge>
        )}
      </div>
      <Textarea
        aria-label={`${text.label} text`}
        rows={3}
        maxLength={maxLength}
        disabled={!canEdit}
        value={value}
        onChange={(e) => setDraft(e.target.value)}
      />
      <p className="text-xs text-slate-500">
        You can use{" "}
        {Object.entries(text.placeholders).map(([key, meaning], i) => (
          <span key={key}>
            {i > 0 && ", "}
            <button
              type="button"
              className="font-mono text-orange-700 hover:underline disabled:no-underline"
              disabled={!canEdit}
              title={`Add {${key}}: ${meaning}`}
              onClick={() => setDraft(`${value}${value.endsWith(" ") || !value ? "" : " "}{${key}}`)}
            >
              {`{${key}}`}
            </button>{" "}
            ({meaning})
          </span>
        ))}
        {text.required.length > 0 && `. Must contain ${text.required.map((k) => `{${k}}`).join(", ")}.`}
      </p>
      <div className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700" data-testid={`sms-preview-${text.kind}`}>
        <span className="text-xs font-medium tracking-wide text-slate-500 uppercase">Preview</span>
        <p className="mt-0.5 break-words">{preview || "—"}</p>
        <p className="mt-1 text-xs text-slate-500">
          {preview.length} characters · {smsParts(preview.length)} SMS{smsParts(preview.length) > 1 ? " parts (each part is charged)" : ""}
        </p>
      </div>
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
      {canEdit && (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            icon={Check}
            loading={save.isPending && dirty}
            disabled={!dirty}
            onClick={() => void run({ template: value }, `${text.label}: text saved.`)}
          >
            Save text
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            icon={RotateCcw}
            disabled={text.isDefault && !dirty}
            onClick={() => void run({ template: "" }, `${text.label}: back to the default text.`)}
          >
            Reset to default
          </Button>
        </div>
      )}
    </div>
  );
}

/** The wording of every text message, with a switch for the ones that can be turned off. */
function TextTemplatesCard() {
  const { data, isLoading, error } = useSmsTexts();
  const canEdit = useCanEdit("settings");
  return (
    <Card>
      <CardHeader
        icon={MessageSquareText}
        title="Message texts"
        description="The words of each text message. Placeholders in {braces} are filled in when it is sent. The WhatsApp sign-in message can't be changed here: its wording is a template approved by WhatsApp."
      />
      {isLoading ? (
        <Skeleton className="h-40" />
      ) : error ? (
        <Alert tone="error">{extractErrorMessage(error)}</Alert>
      ) : (
        data && (
          <div className="flex flex-col gap-4">
            {data.texts.map((text) => (
              <TextTemplate key={text.kind} text={text} maxLength={data.maxLength} canEdit={canEdit} />
            ))}
          </div>
        )
      )}
    </Card>
  );
}

/** Placeholders shown as buttons that add them to the text. */
function PlaceholderButtons({
  placeholders,
  disabled,
  onAdd,
}: {
  placeholders: Record<string, string>;
  disabled: boolean;
  onAdd: (key: string) => void;
}) {
  return (
    <p className="text-xs text-slate-500">
      You can use{" "}
      {Object.entries(placeholders).map(([key, meaning], i) => (
        <span key={key}>
          {i > 0 && ", "}
          <button
            type="button"
            className="font-mono text-orange-700 hover:underline disabled:no-underline"
            disabled={disabled}
            title={`Add {${key}}: ${meaning}`}
            onClick={() => onAdd(key)}
          >
            {`{${key}}`}
          </button>{" "}
          ({meaning})
        </span>
      ))}
    </p>
  );
}

/** The add / edit form of one campaign template, with the live preview and SMS count. */
function CampaignTemplateForm({
  initial,
  maxLength,
  placeholders,
  sample,
  onDone,
  onCancel,
}: {
  initial?: CampaignTemplate;
  maxLength: number;
  placeholders: Record<string, string>;
  sample: Record<string, string>;
  onDone: (text: string) => void;
  onCancel?: () => void;
}) {
  const create = useCreateCampaignTemplate();
  const update = useUpdateCampaignTemplate();
  const [name, setName] = useState(initial?.name ?? "");
  const [message, setMessage] = useState(initial?.message ?? "");
  const [error, setError] = useState<string | null>(null);
  const preview = renderSms(message, sample);
  const busy = create.isPending || update.isPending;
  const prefix = initial ? `edit-${initial._id}` : "new";

  async function submit() {
    setError(null);
    try {
      const input = { name: name.trim(), message: message.trim() };
      if (initial) await update.mutateAsync({ id: initial._id, input });
      else await create.mutateAsync(input);
      onDone(initial ? `Template "${input.name}" updated.` : `Template "${input.name}" saved.`);
      if (!initial) {
        setName("");
        setMessage("");
      }
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  }

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-slate-200 p-3" data-testid={`campaign-form-${prefix}`}>
      <Field label="Template name" htmlFor={`campaign-name-${prefix}`}>
        <Input
          id={`campaign-name-${prefix}`}
          maxLength={60}
          placeholder="e.g. Diwali offer"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <Field label="Message" htmlFor={`campaign-message-${prefix}`}>
        <Textarea
          id={`campaign-message-${prefix}`}
          rows={3}
          maxLength={maxLength}
          placeholder="e.g. Hi {name}, 20% off at {restaurant} this weekend!"
          value={message}
          onChange={(e) => setMessage(e.target.value)}
        />
      </Field>
      <PlaceholderButtons
        placeholders={placeholders}
        disabled={false}
        onAdd={(key) => setMessage(`${message}${message.endsWith(" ") || !message ? "" : " "}{${key}}`)}
      />
      <div className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">
        <span className="text-xs font-medium tracking-wide text-slate-500 uppercase">Preview</span>
        <p className="mt-0.5 break-words">{preview || "—"}</p>
        <p className="mt-1 text-xs text-slate-500">
          {preview.length} characters · {smsParts(preview.length)} SMS{smsParts(preview.length) > 1 ? " parts (each part is charged, for every guest)" : ""}
        </p>
      </div>
      {error && <Alert tone="error">{error}</Alert>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" icon={initial ? Check : Plus} loading={busy} disabled={!name.trim() || !message.trim()} onClick={() => void submit()}>
          {initial ? "Save template" : "Add template"}
        </Button>
        {onCancel && (
          <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </div>
  );
}

/** Bulk SMS templates: written here, picked on the Customers page when a campaign is sent. */
function CampaignTemplatesCard() {
  const canEdit = useCanEdit("settings");
  const { data, isLoading, error } = useCampaignTemplates();
  const remove = useDeleteCampaignTemplate();
  const [editing, setEditing] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  return (
    <Card data-testid="campaign-templates">
      <CardHeader
        icon={Megaphone}
        title="Campaign templates (bulk SMS)"
        description="Saved messages for offers, festivals or events. Customers → Bulk SMS picks one and sends it to every guest who agreed to receive offers."
      />
      {isLoading ? (
        <Skeleton className="h-32" />
      ) : error ? (
        <Alert tone="error">{extractErrorMessage(error)}</Alert>
      ) : (
        data && (
          <div className="flex flex-col gap-3">
            {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
            {data.templates.length === 0 && <p className="text-sm text-slate-500">No campaign templates yet.</p>}
            <ul className="flex flex-col gap-2">
              {data.templates.map((t) =>
                editing === t._id ? (
                  <li key={t._id}>
                    <CampaignTemplateForm
                      initial={t}
                      maxLength={data.maxLength}
                      placeholders={data.placeholders}
                      sample={data.sample}
                      onCancel={() => setEditing(null)}
                      onDone={(text) => {
                        setEditing(null);
                        setNotice({ tone: "success", text });
                      }}
                    />
                  </li>
                ) : (
                  <li key={t._id} className="flex items-start justify-between gap-3 rounded-lg bg-slate-50 p-3" data-testid="campaign-template">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900">{t.name}</p>
                      <p className="mt-0.5 break-words text-sm text-slate-600">{t.message}</p>
                      <p className="mt-1 text-xs text-slate-500">
                        Preview: {renderSms(t.message, data.sample)}
                      </p>
                    </div>
                    {canEdit && (
                      <div className="flex shrink-0 gap-1">
                        <Button type="button" size="sm" variant="secondary" icon={Pencil} onClick={() => setEditing(t._id)}>
                          Edit
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          icon={Trash2}
                          aria-label={`Delete template ${t.name}`}
                          className="text-red-700"
                          onClick={async () => {
                            const ok = await confirmDialog({ title: `Delete the template "${t.name}"?`, message: "Campaigns already sent keep their message.", confirmLabel: "Delete" });
                            if (!ok) return;
                            try {
                              await remove.mutateAsync(t._id);
                              setNotice({ tone: "success", text: `Template "${t.name}" deleted.` });
                            } catch (err) {
                              setNotice({ tone: "error", text: extractErrorMessage(err) });
                            }
                          }}
                        />
                      </div>
                    )}
                  </li>
                )
              )}
            </ul>
            {canEdit && (
              <CampaignTemplateForm
                maxLength={data.maxLength}
                placeholders={data.placeholders}
                sample={data.sample}
                onDone={(text) => setNotice({ tone: "success", text })}
              />
            )}
          </div>
        )
      )}
    </Card>
  );
}

/** Restaurant Settings → Text messages. */
export function TextMessagesSection() {
  const isOwner = useAdmin().profile?.isOwner === true;
  const settings = useSmsSettings(isOwner).data;
  const smsConfigured = !!settings && settings.source !== "none";
  return (
    <div className="flex flex-col gap-5">
      {isOwner ? (
        <>
          <SmsSettingsCard />
          <SendingCard smsConfigured={smsConfigured} whatsappConfigured={smsConfigured && settings?.otpIdSource !== "none"} />
        </>
      ) : (
        <Alert tone="info">The Fast2SMS account, the sending limits and the test messages are managed by the owner.</Alert>
      )}
      <TextTemplatesCard />
      <CampaignTemplatesCard />
    </div>
  );
}
