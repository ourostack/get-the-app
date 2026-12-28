import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { appStorePage, appStoreVersion, handleGet, platform, playPage } from "../src/index.js";

const app = { bundleId: "com.example.app", testflight: "https://testflight.apple.com/join/abc", home: "/#get", waitlist: "/android", invite: "/p/" };
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)";
const ANDROID = "Mozilla/5.0 (Linux; Android 16; Pixel 10)";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)";
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64)";
const get = async (query, agent, extra = {}, hint) => {
  const res = await handleGet(new Request(`https://example.com/get${query}`, { headers: { "user-agent": agent, ...(hint && { "sec-ch-ua-platform": hint }) } }), { ...app, ...extra });
  assert.equal(res.status, 302);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.equal(res.headers.get("vary"), "sec-ch-ua-platform, user-agent");
  return res.headers.get("location");
};
let asked;
const apple = (answer) => { globalThis.fetch = async (url) => { asked = url; if (answer instanceof Error) throw answer; return answer instanceof Response ? answer : Response.json(answer); }; };
const live = { results: [{ trackId: 42, version: "1.2" }] };

beforeEach(() => { apple({ results: [] }); delete globalThis.caches; });

test("iPhone: the fallback link until the App Store has it, then the App Store", async () => {
  assert.equal(await get("", IPHONE), app.testflight);
  assert.equal(asked, "https://itunes.apple.com/lookup?bundleId=com.example.app");
  apple(live);
  assert.equal(await get("", IPHONE), "https://apps.apple.com/app/id42");
});

test("Apple not answering, or answering badly: the last App Store page it gave, or the fallback link", async () => {
  apple(new Error("down"));
  assert.equal(await get("", IPHONE), app.testflight);
  const kept = new Map();
  globalThis.caches = { default: { put: async (k, v) => kept.set(k.url, v), match: async (k) => kept.get(k.url)?.clone() } };
  assert.equal(await appStorePage(app), null, "nothing kept yet");
  apple(live);
  await get("", IPHONE);
  apple(new Error("down"));
  assert.equal(await get("", IPHONE), "https://apps.apple.com/app/id42");
  apple(new Response("no", { status: 503 }));
  assert.deepEqual(await appStorePage(app), { id: 42, url: "https://apps.apple.com/app/id42" });
});

test("which version is out: none yet, that one, or the last one known while Apple doesn't answer", async () => {
  assert.equal(await appStoreVersion(app), false);
  apple(new Error("down"));
  assert.equal(await appStoreVersion(app), null, "no answer is not the same as not out");
  const kept = new Map();
  globalThis.caches = { default: { put: async (k, v) => kept.set(k.url, v), match: async (k) => kept.get(k.url)?.clone() } };
  apple(live);
  assert.equal(await appStoreVersion(app), "1.2");
  apple(new Error("down"));
  assert.equal(await appStoreVersion(app), "1.2");
  for (const url of kept.keys()) kept.set(url, Response.json({ id: 42, url: "https://apps.apple.com/app/id42" }));
  assert.equal(await appStoreVersion(app), null, "a page kept before versions were");
});

test("Android: the list until there's a Play listing, and the invite comes along", async () => {
  assert.equal(await get("", ANDROID), "/android");
  assert.equal(await get("?go=1", ANDROID), "/android");
  assert.equal(await get("?invite=k7qp2xwm&go=1", ANDROID), "/p/k7qp2xwm");
  assert.equal(await get("?invite=k7qp2xwm", ANDROID, { play: "com.example.app" }), "https://play.google.com/store/apps/details?id=com.example.app&referrer=invite%3Dk7qp2xwm#get");
  assert.equal(playPage({ play: "com.example.app" }), "https://play.google.com/store/apps/details?id=com.example.app#get");
});

test("an invite goes by its page first, and that page's button goes on to the store", async () => {
  assert.equal(await get("?invite=k7qp2xwm", IPHONE), "/p/k7qp2xwm");
  assert.equal(await get("?invite=k7qp2xwm&go=1", IPHONE), app.testflight);
  assert.equal(await get("?invite=//evil.example", IPHONE), app.testflight);
});

test("a computer gets the home page; an iPad that says it's a Mac can still go on", async () => {
  assert.equal(await get("", MAC), "/#get");
  assert.equal(await get("", WINDOWS), "/#get");
  assert.equal(await get("?go=1", MAC), app.testflight);
});

test("a Mac goes to the store when the app runs on a Mac; other computers still get the home page", async () => {
  apple(live);
  assert.equal(await get("", MAC, { mac: true }), "https://apps.apple.com/app/id42");
  assert.equal(await get("", MAC, { mac: true }, '"macOS"'), "https://apps.apple.com/app/id42");
  assert.equal(await get("", WINDOWS, { mac: true }), "/#get");
  assert.equal(await get("?invite=k7qp2xwm", MAC, { mac: true }), "/p/k7qp2xwm");
});

test("the browser's own platform hint beats its user agent", async () => {
  assert.equal(await get("", MAC, {}, '"Android"'), "/android");
  assert.equal(await get("", ANDROID, {}, '"Windows"'), "/#get");
  assert.equal(await get("", ANDROID, {}, '"Unknown"'), "/android");
  assert.equal(platform({ headers: new Headers({ "sec-ch-ua-platform": '"iOS"' }) }), "ios");
  assert.equal(platform({ headers: new Headers() }), "other");
});

test("an app whose App Store page is known goes there without asking Apple", async () => {
  asked = null;
  const known = { store: "https://apps.apple.com/app/id7", bundleId: undefined, testflight: undefined, mac: true };
  assert.equal(await get("", IPHONE, known), "https://apps.apple.com/app/id7");
  assert.equal(await get("", MAC, known), "https://apps.apple.com/app/id7");
  assert.equal(await get("?invite=k7qp2xwm&go=1", WINDOWS, known), "https://apps.apple.com/app/id7");
  assert.equal(await get("", ANDROID, known), "/android");
  assert.equal(asked, null);
});
