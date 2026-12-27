/**
 * The authoritative list of integration settings the admin may change.
 *
 * This registry is a allow-list, not documentation: PUT /admin/integrations/:key
 * rejects anything absent from it. That is what stops the endpoint from
 * becoming a generic "write any env-shaped key" primitive — the most obvious
 * way an admin-panel credential store turns into remote code configuration.
 *
 * EASYKASH_MOCK is deliberately ABSENT and must stay absent. It simulates
 * successful payments and grants premium for free (services/payments/easykash.js),
 * so it is an env-file-only switch that no admin session can flip.
 *
 * Arabic labels live in the admin app (features/integrations/registry.ts); this
 * file owns types, secrecy, and validation only.
 */

/**
 * @typedef {'secret'|'text'|'url'|'path'|'boolean'|'select'|'csv'} CredentialType
 * @typedef {Object} CredentialDef
 * @property {string} key            Also the env var name — the value falls back to env[key].
 * @property {'payments'|'ai'|'push'} group
 * @property {CredentialType} type
 * @property {boolean} secret        Secrets are encrypted and never returned by any GET.
 * @property {string[]} [options]    For type 'select'.
 * @property {boolean} [testable]    Whether POST /:key/test can reach a provider.
 * @property {string[]} [allowedHosts] For type 'url': registrable domains this URL may
 *                                   point at (the domain itself or any subdomain).
 *                                   REQUIRED for any URL the server sends a secret to.
 * @property {RegExp} [pattern]      For type 'secret': the shape the provider's keys have.
 * @property {string} [patternHint]  What to say when it does not match.
 */

