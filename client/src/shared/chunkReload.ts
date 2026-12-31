import { lazy, type ComponentType } from "react";

/**
 * After a deploy the page pieces (chunks) get new file names and the old ones are gone. A screen that was opened
 * before the deploy still asks for the old names when it moves to another page, and the browser fails with
 * "Importing a module script failed" (Safari), "Failed to fetch dynamically imported module" (Chrome) or
 * "error loading dynamically imported module" (Firefox). Reloading fetches the new index.html with the new names,
 * so that is what we do, once: a second failure within RELOAD_GUARD_MS shows the error screen instead of looping.
 */
const RELOAD_KEY = "selforder_chunk_reload_at";
const RELOAD_GUARD_MS = 30_000;

const CHUNK_ERROR =
  /importing a module script failed|failed to fetch dynamically imported module|error loading dynamically imported module|unable to preload css|loading (css )?chunk .* failed|is not a valid javascript mime type|dynamically imported module/i;

export function isChunkLoadError(error: unknown): boolean {
  if (!error) return false;
  const e = error as { name?: string; message?: string };
  if (e.name === "ChunkLoadError") return true;
  return CHUNK_ERROR.test(String(e.message ?? error));
}

function lastReloadAt(): number {
  try {
    return Number(sessionStorage.getItem(RELOAD_KEY) || 0);
  } catch {
    return 0;
  }
}

/** True when a reload for a new version was started now; false when one was already tried a moment ago. */
export function reloadForNewVersion(): boolean {
  if (Date.now() - lastReloadAt() < RELOAD_GUARD_MS) return false;
  try {
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch {
    // private mode without storage: still reload, the guard just can't remember it
  }
  window.location.reload();
  return true;
}

/** Listens for Vite's failed-preload event (a page's CSS or a shared piece missing after a deploy). */
export function installChunkReload() {
  window.addEventListener("vite:preloadError", (event) => {
    if (reloadForNewVersion()) event.preventDefault();
  });
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * `React.lazy` that survives a deploy: a failed import is tried once more (a short network hiccup), and when it
 * still fails because the piece is gone the page reloads itself onto the new version. The promise then never
 * settles, so nothing flashes while the browser reloads.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyPage<T extends ComponentType<any>>(factory: () => Promise<{ default: T }>) {
  return lazy(async () => {
    try {
      return await factory();
    } catch (first) {
      if (!isChunkLoadError(first)) throw first;
      await wait(400);
      try {
        return await factory();
      } catch (second) {
        if (isChunkLoadError(second) && reloadForNewVersion()) return new Promise<{ default: T }>(() => undefined);
        throw second;
      }
    }
  });
}
