# get-the-app

One `/get` link that sends each phone to the right store, and a list for the phones an app isn't on yet.

Put `https://your.site/get` on every share text, invite and store badge. When the app reaches a new store, the link
starts going there by itself, and nothing that was already sent needs changing.

It is for a site on Cloudflare Workers with a D1 database. It has no dependencies and names no app. It began as
[poopalz.com](https://poopalz.com/get)'s own.

## Install

```sh
npm install https://github.com/ourostack/get-the-app/archive/refs/tags/v0.5.0.tar.gz
```

## `/get`: where each visitor goes

```js
import { handleGet } from "get-the-app";

const app = {
  bundleId: "com.example.app",                         // asked of Apple, to learn whether the App Store has the app
  testflight: "https://testflight.apple.com/join/abc", // where iPhones go until it does
  play: env.PLAY_PACKAGE,                              // the Google Play package, once it has a listing
  mac: false,                                          // true when the App Store app also runs on a Mac
  home: "/#get",                                       // where a computer goes
  waitlist: "/android",                                // the "no Android app yet" page
  invite: "/p/",                                       // an invite code is added to this
};

if (url.pathname === "/get") return handleGet(request, app);
```

| Visitor | Goes to |
| --- | --- |
| iPhone or iPad | The App Store once Apple lists `bundleId`, until then `testflight` |
| Android, with `play` set | Google Play, with the invite in the install referrer |
| Android, without `play` | `waitlist` |
| Mac | The App Store when `mac` is true, otherwise `home` |
| Any other computer | `home` |

An app that is already in the App Store sets `store` to its page (`store: "https://apps.apple.com/app/id123"`) in
place of `bundleId` and `testflight`. Apple is then never asked.

`/get?invite=<code>` goes to the invite page first (`invite` + code), so its button can copy the invite before the
install. `/get?invite=<code>&go=1` is that button: straight to the store. On Android with `play` set, the invite goes
to Google Play as `referrer=invite=<code>`, and the app reads it back with the Play Install Referrer API.

`appStorePage(app)` gives `{ id, url }` or `null`, for a page that wants to show the store's own badge.
`appStoreVersion(app)` gives the version that's out, `false` if none is yet, or `null` if Apple didn't answer, for a page that says what's out.
`platform(request)` gives `"android"`, `"ios"`, `"mac"` or `"other"`. `playPage(app, invite)` is the Google Play link.

## The list: "tell me when it's on Android"

Add the table in [`migrations/0001_waitlist.sql`](migrations/0001_waitlist.sql) to your D1 database, as one of your
own migrations.

```js
import { cloudflareEmail, join, readContact, tellEveryone } from "get-the-app";

// When someone presses "Tell me when":
const contact = readContact(body.contact, request.cf?.country); // "pal@example.com", "+14155550123" or null
if (contact) await join(env.DB, contact, inviteCode);

// In scheduled(), every hour, once the app is on Google Play:
await tellEveryone(env.DB, {
  email: cloudflareEmail(env.EMAIL, (inviteCode) => ({ from: "hello@example.com", subject: "It's here", text: "…" })),
});
```

`listed(env.DB, contact)` says whether a contact is on the list. Only show that for a contact you know belongs to
the visitor, such as their account's email, or the page tells anyone who asks whether a stranger signed up.

Each person is one row, however many times they sign up, and gets one message. Their row is deleted when the message
goes out. `tellEveryone` takes 40 people a run.

`tellEveryone` takes `{ email, text }`, each `(contact, inviteCode) => Promise`. People who left a phone number stay
listed until you pass a `text` sender. What a sender throws decides what happens to that person:

| The sender throws | Then |
| --- | --- |
| nothing | They are forgotten |
| an `Unreachable` | Nobody is at that address, so they are forgotten |
| an error whose `code` is a string | The message was turned down. They wait for the next run, and this run stops |
| any other error | The message may have gone out. They are never tried again, their row goes a day later, and this run stops |

`cloudflareEmail` reads the error codes of Cloudflare's `send_email` binding that way, and `twilioText` reads those of
Twilio's Messages. With another service, write a sender that follows the same table.

```js
const text = twilioText(
  { account: env.TWILIO_ACCOUNT, key: env.TWILIO_KEY, secret: env.TWILIO_SECRET, from: env.TWILIO_FROM },
  (inviteCode) => "Example is on Android now: https://your.site/get. You asked us to tell you once, so this is the only text.",
);
```

`from` is a number or messaging service on your Twilio account that is allowed to send texts like this one. In the US
that takes a registered number, which costs money and can wait weeks for approval. A Twilio Verify service can't be
used: it only sends sign-in codes.

## The contact in an invite link

An invite texted to one picked person can carry their phone number or email address, so the "tell me when" box is
already filled in. The contact goes after the `#`, which a browser never sends to a server:

```js
import { contactFragment, takeContact } from "get-the-app";

const link = `https://your.site/p/${code}#${contactFragment("+14155550123")}`; // when writing the text message
const contact = takeContact(); // on the page: reads it, and takes it out of the address bar
```

A site with no bundler can serve the reader from its own address with `handleContactScript()` and load it with
`import("/contact.js")`.

Four rules come with it:

1. The contact goes only after the `#`. Never put it in a query string.
2. Never store it on your server before the person presses the button.
3. A forwarded link still shows the contact to whoever opens it. Only add it to a message sent to that one person, and
   say on the page where the filled-in contact came from and that it can be changed.
4. Call `takeContact()` before any analytics or error-reporting script starts. Such a script records the address
   the visit began at, `#` and all, and sends it to its own server. On a page that runs one, read the contact first
   in the page's entry script and hand it to the form afterwards.

## Tests

```sh
npm test
```

The tests need Node 22.13 or later and run the list against the real table in an in-memory SQLite database.
