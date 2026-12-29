import { ExternalLink, Film, KeyRound, RefreshCw } from "lucide-react";
import { useState } from "react";

import { extractErrorMessage } from "../../../shared/api/client";
import { Alert, Badge, Button, Field, Input, Select, Skeleton, Switch, Textarea } from "../../../shared/ui/ui";
import type { InstagramConnection, InstagramFeed, InstagramProfileDetails, InstagramReel, InstagramState } from "../api";
import { confirmDialog } from "../../../shared/ui/confirm";
import {
  useConnectInstagramToken,
  useFetchInstagram,
  useInstagram,
  useRemoveInstagramToken,
  useSaveInstagram,
  useSaveInstagramProfile,
  useSaveSerpApiKey,
  useSetReelHidden,
} from "../queries";

type CountKey = "posts" | "followers" | "following";

/**
 * The page's details on the website's profile card (picture, name, posts / followers / following, bio). Fetched with
 * the reels; what is typed here replaces the fetched value (empty = the fetched one), and the counts or the bio can be
 * hidden. Saved by its own button.
 */
function ProfileSection({ canEdit, feed }: { canEdit: boolean; feed: InstagramFeed }) {
  const save = useSaveInstagramProfile();
  const fetched = feed.profile;
  const [draft, setDraft] = useState<(InstagramProfileDetails & { showCounts: boolean; showBio: boolean }) | null>(null);
  const [message, setMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const form = draft ?? { ...feed.profileOverride, showCounts: feed.showCounts, showBio: feed.showBio };
  const set = (changes: Partial<typeof form>) => setDraft({ ...form, ...changes });
  const countField = (key: CountKey, label: string) => (
    <Field label={label} htmlFor={`ig-${key}`}>
      <Input
        id={`ig-${key}`}
        type="number"
        min={0}
        inputMode="numeric"
        value={form[key] ?? ""}
        disabled={!canEdit}
        placeholder={fetched[key] != null ? String(fetched[key]) : "Not fetched"}
        onChange={(e) => set({ [key]: e.target.value === "" ? null : Math.max(0, Math.round(Number(e.target.value))) })}
      />
    </Field>
  );

  async function onSave() {
    setMessage(null);
    try {
      await save.mutateAsync(form);
      setDraft(null);
      setMessage({ tone: "success", text: "Saved." });
    } catch (err) {
      setMessage({ tone: "error", text: extractErrorMessage(err) });
    }
  }

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-white p-3">
      <div className="flex items-start gap-3">
        {fetched.pictureUrl ? (
          <img src={fetched.pictureUrl} alt="" className="h-12 w-12 shrink-0 rounded-full object-cover" />
        ) : null}
        <div>
          <p className="text-sm font-semibold text-slate-900">Page details on the website</p>
          <p className="mt-0.5 text-xs text-slate-500">
            The reels section shows your Instagram page like its own top: picture, name, posts, followers, following, bio
            and a Follow button. They are fetched with the reels{fetched.fetchedAt ? ` (last ${ago(fetched.fetchedAt)})` : ""}.
            Type here to show your own wording or numbers instead; leave a box empty to use the fetched value (shown in
            grey).
          </p>
        </div>
      </div>
      <Field label="Page name" htmlFor="ig-name">
        <Input
          id="ig-name"
          value={form.name}
          maxLength={80}
          disabled={!canEdit}
          placeholder={fetched.name || "Your page name"}
          onChange={(e) => set({ name: e.target.value })}
        />
      </Field>
      <Field label="Bio" htmlFor="ig-bio" hint="Up to 400 characters. New lines are kept.">
        <Textarea
          id="ig-bio"
          rows={3}
          value={form.biography}
          maxLength={400}
          disabled={!canEdit}
          placeholder={fetched.biography || "The few lines under your name on Instagram"}
          onChange={(e) => set({ biography: e.target.value })}
        />
      </Field>
      <div className="grid gap-3 sm:grid-cols-3">
        {countField("posts", "Posts")}
        {countField("followers", "Followers")}
        {countField("following", "Following")}
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-2">
        <Switch
          id="ig-show-counts"
          checked={form.showCounts}
          disabled={!canEdit}
          onChange={(showCounts) => set({ showCounts })}
          label="Show posts, followers and following"
        />
        <Switch id="ig-show-bio" checked={form.showBio} disabled={!canEdit} onChange={(showBio) => set({ showBio })} label="Show the bio" />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="secondary" disabled={!canEdit || !draft} loading={save.isPending} onClick={onSave}>
          Save details
        </Button>
        {message && <span className={`text-sm ${message.tone === "error" ? "text-red-700" : "text-emerald-700"}`}>{message.text}</span>}
      </div>
    </div>
  );
}

