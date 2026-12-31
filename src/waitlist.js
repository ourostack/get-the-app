// The list for a phone the app isn't on yet: who wants to hear, and the one message they get when it's there.
// Nothing here names an app. `db` is a D1 database with the `waitlist` table from migrations/0001_waitlist.sql.

// Deliberately plain: one @, a dot in the domain, no spaces, sane lengths.
const EMAIL = /^[^\s@<>",;:]{1,64}@[^\s@<>",;:]{1,253}\.[^\s@<>",;:]{2,63}$/;
export const validEmail = (e) => typeof e === "string" && e.length <= 254 && EMAIL.test(e) && !e.includes("..");

/** The one spelling we keep of an email address or phone number, so the same person is one row; otherwise null. */
export function readContact(input, country) {
  // Contacts apps can wrap a number in invisible direction marks, and write "+44 (0)20" for +44 20.
  const text = String(input ?? "").replace(/\p{Cf}/gu, "").trim().toLowerCase();
  if (text.includes("@")) return validEmail(text) ? text : null;
  if (!/^[+\d\s().\-\u2010-\u2015]+$/.test(text)) return null;
  const abroad = /^(\+|00)/.test(text);
  const digits = (abroad ? text.replace("(0)", "").replace(/^00/, "") : text).replace(/\D/g, "");
  if (abroad && !digits.startsWith("1")) return /^[2-9]\d{7,14}$/.test(digits) ? `+${digits}` : null;
  // Without a country code we only know what a number means in the US and Canada.
  const american = /^1?([2-9]\d{2}[2-9]\d{6})$/.exec(digits)?.[1];
  return american && (abroad || ["US", "CA"].includes(country)) ? `+1${american}` : null;
}

/** Someone already on the list stays as they are; an invite is added if they came without one. */
export const join = (db, contact, invite) => db
  .prepare("INSERT INTO waitlist (contact, invite_code, created_at) VALUES (?1, ?2, ?3) ON CONFLICT (contact) DO UPDATE SET invite_code = ?2 WHERE invite_code IS NULL")
  .bind(contact, invite ?? null, new Date().toISOString()).run();

/** Whether this contact is on the list. Only tell someone that about a contact you know is theirs, such as their account's. */
export const listed = async (db, contact) => (await db.prepare("SELECT 1 AS listed FROM waitlist WHERE contact = ?1").bind(contact).first()) !== null;

/** Thrown by a sender when this one person can't be reached, so there's no use trying them again. */
export class Unreachable extends Error {}

/**
 * Tells people the app is there, then forgets them. Run it every hour once it is: each run takes the next 40.
 * `send` is { email, text }, each (contact, inviteCode) => Promise. People stay listed while there's no way to reach them.
 *
 * What a sender throws decides what happens to that person:
 * - an `Unreachable`: nobody is there, so they are forgotten;
 * - an error with a `code`: the message was turned down, so they wait for the next run, and this run stops;
 * - any other error: the message may have gone out, so they are never tried again, and this run stops.
 */
export async function tellEveryone(db, send) {
  // Left from a run that was cut off, or a message that may have gone out. Telling them again could be twice.
  await db.prepare("DELETE FROM waitlist WHERE told_at < ?1").bind(new Date(Date.now() - 86_400_000).toISOString()).run();
  const { results } = await db
    .prepare("SELECT contact, invite_code FROM waitlist WHERE told_at IS NULL AND ((?1 AND contact LIKE '%@%') OR (?2 AND contact NOT LIKE '%@%')) ORDER BY random() LIMIT 40")
    .bind(send.email ? 1 : 0, send.text ? 1 : 0).all();
  for (const { contact, invite_code } of results) {
    const { meta } = await db.prepare("UPDATE waitlist SET told_at = ?2 WHERE contact = ?1 AND told_at IS NULL").bind(contact, new Date().toISOString()).run();
    if (!meta.changes) continue;
    try {
      await (contact.includes("@") ? send.email : send.text)(contact, invite_code);
    } catch (err) {
      if (!(err instanceof Unreachable)) {
        // A code in words means it was turned down, so they can wait for the next run. Without one it may have gone out:
        // a timeout or a broken connection has a code too, but the runtime's own, which is a number.
        const turnedDown = typeof err?.code === "string";
        console.error("launch message failed", turnedDown ? err.code : "unknown");
        if (turnedDown) await db.prepare("UPDATE waitlist SET told_at = NULL WHERE contact = ?1").bind(contact).run();
        break;
      }
    }
    await db.prepare("DELETE FROM waitlist WHERE contact = ?1").bind(contact).run();
  }
  const { waiting } = await db.prepare("SELECT count(*) AS waiting FROM waitlist WHERE contact NOT LIKE '%@%'").bind().first();
  if (waiting && !send.text) console.error(`${waiting} people asked for a text, and nothing here can send one`);
}

/**
 * A `send.email` for `tellEveryone` over Cloudflare's `send_email` binding. `message` is
 * (inviteCode) => { from, subject, text, html? }, and may be async. It reads Cloudflare's error codes so nobody is told
 * twice: an address nobody is at is `Unreachable`; "internal server error" loses its code, because the message may
 * have gone out; every other code means it was turned down and can be tried again.
 */
export const cloudflareEmail = (binding, message) => async (to, invite) => {
  const words = await message(invite);
  try {
    await binding.send({ ...words, to });
  } catch (err) {
    if (["E_DELIVERY_FAILED", "E_RECIPIENT_SUPPRESSED"].includes(err?.code)) throw new Unreachable(err.code);
    throw err?.code === "E_INTERNAL_SERVER_ERROR" ? new Error(err.code) : err;
  }
};

// Twilio's codes for a number that can't get texts: not a real number, one that replied STOP, not a mobile, a landline.
const NO_TEXTS = [21211, 21610, 21614, 21635];

/**
 * A `send.text` for `tellEveryone` over Twilio's Messages. `from` is the number that sends ("+1…") or a messaging
 * service ("MG…"). `message` is (inviteCode) => the words, and may be async. `account` is the account's SID, and
 * `key` and `secret` are an API key's. Twilio Verify can't do this: it only sends sign-in codes. It reads Twilio's
 * answers so nobody is told twice: a number that can't get texts is `Unreachable`; any other refusal has a code, so
 * it can be tried again; no answer, or a server error, has none, because the message may have gone out.
 */
export const twilioText = ({ account, key, secret, from }, message) => async (to, invite) => {
  const body = new URLSearchParams({ To: to, [from.startsWith("MG") ? "MessagingServiceSid" : "From"]: from, Body: await message(invite) });
  const answer = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${account}/Messages.json`, {
    method: "POST",
    headers: { authorization: `Basic ${btoa(`${key}:${secret}`)}` },
    body,
    signal: AbortSignal.timeout(10_000),
  });
  if (answer.ok) return;
  if (answer.status >= 500) throw new Error(`Twilio answered ${answer.status}`);
  const { code } = await answer.json().catch(() => ({}));
  if (NO_TEXTS.includes(code)) throw new Unreachable(String(code));
  throw Object.assign(new Error(`Twilio turned it down (${code ?? answer.status})`), { code: `TWILIO_${code ?? answer.status}` });
};
