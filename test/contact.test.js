import { test } from "node:test";
import assert from "node:assert/strict";
import { contactFragment, contactScript, handleContactScript, takeContact } from "../src/index.js";

/** A page's address and history, as far as `takeContact` uses them. */
function page(address) {
  const url = new URL(address);
  const location = { get hash() { return url.hash; }, get pathname() { return url.pathname; }, get search() { return url.search; } };
  const history = { replaceState: (_data, _unused, to) => { url.href = new URL(to, url).href; } };
  return { location, history, address: () => url.href };
}

test("the contact comes out of the address the moment it is read", () => {
  for (const contact of ["+14155550123", "pal@example.com", "zoë@example.com"]) {
    const at = page(`https://example.com/p/k7qp2xwm?from=text#${contactFragment(contact)}`);
    assert.equal(takeContact(at.location, at.history), contact);
    assert.equal(at.address(), "https://example.com/p/k7qp2xwm?from=text");
    assert.equal(takeContact(at.location, at.history), null, "it is read once");
  }
});

test("the fragment is safe in a link", () => {
  assert.match(contactFragment("a?b>c~d@example.com"), /^[A-Za-z0-9_-]+$/);
});

test("an ordinary #link, or anything that isn't a contact, is left where it is", () => {
  const hidden = contactFragment("+1415\u202a5550123");
  for (const [hash, why] of [["", "no #"], ["#how", "a page link"], ["#get", "decodes, but not to text"], [`#${contactFragment("ab")}`, "too short"], [`#${contactFragment("a\u0007bc")}`, "a control character"], [`#${contactFragment("x".repeat(255))}`, "too long"]]) {
    const at = page(`https://example.com/android${hash}`);
    assert.equal(takeContact(at.location, at.history), null, why);
    assert.equal(at.address(), `https://example.com/android${hash}`, why);
  }
  const at = page(`https://example.com/android#${hidden}`);
  assert.equal(takeContact(at.location, at.history), "+14155550123", "invisible marks from a contacts app are dropped");
});

test("a site with no bundler can serve the reader as a module", async () => {
  const res = handleContactScript();
  assert.equal(res.headers.get("content-type"), "text/javascript; charset=utf-8");
  assert.equal(await res.text(), contactScript);
  const served = await import(`data:text/javascript,${encodeURIComponent(contactScript)}`);
  const at = page(`https://example.com/android#${contactFragment("pal@example.com")}`);
  assert.equal(served.takeContact(at.location, at.history), "pal@example.com");
  assert.equal(at.address(), "https://example.com/android");
});