/** @type {CredentialDef[]} */
export const CREDENTIALS = [
  /* ----------------------------- EasyKash ----------------------------- */
  { key: 'EASYKASH_ENABLED', group: 'payments', type: 'boolean', secret: false },
  /**
   * Host-pinned, and that pin is load-bearing rather than tidiness.
   *
   * EASYKASH_API_KEY is write-only by design: no endpoint returns it. But
   * services/payments/easykash.js builds the checkout URL from this key and
   * sends the API key to it as the Authorization header. Without a pin, a
   * super_admin who cannot READ the key could still point this at a host they
   * control and have the server hand the live key over on the next checkout —
   * defeating the write-only guarantee through a non-secret sibling setting.
   *
   * The same pin is re-checked at send time (easykash.js) so a row written
   * before this existed, or straight into MySQL, cannot leak either.
   */
  {
    key: 'EASYKASH_BASE_URL',
    group: 'payments',
    type: 'url',
    secret: false,
    allowedHosts: ['easykash.net'],
  },
  { key: 'EASYKASH_PAY_PATH', group: 'payments', type: 'path', secret: false },
  { key: 'EASYKASH_API_KEY', group: 'payments', type: 'secret', secret: true, testable: true },
  { key: 'EASYKASH_WEBHOOK_SECRET', group: 'payments', type: 'secret', secret: true },
  { key: 'EASYKASH_SIGNATURE_HEADER', group: 'payments', type: 'text', secret: false },
  {
    key: 'EASYKASH_SIGNATURE_ALGO',
    group: 'payments',
    type: 'select',
    secret: false,
    options: ['sha256', 'sha512', 'sha1', 'md5'],
  },
  { key: 'EASYKASH_SIGNATURE_FIELDS', group: 'payments', type: 'csv', secret: false },
  { key: 'EASYKASH_PAYMENT_OPTIONS', group: 'payments', type: 'csv', secret: false },

  /* ------------------------------ Stripe ------------------------------ */
  /*
   * No base-URL setting, on purpose: the secret key is sent to a constant host
   * (services/payments/stripe.js), so nothing here can redirect it.
   */
  { key: 'PAYMENTS_IN_APP', group: 'payments', type: 'boolean', secret: false },
  { key: 'STRIPE_ENABLED', group: 'payments', type: 'boolean', secret: false },
  {
    key: 'STRIPE_SECRET_KEY',
    group: 'payments',
    type: 'secret',
    secret: true,
    testable: true,
    // The publishable key (pk_…) sits next to this one in the Stripe dashboard
    // and is the usual wrong paste; a test key would sell minutes for nothing.
    pattern: /^(sk|rk)_live_[A-Za-z0-9]+$/,
    patternHint: 'Must be a live secret key starting with sk_live_ or rk_live_',
  },
  {
    key: 'STRIPE_WEBHOOK_SECRET',
    group: 'payments',
    type: 'secret',
    secret: true,
    pattern: /^whsec_[A-Za-z0-9+/=]+$/,
    patternHint: 'Must be a webhook signing secret starting with whsec_',
  },

  /* -------------------------------- AI -------------------------------- */
  { key: 'AI_ENABLED', group: 'ai', type: 'boolean', secret: false },
  {
    key: 'AI_PROVIDER',
    group: 'ai',
    type: 'select',
    secret: false,
    options: ['claude', 'gemini', 'groq'],
  },
  { key: 'CLAUDE_MODEL', group: 'ai', type: 'text', secret: false },
  { key: 'AI_MODEL', group: 'ai', type: 'text', secret: false },
  { key: 'ANTHROPIC_API_KEY', group: 'ai', type: 'secret', secret: true, testable: true },
  { key: 'GEMINI_API_KEY', group: 'ai', type: 'secret', secret: true, testable: true },
  { key: 'GROQ_API_KEY', group: 'ai', type: 'secret', secret: true, testable: true },

  /* ------------------------------ Voice ------------------------------ */
  /*
   * Runtime-changeable for the same reason the model keys are: the person who
   * notices the interviewer is pausing too long is the operator watching a
   * call, not whoever can edit the .env and restart Passenger.
   */
  { key: 'DEEPGRAM_API_KEY', group: 'ai', type: 'secret', secret: true },
  { key: 'VOICE_LLM_MODEL', group: 'ai', type: 'text', secret: false },
  { key: 'VOICE_SPEAK_MODEL', group: 'ai', type: 'text', secret: false },

  /* ---------------------------- Job feeds ---------------------------- */
  /*
   * Metered job APIs for the career platform. The free public feeds need no
   * key (services/jobs/sources.js). JSearch is the lawful route to LinkedIn,
   * Indeed and Glassdoor postings — through Google for Jobs — so its key is
   * the single biggest lever on coverage outside Europe and North America.
   * Group 'ai' so they appear on an existing integrations page.
   */
  { key: 'JSEARCH_API_KEY', group: 'ai', type: 'secret', secret: true },
  { key: 'JSEARCH_API_HOST', group: 'ai', type: 'text', secret: false },
  { key: 'ADZUNA_APP_ID', group: 'ai', type: 'text', secret: false },
  { key: 'ADZUNA_APP_KEY', group: 'ai', type: 'secret', secret: true },
  { key: 'JOOBLE_API_KEY', group: 'ai', type: 'secret', secret: true },
  { key: 'JOBS_INGEST_ENABLED', group: 'ai', type: 'boolean', secret: false },

  /* ------------------------- Google Calendar -------------------------- */
  /*
   * The OAuth client the calendar integration exchanges codes with
   * (services/calendar/google.js). The secret is only ever sent to Google's
   * fixed token endpoint (https://oauth2.googleapis.com/token, hardcoded), so
   * there is no sibling URL setting that could redirect it — no host pin
   * needed. The client id is public; empty falls back to the web sign-in
   * client id from app_settings.
   */
  { key: 'GOOGLE_OAUTH_CLIENT_ID', group: 'ai', type: 'text', secret: false },
  { key: 'GOOGLE_OAUTH_CLIENT_SECRET', group: 'ai', type: 'secret', secret: true },

  /* ------------------------------- Mail ------------------------------- */
  /**
   * Outbound email. Only one message actually depends on it today — the
   * password reset — but that one message is the difference between "I forgot
   * my password" being recoverable and being the end of the account.
   *
   * `SMTP_PASS` is the mailbox password, so it is a secret like any other and
   * is write-only through the admin panel. The rest are plain configuration an
   * operator needs to be able to read back while debugging a delivery problem.
   */
  { key: 'SMTP_HOST', group: 'mail', type: 'text', secret: false },
  { key: 'SMTP_PORT', group: 'mail', type: 'text', secret: false },
  { key: 'SMTP_USER', group: 'mail', type: 'text', secret: false },
  { key: 'SMTP_PASS', group: 'mail', type: 'secret', secret: true, testable: true },
  { key: 'MAIL_FROM', group: 'mail', type: 'text', secret: false },

  /* ------------------------------- Push ------------------------------- */
  /**
   * The Firebase service account, base64-encoded JSON.
   *
   * Base64 because the private key is multi-line PEM and neither a `.env` line
   * nor a single-line form field can carry a newline. Encoding it makes it one
   * opaque token, which is also what stops an operator from pasting half of it.
   *
   * SECRET, and more dangerous than it looks: this key can push a notification
   * to every install, read the Realtime Database and mint custom auth tokens
   * for any user. It is write-only here like every other secret — no endpoint
   * returns it, and the panel shows only the last four characters.
   */
  { key: 'FIREBASE_SERVICE_ACCOUNT_B64', group: 'push', type: 'secret', secret: true, testable: true },
  { key: 'PUSH_ENABLED', group: 'push', type: 'boolean', secret: false },

  /* ----------------------------- reCAPTCHA ---------------------------- */
  /**
   * reCAPTCHA v3 on the public contact form — the one endpoint on the service
   * that writes without a session, and therefore the one a bot can reach.
   *
   * The SITE key is not a secret in any meaningful sense: it is printed into
   * the page for every visitor, and it is useless without the pair. It lives
   * here anyway so both halves are rotated from one place — a site key changed
   * in the HTML but not here would fail every verification with
   * `invalid-input-response`, which reads exactly like an outage.
   *
   * The SECRET key is a real secret and is write-only like the rest: it goes
   * to Google over the wire and appears in no response, no log line and no
   * page. Anyone holding it can mint valid verifications for this domain.
   *
   * RECAPTCHA_MIN_SCORE is deliberately configurable without a deploy. v3
   * returns a probability, not a verdict, and the right cut-off depends on
   * traffic you cannot know in advance. Google's own suggestion is 0.5; ours
   * starts there and can be lowered from the admin panel the moment a real
   * person is turned away, which is a far worse failure than a spam email.
   */
  { key: 'RECAPTCHA_SITE_KEY', group: 'security', type: 'text', secret: false },
  { key: 'RECAPTCHA_SECRET', group: 'security', type: 'secret', secret: true, testable: true },
  { key: 'RECAPTCHA_MIN_SCORE', group: 'security', type: 'text', secret: false },
];

