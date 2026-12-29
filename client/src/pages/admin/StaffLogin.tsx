import { Boxes, MonitorSmartphone, Smartphone, type LucideIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";

import { can, MODULES, type ModuleKey } from "../../lib/adminAuth";
import {
  api,
  clearExpiredFlag,
  extractErrorMessage,
  setActiveAuth,
  storeToken,
  wasSessionExpired,
} from "../../shared/api/client";
import { Button, ErrorText, Input } from "../../shared/ui/ui";
import { CodeSignIn } from "../../features/otp/components/CodeSignIn";
import { SecondStep } from "../../features/otp/components/SecondStep";
import {
  isOtpChallenge,
  requestLoginCode,
  resendNote,
  signInWithCode,
  verifySecondStep,
  type AdminSession,
  type OtpChallenge,
} from "../../features/otp/signIn";

interface StaffLoginConfig {
  badge: string;
  title: string;
  lead: string;
  home: string;
  /** What the page is called in "This login can't open the …". */
  app: string;
  module: ModuleKey;
  icon: LucideIcon;
}

const CONFIGS = {
  cashier: {
    badge: "Cashier · POS",
    title: "Cashier sign-in",
    lead: "Sign in to bill and settle orders at the counter.",
    home: "/pos",
    app: "POS",
    module: "pos",
    icon: MonitorSmartphone,
  },
  captain: {
    badge: "Captain app",
    title: "Captain sign-in",
    lead: "Sign in to take table orders and serve ready dishes.",
    home: "/captain",
    app: "Captain app",
    module: "captain",
    icon: Smartphone,
  },
  inventory: {
    badge: "Inventory",
    title: "Inventory sign-in",
    lead: "Sign in to manage stock, vegetables, recipes and purchases.",
    home: "/inventory",
    app: "Inventory",
    module: "inventory",
    icon: Boxes,
  },
} satisfies Record<string, StaffLoginConfig>;

export type StaffLoginKind = keyof typeof CONFIGS;

/**
 * A sign-in page for one staff role. It uses the same accounts as the admin portal, but only lets in a
 * login that has the page this role works in (POS Billing, Captain App or Inventory), and opens that page directly.
 */
export default function StaffLogin({ kind }: { kind: StaffLoginKind }) {
  const config = CONFIGS[kind];
  const Icon = config.icon;
  const [searchParams] = useSearchParams();
  const [sessionExpired] = useState(() => searchParams.get("expired") === "1" || wasSessionExpired("admin"));
  useEffect(() => clearExpiredFlag("admin"), []);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  // How this login signs in: with the password, or with a one-time code that someone authorised for it.
  const [mode, setMode] = useState<"password" | "code">("password");
  // Set after the password was right for an admin-portal login that must also give its code.
  const [pending, setPending] = useState<OtpChallenge | null>(null);
  const [brand, setBrand] = useState<{ name: string; logoUrl: string }>({ name: "", logoUrl: "" });
  const navigate = useNavigate();

  useEffect(() => {
    api
      .get<{ name?: string; logoUrl?: string }>("/restaurant/public")
      .then((res) => setBrand({ name: res.data.name || "", logoUrl: res.data.logoUrl || "" }))
      .catch(() => {
        /* the page works without the restaurant's name and logo */
      });
  }, []);

  /** Keeps the sign-in only when the login has the page this role works in; true when it was kept. */
  function finish(session: Pick<AdminSession, "token" | "admin">): boolean {
    // Check the page access before keeping the sign-in, so a wrong role is never left signed in.
    if (!can(session.admin, config.module)) {
      setError(
        `This login can't open the ${config.app}. Ask the owner to give it ${MODULES[config.module]} access under Admin Users.`,
      );
      return false;
    }
    storeToken("admin", session.token);
    setActiveAuth({ role: "admin", token: session.token });
    const next = searchParams.get("next");
    const sameArea = next && next.startsWith(config.home) && !next.startsWith("//");
    navigate(sameArea ? next : config.home, { replace: true });
    return true;
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api.post<AdminSession | OtpChallenge>("/auth/admin/login", {
        username,
        password,
        area: kind,
      });
      if (isOtpChallenge(res.data)) {
        setPending(res.data);
        return;
      }
      finish(res.data);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  async function submitSecondStep(code: string) {
    if (!pending) return;
    setError(null);
    setLoading(true);
    try {
      finish(await verifySecondStep(pending.challenge, code));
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
      const res = await signInWithCode(code, kind, false, username);
      if ("admin" in res) finish(res);
      else setError("This code is not for this sign-in page.");
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-5 bg-gradient-to-b from-orange-50 via-white to-slate-50 px-4 py-10">
      <div className="flex flex-col items-center gap-2">
        {brand.logoUrl ? (
          <img
            src={brand.logoUrl}
            alt=""
            className="h-16 w-16 rounded-full object-cover shadow-sm ring-1 ring-black/5"
          />
        ) : (
          <div className="flex h-16 w-16 items-center justify-center rounded-full bg-orange-100 text-orange-600">
            <Icon size={30} aria-hidden="true" />
          </div>
        )}
        {brand.name && <p className="text-lg font-bold text-slate-800">{brand.name}</p>}
        <span className="rounded-full bg-orange-100 px-3 py-0.5 text-xs font-semibold tracking-wide text-orange-700 uppercase">
          {config.badge}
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
            <h1 className="text-center text-xl font-bold text-slate-800">{config.title}</h1>
            <p className="mt-1 mb-4 text-center text-sm text-slate-500">Sign in with a one-time code.</p>
            <CodeSignIn
              loading={loading}
              error={error}
              onRequest={(name) => requestLoginCode(name, kind)}
              onSubmit={(code, who) => void submitCode(code, who)}
              onBack={() => {
                setMode("password");
                setError(null);
              }}
            />
          </>
        ) : (
          <>
            <h1 className="text-center text-xl font-bold text-slate-800">{config.title}</h1>
            <p className="mt-1 mb-5 text-center text-sm text-slate-500">{config.lead}</p>
            <form onSubmit={submit} className="flex flex-col gap-3">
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
              <label className="text-sm font-medium text-slate-700">
                Password
                <Input
                  className="mt-1"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
              </label>
              {sessionExpired && !error && (
                <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">
                  Your session expired. Please sign in again.
                </p>
              )}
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
            <p className="mt-2 text-center text-xs text-slate-500">Forgot your password? Ask the owner to reset it.</p>
          </>
        )}
      </div>

      <a href="/" className="text-xs text-slate-400 hover:text-slate-600">
        &larr; Back to site
      </a>
    </div>
  );
}
