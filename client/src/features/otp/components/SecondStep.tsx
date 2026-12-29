import { KeyRound, MessageSquareText, ShieldCheck } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { extractErrorMessage } from "../../../shared/api/client";
import { Button, ErrorText } from "../../../shared/ui/ui";
import { isCompleteCode, isCompleteMasterKey } from "../code";
import type { OtpChallenge, ResendResult } from "../signIn";
import { CodeField } from "./CodeField";
import { MasterKeyField } from "./MasterKeyField";
import { useCooldown } from "./useCooldown";

const RESEND_SECONDS = 30;

/**
 * The second sign-in step, shown in the sign-in card after the password was right: the 6-character code. When mobile
 * numbers were set for the login a code has just been texted to each; otherwise it is the one the person who authorises
 * sign-ins issued. The owner's master key can be typed instead of a code (the page says when that is because no text
 * could be sent).
 */
export function SecondStep({
  pending,
  loading,
  error,
  onSubmit,
  onBack,
  onResend,
}: {
  pending: OtpChallenge;
  loading: boolean;
  error: string | null;
  onSubmit: (code: string) => void;
  onBack: () => void;
  /** Texts a new code and says what happened. */
  onResend: () => Promise<ResendResult>;
}) {
  const [code, setCode] = useState("");
  const [masterKey, setMasterKey] = useState("");
  // No text got through (at the password step or when asking again): the owner's master key may be used.
  const [failed, setFailed] = useState(pending.canText === true && pending.smsFailed === true);
  const [useKey, setUseKey] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [resendError, setResendError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  // The wait between codes is the owner's setting; the server says what it is.
  const resendSeconds = pending.resendSeconds ?? RESEND_SECONDS;
  const cooldown = useCooldown(pending.smsSent ? resendSeconds : (pending.waitSeconds ?? 0));
  useEffect(() => input.current?.focus(), [useKey]);

  async function resend() {
    setAsking(true);
    setNote(null);
    setResendError(null);
    try {
      const res = await onResend();
      setNote(res.message);
      setFailed(res.failed);
      cooldown.start(res.resendSeconds ?? resendSeconds);
    } catch (err) {
      setResendError(extractErrorMessage(err));
    } finally {
      setAsking(false);
    }
  }

  // A login can have several numbers (one for each authoriser): each phone gets its own code and any one signs in.
  const several = (pending.sentTo ?? "").includes(",");
  // On WhatsApp, as a text, or some of each: say which, so the person knows where to look.
  const sentWord = pending.channel === "whatsapp" ? "sent on WhatsApp" : pending.channel === "mixed" ? "sent" : "texted";
  const intro = pending.smsSent
    ? several
      ? `A different code was ${sentWord} to each of ${pending.sentTo}. Type any one of them below; it works once and expires in 10 minutes.`
      : `A code was ${sentWord} to ${pending.sentTo}. Type it below; it works once and expires in 10 minutes.`
    : pending.canText && pending.smsFailed
      ? `We could not send a code to ${pending.sentTo}. Ask the person who authorises your sign-ins for one.`
      : pending.canText && pending.throttled === "wait"
        ? `A code was just sent to ${pending.sentTo}, and a new one can only be sent every ${resendSeconds} seconds. Type the code you got, or ask for a new one when the timer ends.`
        : pending.canText && pending.throttled
          ? `No new code was sent: too many were sent for this login${pending.throttled === "restaurant" ? " and this restaurant" : ""} in the last hour. Use the latest code you got, try again in a while, or ask the person who authorises your sign-ins for one.`
          : pending.canText
            ? `${several ? "Codes were" : "A code was"} sent to ${pending.sentTo} a moment ago. Type ${several ? "one of them" : "it"} below.`
            : "No mobile number is set for this login, so no text was sent. Type the 6-character code given to you by the person who authorises your sign-ins.";

  const keyMode = useKey;
  const ready = keyMode ? isCompleteMasterKey(masterKey) : isCompleteCode(code);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) onSubmit(keyMode ? masterKey : code);
      }}
      className="flex flex-col gap-3"
    >
      <div className="flex flex-col items-center gap-2 text-center">
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-orange-100 text-orange-600">
          {keyMode ? (
            <KeyRound size={24} aria-hidden="true" />
          ) : pending.smsSent ? (
            <MessageSquareText size={24} aria-hidden="true" />
          ) : (
            <ShieldCheck size={24} aria-hidden="true" />
          )}
        </span>
        <h1 className="text-xl font-bold text-slate-800">{keyMode ? "Enter the master key" : "Enter your sign-in code"}</h1>
        <p className="text-sm text-slate-500">
          Password accepted for <span className="font-semibold text-slate-700">{pending.username}</span>.{" "}
          {keyMode
            ? failed
              ? "The code could not be sent, so the owner's master key can be used instead. Every use is recorded in the audit log."
              : "Type the owner's master key instead of a code. Every use is recorded in the audit log."
            : intro}
        </p>
      </div>
      <label className="text-sm font-medium text-slate-700">
        <span className="sr-only">{keyMode ? "Master key" : "Sign-in code"}</span>
        {keyMode ? (
          <MasterKeyField ref={input} value={masterKey} onChange={setMasterKey} aria-label="Master key" />
        ) : (
          <CodeField ref={input} value={code} onChange={setCode} aria-label="Sign-in code" />
        )}
      </label>
      <ErrorText>{error ?? resendError}</ErrorText>
      {note && !error && <p className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{note}</p>}
      <Button type="submit" disabled={!ready} loading={loading}>
        {loading ? "Checking..." : "Verify and sign in"}
      </Button>
      {pending.canText && (
        <Button
          type="button"
          variant="outline"
          loading={asking}
          disabled={cooldown.left > 0}
          onClick={() => void resend()}
        >
          {cooldown.left > 90 ? `Send the code again in ${Math.ceil(cooldown.left / 60)} min` : cooldown.left > 0 ? `Send the code again in ${cooldown.left}s` : "Send me a new code"}
        </Button>
      )}
      <button
        type="button"
        onClick={() => setUseKey((on) => !on)}
        className={
          failed
            ? "text-center text-sm font-medium text-orange-600 hover:underline"
            : "text-center text-sm text-slate-500 hover:text-slate-700"
        }
      >
        {keyMode ? "Type a code instead" : failed ? "The text did not arrive? Use the master key" : "Use the owner's master key instead"}
      </button>
      <button type="button" onClick={onBack} className="text-center text-sm text-slate-500 hover:text-slate-700">
        &larr; Use a different account
      </button>
    </form>
  );
}
