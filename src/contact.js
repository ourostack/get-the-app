// For the browser: the invited person's phone number or email address, carried after the # of a link texted to that
// one person. A browser never sends that part to a server, so the contact stays on their phone until they press a
// button. Never put it in a query string, and never store it on a server before they do.
//
// A forwarded link still shows the contact to whoever opens it. Say so on the page that fills it in.

/** What goes after the # of an invite link for one picked person. */
export function contactFragment(contact) {
  const bytes = new TextEncoder().encode(contact);
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * The contact after the #, or null when there is none. It also takes the contact out of the address, so passing the
 * page on won't share it. An ordinary #link is left alone.
 *
 * This function stands alone (no imports, nothing from outside its body) because `contactScript` serves its text.
 */
export function takeContact(location = globalThis.location, history = globalThis.history) {
  if (!location.hash) return null;
  try {
    const bytes = Uint8Array.from(atob(location.hash.slice(1).replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
    const contact = new TextDecoder("utf-8", { fatal: true }).decode(bytes).replace(/\p{Cf}/gu, "");
    if (!/^[^\p{C}]{3,254}$/u.test(contact)) return null;
    history.replaceState(null, "", location.pathname + location.search);
    return contact;
  } catch {
    return null; // Not a contact: an ordinary #link.
  }
}

/** `takeContact` as a JavaScript module, for a site with no bundler to serve from its own address. */
export const contactScript = `export const takeContact = ${takeContact};\n`;

/** Serves `contactScript`. */
export const handleContactScript = () =>
  new Response(contactScript, { headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "public, max-age=3600" } });
