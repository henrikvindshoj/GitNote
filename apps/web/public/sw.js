// Each release's shell lives in its own cache, named after the bytes of its
// index.html. The page is written last, so only a cache holding /index.html
// is a complete release; the newest complete one is the offline copy.
const SHELL_CACHE_PREFIX = "git-note-shell-";
const SHELL_FILES = ["/icon.svg", "/manifest.webmanifest"];
let shellRefresh = Promise.resolve();

async function releaseCacheName(html) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(html),
  );
  const hex = [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  return SHELL_CACHE_PREFIX + hex.slice(0, 16);
}

async function offlineShellCacheName() {
  const names = (await caches.keys()).filter((name) =>
    name.startsWith(SHELL_CACHE_PREFIX),
  );
  for (const name of names.reverse()) {
    if (await caches.match("/index.html", { cacheName: name })) return name;
  }
}

async function cacheApplicationShell(response) {
  const html = await response.text();
  const name = await releaseCacheName(html);
  if (await caches.match("/index.html", { cacheName: name })) return name;

  const generatedAssets = [...html.matchAll(/(?:src|href)="(\/[^"?#]+)"/g)]
    .map((match) => match[1])
    .filter((path) => path.startsWith("/assets/"));
  const cache = await caches.open(name);
  try {
    await cache.addAll([...new Set([...SHELL_FILES, ...generatedAssets])]);
    const page = () =>
      new Response(html, {
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    await cache.put("/", page());
    await cache.put("/index.html", page());
  } catch (error) {
    await caches.delete(name);
    throw error;
  }
  return name;
}

// Refreshes run one at a time, and old releases are removed only once the
// served release is stored completely.
function refreshOfflineShell(response) {
  shellRefresh = shellRefresh
    .then(async () => {
      const current = await cacheApplicationShell(response);
      const names = await caches.keys();
      await Promise.all(
        names
          .filter(
            (name) => name.startsWith(SHELL_CACHE_PREFIX) && name !== current,
          )
          .map((name) => caches.delete(name)),
      );
    })
    .catch(() => undefined);
  return shellRefresh;
}

async function offlineShell() {
  const name = await offlineShellCacheName();
  return (
    (name && (await caches.match("/index.html", { cacheName: name }))) ||
    Response.error()
  );
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    fetch("/index.html", { cache: "no-store" })
      .then((response) => {
        if (!response.ok)
          throw new Error("Could not load the git-note application shell");
        return cacheApplicationShell(response);
      })
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    Promise.all([
      offlineShellCacheName().then(async (current) => {
        if (!current) return;
        const names = await caches.keys();
        await Promise.all(
          names
            .filter((name) => name !== current)
            .map((name) => caches.delete(name)),
        );
      }),
      self.clients.claim(),
    ]),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).then((response) => {
        if (
          response.ok &&
          response.headers.get("Content-Type")?.includes("text/html")
        )
          event.waitUntil(refreshOfflineShell(response.clone()));
        return response;
      }, offlineShell),
    );
    return;
  }

  // Build assets have the same bytes by URL. Browser module requests can
  // send an Origin header that the release refresh requests did not send.
  const ignoreVary = url.pathname.startsWith("/assets/");
  event.respondWith(
    caches
      .match(request, { ignoreVary })
      .then((cached) => cached || fetch(request)),
  );
});
