import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { cloudflareEmail, join, listed, readContact, tellEveryone, twilioText, Unreachable } from "../src/index.js";

/** The real table, from this package's migration, behind the part of D1 the list uses. */
function database() {
  const sql = new DatabaseSync(":memory:");
  sql.exec(readFileSync(new URL("../migrations/0001_waitlist.sql", import.meta.url), "utf8"));
  const bound = (text, values) => ({
    run: async () => ({ meta: { changes: Number(sql.prepare(text).run(...values).changes) } }),
    all: async () => ({ results: sql.prepare(text).all(...values) }),
    first: async () => sql.prepare(text).get(...values) ?? null,
  });
  return { prepare: (text) => ({ bind: (...values) => bound(text, values) }), rows: () => sql.prepare("SELECT contact, invite_code, told_at FROM waitlist ORDER BY contact").all().map((r) => ({ ...r })) };
}
const row = (contact, invite_code = null, told_at = null) => ({ contact, invite_code, told_at });
const coded = (code) => Object.assign(new Error(code), { code });
const quiet = async (work) => { const { error } = console; console.error = () => {}; try { return await work(); } finally { console.error = error; } };

test("one spelling per person, or nothing", () => {
  assert.equal(readContact(" Pal@Example.com "), "pal@example.com");
  for (const number of ["(415) 555-0123", "415.555.0123", "1 415 555 0123", "+1 (415) 555‑0123", "0014155550123"]) assert.equal(readContact(number, "US"), "+14155550123", number);
  for (const number of ["+44 7700 900123", "+44 (0)7700 900123", "0044 7700 900123", "\u202a+44 7700 900123\u202c"]) assert.equal(readContact(number, "US"), "+447700900123", number);
  for (const wrong of ["", undefined, "nope", "a@b", "911", "555-0123", "+0123456789", "call 4155550123", "+1 415 555 012", "a@x..co", "<a>@x.co", "1".repeat(30)]) assert.equal(readContact(wrong, "US"), null, String(wrong));
  assert.equal(readContact("07700 900123", "GB"), null, "no country code, so nobody knows whose number it is");
});

test("joining again changes nothing, and a later invite is kept if there was none", async () => {
  const db = database();
  await join(db, "+14155550123");
  await join(db, "+14155550123", "k7qp2xwm");
  await join(db, "+14155550123", "other123");
  await join(db, "pal@example.com", null);
  assert.deepEqual(db.rows(), [row("+14155550123", "k7qp2xwm"), row("pal@example.com")]);
  assert.deepEqual([await listed(db, "pal@example.com"), await listed(db, "other@example.com")], [true, false]);
});

test("each person hears once and is forgotten; a phone waits until something can text it", async () => {
  const db = database();
  for (const [contact, invite] of [["a@example.com", "k7qp2xwm"], ["b@example.com"], ["+14155550123"]]) await join(db, contact, invite);
  const told = [];
  const email = async (to, invite) => { told.push([to, invite]); };
  const complaints = [];
  const { error } = console;
  console.error = (line) => complaints.push(line);
  try {
    await tellEveryone(db, { email });
    await tellEveryone(db, { email });
  } finally { console.error = error; }
  assert.deepEqual(told.sort(), [["a@example.com", "k7qp2xwm"], ["b@example.com", null]]);
  assert.deepEqual(db.rows(), [row("+14155550123")]);
  assert.match(complaints[0], /1 people asked for a text/);
  const texted = [];
  await tellEveryone(db, { text: async (to) => { texted.push(to); } });
  assert.deepEqual([texted, db.rows()], [["+14155550123"], []]);
});

test("nobody is told twice, and nobody is kept after their message", async () => {
  const db = database();
  const fail = (err) => ({ email: async () => { throw err; } });
  await join(db, "a@example.com");
  await quiet(() => tellEveryone(db, fail(coded("E_RATE_LIMIT_EXCEEDED"))));
  assert.deepEqual(db.rows(), [row("a@example.com")], "turned down: they wait for the next run");
  await tellEveryone(db, fail(new Unreachable()));
  assert.deepEqual(db.rows(), [], "nobody there: no use trying again");
  await join(db, "b@example.com");
  await quiet(() => tellEveryone(db, fail(new Error("connection lost"))));
  const told = [];
  const works = { email: async (to) => { told.push(to); } };
  await tellEveryone(db, works);
  assert.deepEqual(told, [], "it may have gone out");
  assert.equal(db.rows().length, 1);
  await db.prepare("UPDATE waitlist SET told_at = '2026-01-01'").bind().run();
  await tellEveryone(db, works);
  assert.deepEqual([told, db.rows()], [[], []], "a day later the address goes too");
});

test("a text whose answer never came isn't sent again", async () => {
  const db = database();
  await join(db, "+14155550123");
  const real = globalThis.fetch;
  let texts = 0;
  globalThis.fetch = async () => { texts += 1; throw new DOMException("The operation timed out", "TimeoutError"); };
  try {
    const text = twilioText({ account: "ACmadeup", key: "SKmadeup", secret: "made-up", from: "+14155550100" }, () => "It's here");
    await quiet(async () => { await tellEveryone(db, { text }); await tellEveryone(db, { text }); });
  } finally { globalThis.fetch = real; }
  assert.equal(texts, 1, "Twilio may have sent it");
});

