import { KeyRound, MessageSquareText } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { extractErrorMessage } from "../../../shared/api/client";
import { Button, ErrorText, Input } from "../../../shared/ui/ui";
import { isCompleteCode, isCompleteMasterKey } from "../code";
import { CodeField } from "./CodeField";
import { MasterKeyField } from "./MasterKeyField";
import { useCooldown } from "./useCooldown";

const RESEND_SECONDS = 30;

/**
 * Signing in with a code instead of the password. With `onRequest`, the page first asks for the username and texts a
 * code to the mobile number registered for it (the answer never says whether the login exists); a person who already
 * has a code (one the authoriser handed over) can skip that step. The owner's master key can be typed instead of the
 * code, with the username it is for.
 */
export function CodeSignIn({
  loading,
  error,
  onSubmit,
  onBack,
  onRequest,
  children,
}: {
  loading: boolean;
  error: string | null;
  /** `username` comes only with the owner's master key, which names no login. */
  onSubmit: (code: string, username?: string) => void;
  onBack: () => void;
  /** Texts a code for this username; resolves to the message to show. */
  onRequest?: (username: string) => Promise<{ message: string; resendSeconds?: number }>;
  /** Extra fields of the page, such as the kitchen's "keep this screen signed in". */
  children?: React.ReactNode;
}) {
  const [stage, setStage] = useState<"who" | "code">(onRequest ? "who" : "code");
  const [username, setUsername] = useState("");
  const [code, setCode] = useState("");
  // The owner's master key typed instead of a code.
  const [useKey, setUseKey] = useState(false);
  const [masterKey, setMasterKey] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [askError, setAskError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const cooldown = useCooldown();
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), [stage, useKey]);

  async function ask() {
    if (!onRequest || !username.trim()) return;
    setAsking(true);
    setAskError(null);
    try {
      const res = await onRequest(username.trim());
      setNote(res.message);
      cooldown.start(res.resendSeconds ?? RESEND_SECONDS);
      setStage("code");
    } catch (err) {
      setAskError(extractErrorMessage(err));
    } finally {
      setAsking(false);
    }
  }

  const ready = useKey ? isCompleteMasterKey(masterKey) && username.trim().length > 0 : isCompleteCode(code);

  if (stage === "who") {
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void ask();
        }}
        className="flex flex-col gap-3"
      >
        <p className="flex items-start gap-2 text-sm text-slate-600">
          <MessageSquareText size={16} className="mt-0.5 shrink-0 text-orange-600" aria-hidden="true" />
          <span>Enter your username and we will text a code to the mobile numbers registered for it.</span>
        </p>
        <label className="text-sm font-medium text-slate-700">
          Username
          <Input
            ref={input}
            className="mt-1"
            value={username}
            autoComplete="username"
            autoCapitalize="none"
            onChange={(e) => setUsername(e.target.value)}
            required
          />
        </label>
        <ErrorText>{askError}</ErrorText>
        <Button type="submit" loading={asking} disabled={!username.trim()}>
          Send me a code
        </Button>
        <button type="button" onClick={() => setStage("code")} className="text-center text-sm text-slate-500 hover:text-slate-700">
          I already have a code
        </button>
        <button
          type="button"
          onClick={() => {
            setUseKey(true);
            setStage("code");
          }}
          className="text-center text-sm text-slate-500 hover:text-slate-700"
        >
          Use the owner's master key instead
        </button>
        <button type="button" onClick={onBack} className="text-center text-sm text-orange-600 hover:underline">
          Use username and password instead
        </button>
      </form>
    );
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) onSubmit(useKey ? masterKey : code, useKey ? username.trim() : undefined);
      }}
      className="flex flex-col gap-3"
    >
      <p className="flex items-start gap-2 text-sm text-slate-600">
        <KeyRound size={16} className="mt-0.5 shrink-0 text-orange-600" aria-hidden="true" />
        <span>
          {useKey
            ? "Type your username and the owner's master key. Every use is recorded in the audit log."
            : `${note ?? "Type the 6-character code you were given."} It works once and expires, so ask for a new one when you need it.`}
        </span>
      </p>
      {useKey && (
        <label className="text-sm font-medium text-slate-700">
          Username
          <Input
            className="mt-1"
            value={username}
            autoComplete="username"
            autoCapitalize="none"
            onChange={(e) => setUsername(e.target.value)}
            required
          />
        </label>
      )}
      <label className="text-sm font-medium text-slate-700">
        <span className="sr-only">{useKey ? "Master key" : "Sign-in code"}</span>
        {useKey ? (
          <MasterKeyField ref={input} value={masterKey} onChange={setMasterKey} aria-label="Master key" />
        ) : (
          <CodeField ref={input} value={code} onChange={setCode} aria-label="Sign-in code" />
        )}
      </label>
      {children}
      <ErrorText>{error ?? askError}</ErrorText>
      <Button type="submit" disabled={!ready} loading={loading}>
        {loading ? "Signing in..." : useKey ? "Sign in with master key" : "Sign in with code"}
      </Button>
      {onRequest && !useKey && username.trim() && (
        <Button type="button" variant="outline" loading={asking} disabled={cooldown.left > 0} onClick={() => void ask()}>
          {cooldown.left > 0 ? `Send a new code in ${cooldown.left}s` : "Send me a new code"}
        </Button>
      )}
      {onRequest && !useKey && (
        <button type="button" onClick={() => setStage("who")} className="text-center text-sm text-slate-500 hover:text-slate-700">
          Text a code to a different username
        </button>
      )}
      <button type="button" onClick={() => setUseKey((on) => !on)} className="text-center text-sm text-slate-500 hover:text-slate-700">
        {useKey ? "Type a code instead" : "Use the owner's master key instead"}
      </button>
      <button type="button" onClick={onBack} className="text-center text-sm text-orange-600 hover:underline">
        Use username and password instead
      </button>
    </form>
  );
}