const COUNTS = [1, 2, 3, 4, 5, 6, 8, 9, 10, 12];

/** "just now", "5 min ago", "3 h ago", "2 days ago" for the status line. */
function ago(iso: string | null): string {
  if (!iso) return "never";
  const minutes = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 60 * 24) return `${Math.round(minutes / 60)} h ago`;
  return `${Math.round(minutes / (60 * 24))} days ago`;
}

function ReelTile({
  reel,
  canEdit,
  busy,
  onHidden,
  square,
}: {
  reel: InstagramReel;
  canEdit: boolean;
  busy: boolean;
  onHidden: (hidden: boolean) => void;
  /** A photo post: a square picture instead of a tall reel. */
  square?: boolean;
}) {
  const box = square ? "h-[72px] w-[72px]" : "h-24 w-[54px]";
  return (
    <li
      className={`flex gap-3 rounded-lg border border-slate-200 p-2.5 ${reel.hidden ? "bg-slate-50 opacity-70" : "bg-white"}`}
    >
      {reel.imageUrl ? (
        <img src={reel.imageUrl} alt="" loading="lazy" className={`${box} shrink-0 rounded-md object-cover`} />
      ) : (
        <span className={`flex ${box} shrink-0 items-center justify-center rounded-md bg-slate-100 text-slate-400`}>
          <Film size={18} aria-hidden="true" />
        </span>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <p className="line-clamp-2 text-sm leading-snug text-slate-800">{reel.caption || "No caption"}</p>
        <p className="text-xs text-slate-500">
          {reel.postedAt ? new Date(reel.postedAt).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "Date unknown"}
        </p>
        <div className="mt-auto flex flex-wrap items-center justify-between gap-2">
          <Switch
            id={`ig-reel-${reel._id}`}
            checked={!reel.hidden}
            disabled={!canEdit || busy}
            onChange={(shown) => onHidden(!shown)}
            label={reel.hidden ? "Hidden" : "Shown"}
          />
          <a
            href={reel.permalink}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-xs font-medium text-orange-700 hover:underline"
          >
            Open <ExternalLink size={12} aria-hidden="true" />
          </a>
        </div>
      </div>
    </li>
  );
}

/**
 * The reliable way: Instagram's own API with an access token (Business or Creator account). Instagram refuses most
 * servers that read the public page, but it always answers its own API.
 */
function TokenSection({ canEdit, connection }: { canEdit: boolean; connection: InstagramConnection }) {
  const connect = useConnectInstagramToken();
  const remove = useRemoveInstagramToken();
  const [token, setToken] = useState("");
  const [message, setMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  async function onConnect() {
    setMessage(null);
    try {
      const state = await connect.mutateAsync(token.trim());
      setToken("");
      setMessage({ tone: "success", text: `Connected to @${state.connection.username}. Press Fetch now.` });
    } catch (err) {
      setMessage({ tone: "error", text: extractErrorMessage(err) });
    }
  }

  async function onRemove() {
    const ok = await confirmDialog({
      title: "Remove the access token?",
      message: "The reels already saved stay on the page. Fetching goes back to reading the public page, which Instagram often refuses.",
      confirmLabel: "Remove token",
    });
    if (!ok) return;
    setMessage(null);
    try {
      await remove.mutateAsync();
    } catch (err) {
      setMessage({ tone: "error", text: extractErrorMessage(err) });
    }
  }

  return (
    <div className="flex flex-col gap-2.5 rounded-lg border border-slate-200 bg-white p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
          <KeyRound size={15} aria-hidden="true" /> Reliable way: connect with an access token
        </h4>
        {connection.connected && (
          <Badge tone="green" dot>
            Connected as @{connection.username}
            {connection.accountType ? ` (${connection.accountType.toLowerCase()})` : ""}
          </Badge>
        )}
      </div>
      <p className="text-xs text-slate-500">
        {connection.connected
          ? "Reels are read through Instagram's own API with your token, so Instagram does not refuse them. The token lasts about 60 days and is renewed by itself while the reels are being fetched."
          : "Reading the public page is often refused by Instagram. With an access token from your own Instagram account the reels come from Instagram's own API, which always answers."}
      </p>

      {canEdit && (
        <div className="grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end">
          <Field label={connection.connected ? "Replace the access token" : "Instagram access token"} htmlFor="ig-token">
            <Input
              id="ig-token"
              type="password"
              autoComplete="off"
              value={token}
              placeholder="Paste the token here"
              onChange={(e) => setToken(e.target.value)}
            />
          </Field>
          <div className="flex gap-2">
            <Button type="button" variant="secondary" disabled={token.trim().length < 20} loading={connect.isPending} onClick={onConnect}>
              {connection.connected ? "Replace" : "Connect"}
            </Button>
            {connection.connected && (
              <Button type="button" variant="ghost" loading={remove.isPending} onClick={onRemove}>
                Remove
              </Button>
            )}
          </div>
        </div>
      )}
      {message && <Alert tone={message.tone === "success" ? "success" : "error"}>{message.text}</Alert>}

      <details className="text-xs text-slate-600">
        <summary className="cursor-pointer font-medium text-slate-700">How to get the token</summary>
        <ol className="mt-1.5 list-decimal space-y-1 pl-5">
          <li>The Instagram account must be a Business or Creator account (switch it in the Instagram app under Settings → Account type).</li>
          <li>
            Open{" "}
            <a href="https://developers.facebook.com/apps/" target="_blank" rel="noopener noreferrer" className="font-medium text-orange-700 hover:underline">
              developers.facebook.com/apps
            </a>
            , create an app (type Business) and add the Instagram product, then open <em>API setup with Instagram login</em>.
          </li>
          <li>Add your Instagram account there and press <em>Generate token</em>.</li>
          <li>Paste the token above and press Connect. Meta changes these screens now and then; the token is the long text it gives you.</li>
        </ol>
      </details>
    </div>
  );
}

/**
 * Another way when Instagram refuses the server: SerpApi, a paid service (with a small free plan) that reads the public
 * page for you. The key is the one Google reviews use, so it is saved once for both.
 */
function SerpApiSection({
  canEdit,
  serpApi,
  connected,
  checked,
  onChecked,
}: {
  canEdit: boolean;
  serpApi: InstagramState["serpApi"];
  /** An access token is connected, which is used before SerpApi. */
  connected: boolean;
  checked: boolean;
  onChecked: (on: boolean) => void;
}) {
  const saveKey = useSaveSerpApiKey();
  const [key, setKey] = useState("");
  const [message, setMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  async function onSaveKey() {
    setMessage(null);
    try {
      await saveKey.mutateAsync(key.trim());
      setKey("");
      setMessage({ tone: "success", text: "SerpApi key saved." });
    } catch (err) {
      setMessage({ tone: "error", text: extractErrorMessage(err) });
    }
  }

  return (
    <div className="flex flex-col gap-2.5 rounded-lg border border-slate-200 bg-white p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-semibold text-slate-900">Another way: read it through SerpApi</h4>
        {serpApi.hasKey && (
          <Badge tone="green" dot>
            SerpApi key saved
          </Badge>
        )}
      </div>
      <p className="text-xs text-slate-500">
        SerpApi is a service that reads your public Instagram page for you, so Instagram does not refuse it. Its free plan
        has a few hundred searches a month (Google reviews use the same key and plan); each fetch uses one or two, and with
        this on the page is fetched at most every 12 hours. Get a key at serpapi.com → Manage API key.
      </p>

      {canEdit && (
        <div className="grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end">
          <Field label={serpApi.hasKey ? "Replace the SerpApi key" : "SerpApi key"} htmlFor="ig-serpapi-key" hint="The same key is used for Google reviews.">
            <Input
              id="ig-serpapi-key"
              type="password"
              autoComplete="off"
              value={key}
              placeholder="Paste the key here"
              onChange={(e) => setKey(e.target.value)}
            />
          </Field>
          <Button type="button" variant="secondary" disabled={key.trim().length < 16} loading={saveKey.isPending} onClick={onSaveKey}>
            Save key
          </Button>
        </div>
      )}
      {message && <Alert tone={message.tone === "success" ? "success" : "error"}>{message.text}</Alert>}

      <Switch
        id="ig-use-serpapi"
        checked={checked}
        disabled={!canEdit || !serpApi.hasKey}
        onChange={onChecked}
        label="Read the reels through SerpApi"
        description={
          !serpApi.hasKey
            ? "Save the SerpApi key first."
            : connected
              ? "Not used while an access token is connected, which is tried first. Save to keep the choice."
              : "Used instead of reading the Instagram page. Press Save below to keep the choice."
        }
      />
    </div>
  );
}

/**
 * Admin → Landing page → Reels: picks up the reels of the restaurant's own Instagram page from just its link. It saves at
 * once through its own buttons (not with the page's Save button). The reels it finds show on the landing page after the
 * ones added by hand.
 */
export function InstagramReelsPanel({ canEdit }: { canEdit: boolean }) {
  const { data, isLoading, error: loadError } = useInstagram();
  const save = useSaveInstagram();
  const fetchNow = useFetchInstagram();
  const setHidden = useSetReelHidden();
  // What is typed here before it is saved; anything left alone follows what is saved.
  const [draft, setDraft] = useState<{
    enabled?: boolean;
    pageUrl?: string;
    maxItems?: number;
    postsMaxItems?: number;
    useSerpApi?: boolean;
  }>({});
  const [message, setMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  if (isLoading) return <Skeleton className="h-40 w-full" />;
  if (loadError || !data) {
    return <Alert tone="error">Could not load the Instagram settings. {loadError ? extractErrorMessage(loadError) : ""}</Alert>;
  }

  const { feed, reels, connection, serpApi } = data;
  const posts = data.posts ?? [];
  const form = {
    enabled: draft.enabled ?? feed.enabled,
    pageUrl: draft.pageUrl ?? feed.pageUrl,
    maxItems: draft.maxItems ?? feed.maxItems,
    postsMaxItems: draft.postsMaxItems ?? feed.postsMaxItems ?? 5,
    useSerpApi: draft.useSerpApi ?? feed.useSerpApi,
  };
  const dirty = Object.keys(draft).length > 0;
  const shownCount = reels.filter((r) => !r.hidden).length;
  const shownPosts = posts.filter((p) => !p.hidden).length;

  async function onSave() {
    setMessage(null);
    try {
      await save.mutateAsync(form);
      setDraft({});
      setMessage({ tone: "success", text: "Saved." });
    } catch (err) {
      setMessage({ tone: "error", text: extractErrorMessage(err) });
    }
  }

  async function onFetch() {
    setMessage(null);
    try {
      const result = await fetchNow.mutateAsync();
      if (result.feed.lastStatus === "ok") {
        setMessage({
          tone: "success",
          text:
            result.added + result.addedPosts > 0
              ? `Fetched. ${result.added} new reel${result.added === 1 ? "" : "s"} and ${result.addedPosts} new post${result.addedPosts === 1 ? "" : "s"} added.`
              : "Fetched. No new reels or posts.",
        });
      }
    } catch (err) {
      setMessage({ tone: "error", text: extractErrorMessage(err) });
    }
  }

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-slate-50/60 p-3.5">
      <div>
        <h3 className="text-sm font-semibold text-slate-900">Fetch reels and posts from Instagram</h3>
        <p className="mt-0.5 text-xs text-slate-500">
          The newest reels, and the newest photo posts for <strong>Latest posts</strong>, are picked up by themselves. Without an access token or SerpApi this reads your public page, which
          Instagram often refuses to servers; connect an access token (free) or use SerpApi below for a fetch that works. The
          reels already saved stay on the page when a fetch fails.
        </p>
      </div>

      <Switch
        id="ig-enabled"
        checked={form.enabled}
        disabled={!canEdit}
        onChange={(enabled) => setDraft((d) => ({ ...d, enabled }))}
        label="Fetch the reels and posts automatically"
        description="Fetches again by itself when the landing page is opened, at most every 6 hours."
      />

      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          className="sm:col-span-2"
          label="Instagram page link"
          htmlFor="ig-page-url"
          hint={connection.connected ? "Follows the connected access token." : "For example https://www.instagram.com/yourpage/"}
        >
          <Input
            id="ig-page-url"
            value={connection.connected ? feed.pageUrl : form.pageUrl}
            disabled={!canEdit || connection.connected}
            placeholder="https://www.instagram.com/yourpage/"
            onChange={(e) => setDraft((d) => ({ ...d, pageUrl: e.target.value }))}
          />
        </Field>
        <Field label="Reels to show" htmlFor="ig-max-items">
          <Select
            id="ig-max-items"
            value={form.maxItems}
            disabled={!canEdit}
            onChange={(e) => setDraft((d) => ({ ...d, maxItems: Number(e.target.value) }))}
          >
            {COUNTS.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Posts to show" htmlFor="ig-posts-max-items">
          <Select
            id="ig-posts-max-items"
            value={form.postsMaxItems}
            disabled={!canEdit}
            onChange={(e) => setDraft((d) => ({ ...d, postsMaxItems: Number(e.target.value) }))}
          >
            {COUNTS.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </Select>
        </Field>
      </div>

      <ProfileSection canEdit={canEdit} feed={feed} />

      <TokenSection canEdit={canEdit} connection={connection} />

      <SerpApiSection
        canEdit={canEdit}
        serpApi={serpApi}
        connected={connection.connected}
        checked={form.useSerpApi}
        onChecked={(useSerpApi) => setDraft((d) => ({ ...d, useSerpApi }))}
      />

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="secondary" disabled={!canEdit || !dirty} loading={save.isPending} onClick={onSave}>
          Save
        </Button>
        <Button
          type="button"
          icon={RefreshCw}
          disabled={!canEdit || dirty || !feed.username}
          loading={fetchNow.isPending}
          onClick={onFetch}
        >
          Fetch now
        </Button>
        {dirty && <span className="text-xs text-slate-500">Save first, then fetch.</span>}
        {feed.lastStatus === "ok" && (
          <Badge tone="green" dot>
            Fetched {ago(feed.lastFetchedAt)}
          </Badge>
        )}
        {feed.lastStatus === "never" && <span className="text-xs text-slate-500">Not fetched yet.</span>}
      </div>

      {message && <Alert tone={message.tone === "success" ? "success" : "error"}>{message.text}</Alert>}
      {feed.lastStatus === "failed" && (
        <Alert tone="warning" title={`Could not fetch (${ago(feed.lastAttemptAt)})`}>
          {feed.lastError}{" "}
          {reels.length + posts.length > 0 ? "The reels and posts from the last time it worked are still shown." : ""}
        </Alert>
      )}

      {reels.length > 0 && (
        <>
          <p className="text-xs text-slate-500">
            {feed.enabled
              ? `${shownCount} of ${reels.length} fetched reels are shown (the newest ${Math.min(feed.maxItems, shownCount)}, after the reels added by hand). Switch one off to keep it off the page. The Show switch of this card must be on.`
              : "The fetch is switched off, so none of these reels are on the landing page. Switch it on above and save."}
          </p>
          <ul className="grid gap-2 sm:grid-cols-2" role="list">
            {reels.map((reel) => (
              <ReelTile
                key={reel._id}
                reel={reel}
                canEdit={canEdit}
                busy={setHidden.isPending && setHidden.variables?.id === reel._id}
                onHidden={(hidden) => setHidden.mutate({ id: reel._id, hidden })}
              />
            ))}
          </ul>
        </>
      )}

      {posts.length > 0 && (
        <>
          <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Latest posts</h4>
          <p className="text-xs text-slate-500">
            {feed.enabled
              ? `${shownPosts} of ${posts.length} fetched photo posts are shown (the newest ${Math.min(form.postsMaxItems, shownPosts)}, in Latest posts). Switch one off to keep it off the page. While none are shown the page uses its drawn stand-ins.`
              : "The fetch is switched off, so Latest posts shows its drawn stand-ins. Switch it on above and save."}
          </p>
          <ul className="grid gap-2 sm:grid-cols-2" role="list">
            {posts.map((post) => (
              <ReelTile
                key={post._id}
                reel={post}
                square
                canEdit={canEdit}
                busy={setHidden.isPending && setHidden.variables?.id === post._id}
                onHidden={(hidden) => setHidden.mutate({ id: post._id, hidden })}
              />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
