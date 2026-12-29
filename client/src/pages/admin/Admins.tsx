import { KeyRound, Pencil, ShieldCheck, Trash2, UserPlus, Wand2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";

import {
  MODULE_KEYS,
  MODULES,
  useAdmin,
  LOGIN_AREA_LABELS,
  type AdminProfile,
  type LoginArea,
  type ModuleKey,
  type PermissionLevel,
} from "../../lib/adminAuth";
import { api, extractErrorMessage } from "../../shared/api/client";
import { confirmDialog } from "../../shared/ui/confirm";
import { usePageTour, type TourStep } from "../../shared/ui/PageTour";
import { buttonClass } from "../../shared/ui/styles";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHeader,
  ErrorText,
  Field,
  Input,
  Page,
  PageHeader,
  Select,
} from "../../shared/ui/ui";

import { ResetPasswordDialog } from "./ResetPasswordDialog";

type Permissions = Partial<Record<ModuleKey, PermissionLevel>>;

const PRESETS: { label: string; hint: string; permissions: Permissions; area: LoginArea }[] = [
  {
    label: "Captain (waiter)",
    area: "captain",
    hint: "Takes orders on the Captain app, serves ready items and answers guest requests.",
    permissions: { captain: "edit", orders: "edit", tables: "view", kot: "edit", messages: "edit" },
  },
  {
    label: "Cashier",
    area: "cashier",
    hint: "Bills and settles on the POS, runs cash shifts and prints.",
    permissions: {
      pos: "edit",
      orders: "edit",
      invoices: "view",
      tables: "view",
      kot: "view",
      dayClose: "edit",
      messages: "view",
    },
  },
  {
    label: "Inventory manager",
    area: "inventory",
    hint: "Signs in on the Inventory page (/inventory/login) and sees only Inventory: stock, vegetables, recipes, purchases and counts, and the godown (backup store).",
    permissions: { inventory: "edit", godown: "edit" },
  },
  {
    label: "Inventory staff (no godown)",
    area: "inventory",
    hint: "Same Inventory access, but the godown (its stock, history and moves) is hidden from this login.",
    permissions: { inventory: "edit" },
  },
];

// A line of help under a module's row, for the ones that need explaining.
const MODULE_HINTS: Partial<Record<ModuleKey, string>> = {
  godown:
    "Works with Inventory. None hides the godown tab, its stock, history and moves; View shows them; Edit also lets this login move and change godown stock.",
};

function PresetButtons({
  onPick,
  disabled,
}: {
  onPick: (permissions: Permissions, area: LoginArea) => void;
  disabled?: boolean;
}) {
  // No waiters take orders when guests pay when ordering.
  return (
    <div className="mb-3 flex flex-wrap gap-2">
      {PRESETS.map((preset) => (
        <Button
          key={preset.label}
          type="button"
          size="sm"
          variant="soft"
          icon={Wand2}
          disabled={disabled}
          title={preset.hint}
          onClick={() => onPick({ ...preset.permissions }, preset.area)}
        >
          {preset.label} preset
        </Button>
      ))}
    </div>
  );
}

const LEVEL_OPTIONS: { value: "" | PermissionLevel; label: string }[] = [
  { value: "", label: "None" },
  { value: "view", label: "View" },
  { value: "edit", label: "Edit" },
];

