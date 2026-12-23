import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";

import { api, extractErrorMessage, setActiveAuth, storeToken } from "../../shared/api/client";
import { Button, ErrorText, Input } from "../../shared/ui/ui";
import { CodeSignIn } from "../../features/otp/components/CodeSignIn";
import { SecondStep } from "../../features/otp/components/SecondStep";
import {
  isOtpChallenge,
  requestLoginCode,
  resendNote,
  signInWithCode,
  verifySecondStep,
  type OtpChallenge,
} from "../../features/otp/signIn";

export default function ChefLogin() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [keepSignedIn, setKeepSignedIn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  // How this login signs in: with the password, or with a one-time code that someone authorised for it.
  const [mode, setMode] = useState<"password" | "code">("password");
  // Set after an admin login's password was right and it must also give its code.
  const [pending, setPending] = useState<OtpChallenge | null>(null);
  const [brand, setBrand] = useState<{ name: string; logoUrl: string }>({ name: "", logoUrl: "" });
  const navigate = useNavigate();

  useEffect(() => {
    api
      .get<{ name?: string; logoUrl?: string }>("/restaurant/public")
      .then((res) => setBrand({ name: res.data.name || "", logoUrl: res.data.logoUrl || "" }))
      .catch(() => {});
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api.post("/auth/chef/login", { username, password, keepSignedIn });
      storeToken("chef", res.data.token);
      setActiveAuth({ role: "chef", token: res.data.token });
      navigate("/chef/dashboard");
    } catch (err) {
      // Admin logins can use the kitchen screen too, through the admin portal's Kitchen Queue.
      try {
        const res = await api.post("/auth/admin/login", { username, password, area: "chef" });
        if (isOtpChallenge(res.data)) {
          setPending(res.data);
          return;
        }
        storeToken("admin", res.data.token);
        setActiveAuth({ role: "admin", token: res.data.token });
        navigate("/admin/kot");
        return;
      } catch (adminErr) {
        // A 403 means the admin login is real but belongs to another page: tell the person why.
        const forbidden = (adminErr as { response?: { status?: number } }).response?.status === 403;
        setError(extractErrorMessage(forbidden ? adminErr : err));
      }
    } finally {
      setLoading(false);
    }
  }

  async function submitSecondStep(code: string) {
    if (!pending) return;
    setError(null);
    setLoading(true);
    try {
      const session = await verifySecondStep(pending.challenge, code);
      storeToken("admin", session.token);
      setActiveAuth({ role: "admin", token: session.token });
      navigate("/admin/kot");
    } catch (err) {
      const message = extractErrorMessage(err);
      setError(message);
      // The pending step ends after too many wrong codes or five minutes: go back to the password then.
      if ((err as { response?: { status?: number } }).response?.status === 401 && /password again|too long|Too many/i.test(message)) {
        setPending(null);
      }
    } finally {
      setLoading(false);
    }
  }

  async function submitCode(code: string, username?: string) {
    setError(null);
    setLoading(true);
    try {
      const res = await signInWithCode(code, "chef", keepSignedIn, username);
      if ("chef" in res) {
        storeToken("chef", res.token);
        setActiveAuth({ role: "chef", token: res.token });
        navigate("/chef/dashboard");
      } else {
        storeToken("admin", res.token);
        setActiveAuth({ role: "admin", token: res.token });
        navigate("/admin/kot");
      }
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  const keepSignedInBox = (
    <label htmlFor="keep-signed-in" className="flex items-start gap-2 text-sm text-slate-700">
      <input
        id="keep-signed-in"
        type="checkbox"
        className="mt-0.5 h-4 w-4 accent-orange-600"
        checked={keepSignedIn}
        onChange={(e) => setKeepSignedIn(e.target.checked)}
      />
      <span>
        Keep this screen signed in
        <span className="block text-xs text-slate-500">
          For a kitchen display. Stays signed in for up to 30 days until you log out.
        </span>
      </span>
    </label>
  );

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-5 bg-gradient-to-b from-orange-50 via-white to-slate-50 px-4 py-10">
      <div className="flex flex-col items-center gap-2">
        {brand.logoUrl ? (
          <img
            src={brand.logoUrl}
            alt=""
            className="h-16 w-16 rounded-full object-cover shadow-sm ring-1 ring-black/5"
          />
        ) : (
          <div className="flex h-16 w-16 items-center justify-center rounded-full bg-orange-100 text-3xl">☕</div>
        )}
        {brand.name && <p className="text-lg font-bold text-slate-800">{brand.name}</p>}
        <span className="rounded-full bg-orange-100 px-3 py-0.5 text-xs font-semibold uppercase tracking-wide text-orange-700">
          Kitchen portal
        </span>
      </div>

      <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-lg">
        {pending ? (
          <SecondStep
            pending={pending}
            onResend={() => resendNote(pending.challenge)}
            loading={loading}
            error={error}
            onSubmit={(code) => void submitSecondStep(code)}
            onBack={() => {
              setPending(null);
              setPassword("");
              setError(null);
            }}
          />
        ) : mode === "code" ? (
          <>
            <h1 className="text-center text-xl font-bold text-slate-800">Kitchen sign in</h1>
            <p className="mt-1 mb-4 text-center text-sm text-slate-500">Sign in with a one-time code.</p>
            <CodeSignIn
              loading={loading}
              error={error}
              onRequest={(name) => requestLoginCode(name, "chef")}
              onSubmit={(code, who) => void submitCode(code, who)}
              onBack={() => {
                setMode("password");
                setError(null);
              }}
            >
              {keepSignedInBox}
            </CodeSignIn>
          </>
        ) : (
          <>
            <h1 className="text-center text-xl font-bold text-slate-800">Kitchen sign in</h1>
            <p className="mb-5 mt-1 text-center text-sm text-slate-500">Sign in to view and update kitchen tickets.</p>
            <form onSubmit={submit} className="flex flex-col gap-3">
              <label className="text-sm font-medium text-slate-700">
                Username
                <Input className="mt-1" value={username} onChange={(e) => setUsername(e.target.value)} required />
              </label>
              <label className="text-sm font-medium text-slate-700">
                Password
                <Input
                  className="mt-1"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
              </label>
              {keepSignedInBox}
              <ErrorText>{error}</ErrorText>
              <Button type="submit" disabled={loading} className="mt-1">
                {loading ? "Signing in..." : "Sign in"}
              </Button>
            </form>
            <button
              type="button"
              onClick={() => {
                setMode("code");
                setError(null);
              }}
              className="mt-4 block w-full text-center text-sm text-orange-600 hover:underline"
            >
              Sign in with a code instead
            </button>
          </>
        )}
      </div>

      <a href="/" className="text-xs text-slate-400 hover:text-slate-600">
        &larr; Back to site
      </a>
    </div>
  );
}
