import { api } from "../../shared/api/client";

export interface InstagramFeed {
  enabled: boolean;
  pageUrl: string;
  username: string;
  /** How many of the newest reels (not hidden) the landing page shows. */
  maxItems: number;
  /** How many of the newest photo posts (not hidden) "Latest posts" shows. */
  postsMaxItems: number;
  /** Read the reels through SerpApi (when no access token is connected). */
  useSerpApi: boolean;
  lastAttemptAt: string | null;
  lastFetchedAt: string | null;
  lastStatus: "never" | "ok" | "failed";
  /** Why the last fetch failed, in words for the admin. */
  lastError: string;
  /** The page's details as last fetched. */
  profile: InstagramProfileDetails & { pictureUrl: string; fetchedAt: string | null };
  /** What the owner typed in their place ("" / null = the fetched value). */
  profileOverride: InstagramProfileDetails;
  showCounts: boolean;
  showBio: boolean;
}

export interface InstagramProfileDetails {
  name: string;
  biography: string;
  posts: number | null;
  followers: number | null;
  following: number | null;
}

export interface InstagramReel {
  _id: string;
  permalink: string;
  caption: string;
  /** Our own copy of the thumbnail; empty when it could not be saved. */
  imageUrl: string;
  postedAt: string | null;
  hidden: boolean;
}

/** Whose access token is saved, never the token itself. */
export interface InstagramConnection {
  connected: boolean;
  username: string;
  accountType: string;
  tokenRefreshedAt: string | null;
}

export interface InstagramState {
  feed: InstagramFeed;
  reels: InstagramReel[];
  /** The fetched photo posts (an album by its first picture), for "Latest posts". */
  posts: InstagramReel[];
  connection: InstagramConnection;
  /** Whether a SerpApi key is saved (the same key Google reviews use), never the key itself. */
  serpApi: { hasKey: boolean };
}

export interface InstagramSettings {
  enabled: boolean;
  pageUrl: string;
  maxItems: number;
  postsMaxItems: number;
  useSerpApi: boolean;
}

export const instagramApi = {
  get: () => api.get<InstagramState>("/instagram").then((res) => res.data),
  save: (settings: InstagramSettings) => api.put<InstagramState>("/instagram", settings).then((res) => res.data),
  fetchNow: () =>
    api.post<InstagramState & { added: number; addedPosts: number }>("/instagram/fetch").then((res) => res.data),
  connectToken: (token: string) => api.put<InstagramState>("/instagram/token", { token }).then((res) => res.data),
  saveSerpApiKey: (key: string) => api.put<InstagramState>("/instagram/serpapi-key", { key }).then((res) => res.data),
  removeToken: () => api.delete<InstagramState>("/instagram/token").then((res) => res.data),
  saveProfile: (details: InstagramProfileDetails & { showCounts: boolean; showBio: boolean }) =>
    api.put<InstagramState>("/instagram/profile", details).then((res) => res.data),
  setHidden: (id: string, hidden: boolean) =>
    api.put<InstagramReel>(`/instagram/reels/${id}`, { hidden }).then((res) => res.data),
};
