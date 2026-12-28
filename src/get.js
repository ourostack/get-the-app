// /get: the one "get the app" link. It asks Apple whether the app is in the App Store, so it moves from the
// fallback link to the App Store by itself. Nothing here names an app: `app` is described in the README.

/** The App Store page, `false` if Apple says the app isn't there, or if Apple doesn't answer the last page it gave us or null. */
async function lookUp(app) {
  const known = new Request(`https://known-app-store-page.invalid/${app.bundleId}`);
  const cache = globalThis.caches?.default;
  try {
    const res = await fetch(`https://itunes.apple.com/lookup?bundleId=${app.bundleId}`, {
      signal: AbortSignal.timeout(2000),
      cf: { cacheEverything: true, cacheTtlByStatus: { "200-299": 300, "300-599": 0 } },
    });
    if (!res.ok) throw new Error(`lookup answered ${res.status}`);
    const { trackId: id, version } = (await res.json()).results[0] ?? {};
    if (!id) return false;
    const page = { id, url: `https://apps.apple.com/app/id${id}`, version };
    await cache?.put(known, Response.json(page, { headers: { "cache-control": "max-age=2592000" } }));
    return page;
  } catch (err) {
    console.warn("App Store lookup failed", err?.message);
    return (await (await cache?.match(known))?.json()) ?? null;
  }
}

/** The App Store page once the app is live there, otherwise null. If Apple doesn't answer, the last page it gave us. */
export async function appStorePage(app) {
  const page = await lookUp(app);
  return page ? { id: page.id, url: page.url } : null;
}

/** The version that is out, `false` if none is yet, or null if Apple doesn't answer and hasn't before. */
export async function appStoreVersion(app) {
  const page = await lookUp(app);
  // A page kept by a release before 0.4.0 has no version.
  return page ? page.version ?? null : page;
}

/** What the visitor is holding: "android", "ios", "mac", or "other" for any other computer or anything that won't say. */
export function platform({ headers }) {
  const hint = headers.get("sec-ch-ua-platform")?.replaceAll('"', "");
  const name = hint && hint !== "Unknown" ? hint : headers.get("user-agent") ?? "";
  if (/Android/i.test(name)) return "android";
  if (/iPhone|iPad|iPod|^iOS$/.test(name)) return "ios";
  return /Macintosh|^macOS$/.test(name) ? "mac" : "other";
}

/**
 * Google Play, which hands the invite to the app after the install. It ends in a # of its own because a browser carries
 * the old one across a redirect, and an invite link's can hold a phone number.
 */
export const playPage = (app, invite) =>
  `https://play.google.com/store/apps/details?id=${app.play}` + (invite ? `&referrer=${encodeURIComponent(`invite=${invite}`)}` : "") + "#get";

/**
 * Sends each visitor to where they can get the app. `?invite=<code>` goes by the invite page first, whose button copies
 * the invite so it survives the install. `?go=1` is that button (or the home page's): straight to the store. Before the
 * app is on Google Play, Android gets the invite page or the list instead. A Mac goes to the store only when `app.mac`
 * says the app runs there. With `app.store`, the App Store page is known and Apple isn't asked.
 */
export async function handleGet(request, app) {
  const { searchParams } = new URL(request.url);
  const on = platform(request);
  const invite = /^[A-Za-z0-9_-]{1,64}$/.exec(searchParams.get("invite") ?? "")?.[0];
  return new Response(null, { status: 302, headers: { location: await target(), "cache-control": "no-store", vary: "sec-ch-ua-platform, user-agent" } });

  async function target() {
    if (on === "android" && app.play) return playPage(app, invite);
    const go = searchParams.has("go") && on !== "android";
    if (invite && !go) return app.invite + invite;
    if (on === "android") return app.waitlist;
    if (go || on === "ios" || (on === "mac" && app.mac)) return app.store ?? (await appStorePage(app))?.url ?? app.testflight;
    return app.home;
  }
}