const BY_KEY = new Map(CREDENTIALS.map((c) => [c.key, c]));

/** @returns {CredentialDef|undefined} */
export function credentialDef(key) {
  return BY_KEY.get(key);
}

export function isKnownCredential(key) {
  return BY_KEY.has(key);
}

/**
 * Turn a stored string into the shape the app expects, mirroring exactly what
 * config/env.js does for the same key. A DB override that produced a different
 * JS type than the env fallback would break callers in ways only visible in
 * production.
 */
export function coerce(type, raw) {
  if (raw === null || raw === undefined) return null;
  const s = String(raw);
  switch (type) {
    case 'boolean':
      return /^(true|1|yes|on)$/i.test(s.trim());
    case 'csv':
      return s.split(',').map((v) => v.trim()).filter(Boolean);
    default:
      return s;
  }
}

/**
 * Is `hostname` inside one of `domains` (the domain itself or a subdomain)?
 *
 * Compares labels, not substrings: `endsWith('easykash.net')` alone would also
 * accept `notreallyeasykash.net`, which is exactly the shape of a look-alike
 * host an exfiltration attempt would use.
 */
function hostMatches(hostname, domains) {
  const host = String(hostname || '').toLowerCase().replace(/\.$/, '');
  return domains.some((d) => {
    const domain = d.toLowerCase();
    return host === domain || host.endsWith(`.${domain}`);
  });
}