test("a run that stops leaves the rest of the list for the next one", async () => {
  const db = database();
  for (const contact of ["a@example.com", "b@example.com", "c@example.com"]) await join(db, contact);
  let tries = 0;
  await quiet(() => tellEveryone(db, { email: async () => { tries += 1; throw coded("E_RATE_LIMIT_EXCEEDED"); } }));
  assert.equal(tries, 1);
  assert.deepEqual(db.rows().map((r) => r.told_at), [null, null, null]);
});

test("someone another run has just taken is left to that run", async () => {
  const db = database();
  await join(db, "a@example.com");
  const told = [];
  const racing = { prepare: (text) => ({ bind: (...values) => ({ ...db.prepare(text).bind(...values), run: async () => text.startsWith("UPDATE waitlist SET told_at = ?2") ? { meta: { changes: 0 } } : db.prepare(text).bind(...values).run() }) }) };
  await tellEveryone(racing, { email: async (to) => { told.push(to); } });
  assert.deepEqual([told, db.rows()], [[], [row("a@example.com")]]);
});

test("Cloudflare's email errors: gone for good, maybe sent, or turned down", async () => {
  const sent = [];
  const words = async (invite) => ({ from: "hello@example.com", subject: "It's here", text: `https://example.com/${invite ?? "get"}` });
  await cloudflareEmail({ send: async (m) => { sent.push(m); } }, words)("a@example.com", "k7qp2xwm");
  assert.deepEqual(sent, [{ from: "hello@example.com", subject: "It's here", text: "https://example.com/k7qp2xwm", to: "a@example.com" }]);
  const failing = (code) => cloudflareEmail({ send: async () => { throw code ? coded(code) : new Error("socket closed"); } }, words)("a@example.com", null);
  await assert.rejects(failing("E_DELIVERY_FAILED"), Unreachable);
  await assert.rejects(failing("E_RECIPIENT_SUPPRESSED"), Unreachable);
  await assert.rejects(failing("E_INTERNAL_SERVER_ERROR"), (err) => err.code === undefined && !(err instanceof Unreachable));
  await assert.rejects(failing("E_RATE_LIMIT_EXCEEDED"), (err) => err.code === "E_RATE_LIMIT_EXCEEDED");
  await assert.rejects(failing(), (err) => err.code === undefined);

  const db = database();
  for (const contact of ["gone@example.com", "maybe@example.com"]) await join(db, contact);
  const binding = { send: async ({ to }) => { throw coded(to.startsWith("gone") ? "E_DELIVERY_FAILED" : "E_INTERNAL_SERVER_ERROR"); } };
  await quiet(async () => { await tellEveryone(db, { email: cloudflareEmail(binding, words) }); await tellEveryone(db, { email: cloudflareEmail(binding, words) }); });
  const left = db.rows();
  assert.deepEqual(left.map((r) => r.contact), ["maybe@example.com"], "the dead address is forgotten");
  assert.ok(left[0].told_at, "the maybe-sent one is never tried again");
});

test("Twilio's answers: sent, gone for good, turned down, or maybe sent", async () => {
  const real = globalThis.fetch;
  const asked = [];
  let answer;
  globalThis.fetch = async (url, init) => { asked.push([url, init.headers.authorization, Object.fromEntries(init.body)]); return answer(); };
  const twilio = { account: "ACmadeup", key: "SKmadeup", secret: "made-up", from: "+14155550100" };
  const text = (from = twilio.from) => twilioText({ ...twilio, from }, async (invite) => `It's here: ${invite ?? "get"}`)("+14155550123", "k7qp2xwm");
  const refused = (status, code) => () => Response.json({ code }, { status });
  try {
    answer = () => Response.json({ sid: "SM1" }, { status: 201 });
    await text();
    await text("MGmadeup");
    const url = "https://api.twilio.com/2010-04-01/Accounts/ACmadeup/Messages.json";
    const words = { To: "+14155550123", Body: "It's here: k7qp2xwm" };
    assert.deepEqual(asked, [
      [url, `Basic ${btoa("SKmadeup:made-up")}`, { ...words, From: "+14155550100" }],
      [url, `Basic ${btoa("SKmadeup:made-up")}`, { ...words, MessagingServiceSid: "MGmadeup" }],
    ]);
    answer = refused(400, 21610);
    await assert.rejects(text(), Unreachable);
    answer = refused(429, 20429);
    await assert.rejects(text(), { code: "TWILIO_20429" });
    answer = () => new Response("no", { status: 401 });
    await assert.rejects(text(), { code: "TWILIO_401" });
    answer = refused(503, 20503);
    await assert.rejects(text(), (err) => err.code === undefined && !(err instanceof Unreachable));
    answer = () => { throw new TypeError("connection lost"); };
    await assert.rejects(text(), (err) => err.code === undefined);
  } finally { globalThis.fetch = real; }
});