function PermissionGrid({
  value,
  onChange,
  disabled,
}: {
  value: Permissions;
  onChange: (next: Permissions) => void;
  disabled?: boolean;
}) {
  return (
    <div className="grid gap-x-6 gap-y-1 lg:grid-cols-2">
      {MODULE_KEYS.map((key) => {
        const current = value[key] ?? "";
        return (
          <div key={key} className="flex items-center justify-between gap-3 border-b border-slate-100 py-2">
            <div className="min-w-0">
              <span className="text-sm text-slate-700">{MODULES[key]}</span>
              {MODULE_HINTS[key] && <p className="mt-0.5 text-xs text-slate-500">{MODULE_HINTS[key]}</p>}
            </div>
            <div role="radiogroup" aria-label={MODULES[key]} className="flex shrink-0 rounded-lg bg-slate-100 p-0.5">
              {LEVEL_OPTIONS.map((o) => {
                const active = current === o.value;
                return (
                  <button
                    key={o.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={disabled}
                    onClick={() => {
                      const next = { ...value };
                      if (o.value === "") delete next[key];
                      else next[key] = o.value;
                      onChange(next);
                    }}
                    className={`min-h-[36px] min-w-14 rounded-md px-2.5 text-xs font-semibold transition-colors sm:min-h-[30px] ${
                      active
                        ? o.value === "edit"
                          ? "bg-orange-600 text-white shadow-card"
                          : o.value === "view"
                            ? "bg-white text-slate-900 shadow-card"
                            : "bg-white text-slate-500 shadow-card"
                        : "text-slate-500 hover:text-slate-800"
                    }`}
                  >
                    {o.label}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export default function Admins() {
  const { profile } = useAdmin();
  const [admins, setAdmins] = useState<AdminProfile[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Permissions>({});
  const [draftArea, setDraftArea] = useState<LoginArea>("admin");
  const [resetting, setResetting] = useState<{ id: string; username: string } | null>(null);

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [newPermissions, setNewPermissions] = useState<Permissions>({});
  const [newArea, setNewArea] = useState<LoginArea>("admin");
  const [creating, setCreating] = useState(false);

  function load() {
    api
      .get<AdminProfile[]>("/admins")
      .then((res) => setAdmins(res.data))
      .catch((err) => setError(extractErrorMessage(err)));
  }

  useEffect(load, []);

  async function createAdmin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setCreating(true);
    try {
      await api.post("/admins", { username, password, permissions: newPermissions, loginArea: newArea });
      setUsername("");
      setPassword("");
      setNewPermissions({});
      setNewArea("admin");
      setMessage("Admin created");
      load();
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setCreating(false);
    }
  }

  async function savePermissions(id: string) {
    setError(null);
    setMessage(null);
    try {
      await api.put(`/admins/${id}/permissions`, { permissions: draft, loginArea: draftArea });
      setEditingId(null);
      setMessage("Permissions updated");
      load();
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  }

  async function removeAdmin(id: string, name: string) {
    if (
      !(await confirmDialog({
        title: `Delete ${name}?`,
        message: "This login stops working at once and any assigned tables are freed. This can't be undone.",
        confirmLabel: "Delete login",
      }))
    )
      return;
    setError(null);
    try {
      await api.delete(`/admins/${id}`);
      setMessage("Admin deleted");
      load();
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  }

  const tourSteps: TourStep[] = useMemo(
    () => [
      {
        target: "admin-form",
        title: "Add a staff login",
        description:
          "Set a username and password, then pick page access - use a preset for common roles (Captain, Cashier) or set each page to None/View/Edit yourself.",
      },
      {
        target: "admin-list",
        title: "Staff logins",
        description:
          "Edit an account's page access or delete it. The owner account always has full access and can't be edited here.",
      },
    ],
    [],
  );
  usePageTour(tourSteps);

  return (
    <Page>
      <PageHeader
        title="Admin Users"
        description="Staff logins for the admin, POS and captain app. Each person only sees the pages you allow."
      />
      <ErrorText>{error}</ErrorText>
      {message && <Alert tone="success">{message}</Alert>}

      <Card data-tour="admin-form">
        <CardHeader icon={UserPlus} title="Add a staff login" />
        <form onSubmit={createAdmin} className="flex flex-col gap-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Username" htmlFor="new-admin-username">
              <Input
                id="new-admin-username"
                autoComplete="off"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
              />
            </Field>
            <Field label="Password" htmlFor="new-admin-password" hint="At least 6 characters.">
              <Input
                id="new-admin-password"
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                minLength={6}
                required
              />
            </Field>
          </div>
          <div>
            <p className="mb-2 text-sm font-medium text-slate-700">Page access</p>
            <PresetButtons
              onPick={(permissions, area) => {
                setNewPermissions(permissions);
                setNewArea(area);
              }}
            />
            <PermissionGrid value={newPermissions} onChange={setNewPermissions} />
          </div>
          <Field
            label="Sign-in page"
            htmlFor="new-admin-area"
            hint="A cashier, captain or inventory login can only sign in on its own page. Admin logins can use any page."
          >
            <Select id="new-admin-area" value={newArea} onChange={(e) => setNewArea(e.target.value as LoginArea)}>
              {(Object.keys(LOGIN_AREA_LABELS) as LoginArea[]).map((a) => (
                <option key={a} value={a}>
                  {LOGIN_AREA_LABELS[a]}
                </option>
              ))}
            </Select>
          </Field>
          <Button type="submit" icon={UserPlus} loading={creating} className="self-start">
            {creating ? "Creating..." : "Create login"}
          </Button>
        </form>
      </Card>

      <Card data-tour="admin-list">
        <CardHeader
          title="Staff logins"
          description={`${admins.length} account${admins.length === 1 ? "" : "s"}`}
          actions={
            <Link to="/admin/sign-in-codes" className={buttonClass("outline", "sm")}>
              <KeyRound size={14} aria-hidden="true" />
              Sign-in codes
            </Link>
          }
        />
        <div className="flex flex-col gap-3">
          {admins.map((admin) => {
            const granted = MODULE_KEYS.filter((k) => admin.permissions?.[k]);
            return (
              <div key={admin.id} className="rounded-xl border border-slate-200 p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-100 text-sm font-bold text-slate-600">
                      {admin.username.slice(0, 1).toUpperCase()}
                    </span>
                    <span className="truncate font-semibold text-slate-900">{admin.username}</span>
                    {admin.isOwner && (
                      <Badge tone="blue">
                        <ShieldCheck size={12} aria-hidden="true" />
                        Owner
                      </Badge>
                    )}
                    {admin.id === profile?.id && <Badge tone="gray">You</Badge>}
                    {admin.otpEnabled && <Badge tone="green">Sign-in codes on</Badge>}
                    {!admin.isOwner && admin.loginArea && admin.loginArea !== "admin" && (
                      <Badge tone="violet">
                        {admin.loginArea === "cashier"
                          ? "Cashier sign-in"
                          : admin.loginArea === "inventory"
                            ? "Inventory sign-in"
                            : "Captain sign-in"}
                      </Badge>
                    )}
                  </div>
                  <div className="flex gap-1">
                    {!admin.isOwner && (
                      <Button
                        type="button"
                        size="sm"
                        variant={editingId === admin.id ? "secondary" : "ghost"}
                        icon={editingId === admin.id ? undefined : Pencil}
                        onClick={() => {
                          setEditingId(editingId === admin.id ? null : admin.id);
                          setDraft(admin.permissions ?? {});
                          setDraftArea(admin.loginArea ?? "admin");
                        }}
                      >
                        {editingId === admin.id ? "Cancel" : "Edit access"}
                      </Button>
                    )}
                    {admin.id !== profile?.id && (!admin.isOwner || profile?.isOwner) && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        icon={KeyRound}
                        onClick={() => setResetting({ id: admin.id, username: admin.username })}
                      >
                        Reset password
                      </Button>
                    )}
                    {!admin.isOwner && admin.id !== profile?.id && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        icon={Trash2}
                        className="!text-red-600 hover:!bg-red-50"
                        onClick={() => removeAdmin(admin.id, admin.username)}
                      >
                        Delete
                      </Button>
                    )}
                  </div>
                </div>

                {admin.isOwner ? (
                  <p className="mt-2 text-sm text-slate-500">The owner account always has full access.</p>
                ) : editingId === admin.id ? (
                  <div className="mt-4 flex flex-col gap-3 border-t border-slate-100 pt-4">
                    <PresetButtons
                      onPick={(permissions, area) => {
                        setDraft(permissions);
                        setDraftArea(area);
                      }}
                    />
                    <PermissionGrid value={draft} onChange={setDraft} />
                    <Field label="Sign-in page" htmlFor={`area-${admin.id}`}>
                      <Select
                        id={`area-${admin.id}`}
                        value={draftArea}
                        onChange={(e) => setDraftArea(e.target.value as LoginArea)}
                      >
                        {(Object.keys(LOGIN_AREA_LABELS) as LoginArea[]).map((a) => (
                          <option key={a} value={a}>
                            {LOGIN_AREA_LABELS[a]}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Button type="button" className="self-start" onClick={() => savePermissions(admin.id)}>
                      Save access
                    </Button>
                  </div>
                ) : granted.length === 0 ? (
                  <p className="mt-2 text-sm text-slate-500">No pages assigned yet.</p>
                ) : (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {granted.map((k) => (
                      <Badge key={k} tone={admin.permissions![k] === "edit" ? "orange" : "gray"}>
                        {MODULES[k]} · {admin.permissions![k] === "edit" ? "edit" : "view"}
                      </Badge>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
          {admins.length === 0 && <p className="text-sm text-slate-500">No admins yet.</p>}
        </div>
      </Card>
      <ResetPasswordDialog
        admin={resetting}
        onClose={() => setResetting(null)}
        onDone={(text) => {
          setError(null);
          setMessage(text);
        }}
      />
    </Page>
  );
}
