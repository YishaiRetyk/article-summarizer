// How the capture script hands a credential to a browser. A header or a cookie that opens a
// preview is a secret: a header goes only to the origin it was given for, and a cookie is always
// set Secure, so a browser never sends it over plain http.

// True when a request to `url` may carry the extra headers given for `origin`.
export function sameOrigin(url, origin) {
  try {
    return new URL(url).origin === origin;
  } catch {
    return false;
  }
}

// A credential is accepted only for an https URL, or for this machine.
export function mayCarryCredentials(url) {
  const { protocol, hostname } = new URL(url);
  return protocol === 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
}

// The cookie as Chrome is given it (puppeteer's Browser.setCookie).
export function chromeCookie({ name, value }, hostname) {
  return { name, value, domain: hostname, path: '/', secure: true };
}

// The cookie as Firefox is given it (WebDriver BiDi's storage.setCookie).
export function firefoxCookie({ name, value }, hostname) {
  return { name, value: { type: 'string', value }, domain: hostname, path: '/', secure: true };
}

// What the browser stored for the cookies that were set: every one must be Secure. Returns the
// names and flags to print; throws when a browser stored one without it.
export function storedCredentials(asked, stored) {
  return asked.map(({ name }) => {
    const cookie = stored.find((candidate) => candidate.name === name);
    if (!cookie || cookie.secure !== true) {
      throw new Error(`The browser did not store the cookie ${name} as Secure.`);
    }
    return { name, secure: true };
  });
}