/**
 * Guard for the request path: re-checks a URL the app is about to send a
 * credential to against the registry pin. Kept here so the allow-list has one
 * definition and the check cannot drift from what PUT validates.
 *
 * @param {string} key    Registry key whose `allowedHosts` applies.
 * @param {string} url    The absolute URL about to be requested.
 * @returns {{ok: true} | {ok: false, reason: string}}
 */
export function checkOutboundUrl(key, url) {
  const def = credentialDef(key);
  if (!def?.allowedHosts?.length) return { ok: true };

  let u;
  try {
    u = new URL(String(url));
  } catch {
    return { ok: false, reason: 'not a valid URL' };
  }
  if (u.protocol !== 'https:') return { ok: false, reason: 'must use https' };
  if (u.username || u.password) return { ok: false, reason: 'must not embed credentials' };
  if (!hostMatches(u.hostname, def.allowedHosts)) {
    return { ok: false, reason: `host ${u.hostname} is not an allowed ${key} host` };
  }
  return { ok: true };
}

/**
 * Validate an incoming value for a key. Returns the canonical string to store.
 * @throws {Error} with a message safe to show an admin — it never contains the value.
 */
export function validateValue(def, value) {
  if (typeof value !== 'string') throw new Error('Value must be a string');
  const v = value.trim();
  if (!v) throw new Error('Value must not be empty');

  switch (def.type) {
    case 'boolean':
      if (!/^(true|false|1|0|yes|no|on|off)$/i.test(v)) throw new Error('Value must be a boolean');
      return /^(true|1|yes|on)$/i.test(v) ? 'true' : 'false';
    case 'select':
      if (!def.options?.includes(v)) throw new Error(`Value must be one of: ${def.options?.join(', ')}`);
      return v;
    case 'url': {
      let u;
      try {
        u = new URL(v);
      } catch {
        throw new Error('Value must be an http(s) URL');
      }
      if (u.protocol !== 'https:' && u.protocol !== 'http:') {
        throw new Error('Value must be an http(s) URL');
      }
      // A pinned URL is one the server sends a credential to, so the two ways
      // of getting the credential onto the wire in the clear are both refused:
      // an off-list host, and plain http to an on-list one.
      if (def.allowedHosts?.length) {
        if (u.username || u.password) throw new Error('URL must not contain a username or password');
        if (u.protocol !== 'https:') throw new Error('URL must use https');
        if (!hostMatches(u.hostname, def.allowedHosts)) {
          throw new Error(`Host must be ${def.allowedHosts.join(' or ')} (or a subdomain of it)`);
        }
      }
      return v.replace(/\/$/, '');
    }
    case 'path':
      if (!v.startsWith('/')) throw new Error('Path must start with /');
      // The path is concatenated onto a pinned base URL. `//host/...` would
      // parse as a new authority and move the request — and its Authorization
      // header — off the pinned host, so a leading `//` is not a valid path.
      if (v.startsWith('//')) throw new Error('Path must not start with //');
      if (!/^\/[A-Za-z0-9\-._~/%?=&:@+,;$!*'()[\]]*$/.test(v)) {
        throw new Error('Path contains characters that are not allowed');
      }
      return v;
    case 'csv':
      return v.split(',').map((x) => x.trim()).filter(Boolean).join(',');
    case 'secret':
      if (v.length < 8) throw new Error('Secret looks too short to be valid');
      if (/\s/.test(v)) throw new Error('Secret must not contain whitespace');
      if (def.pattern && !def.pattern.test(v)) throw new Error(def.patternHint);
      return v;
    case 'text':
    default:
      if (v.length > 500) throw new Error('Value is too long');
      return v;
  }
}
