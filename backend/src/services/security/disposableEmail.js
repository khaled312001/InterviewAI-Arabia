/**
 * Reject sign-ups from throwaway / disposable email providers.
 *
 * The register endpoint is already rate limited per IP and enforces one account
 * per canonical email, but a temp-mail inbox gives an abuser an endless supply
 * of "unique" addresses that still receive the verification link. Blocking the
 * well-known disposable domains removes that supply without touching anyone who
 * signs up with a real mailbox (gmail / outlook / company / university pass).
 *
 * Conservative on purpose: a missed temp-mail domain is a nuisance, but blocking
 * a real provider locks out real users, so only domains whose sole purpose is
 * disposable mail are listed. Matched on the exact host and any subdomain.
 */

const DISPOSABLE_DOMAINS = new Set([
  'mailinator.com','guerrillamail.com','guerrillamail.net','sharklasers.com',
  'grr.la','guerrillamailblock.com','10minutemail.com','10minutemail.net',
  'temp-mail.org','tempmail.com','tempmailo.com','tempr.email','tempmail.plus',
  'throwawaymail.com','yopmail.com','yopmail.net','getnada.com','nada.email',
  'dispostable.com','maildrop.cc','maildrop.cc','trashmail.com','trashmail.de',
  'fakeinbox.com','mohmal.com','emailondeck.com','moakt.com','mintemail.com',
  'spamgourmet.com','mailnesia.com','tempinbox.com','discard.email',
  'mail-temp.com','tmpmail.org','tmpmail.net','mailcatch.com','inboxkitten.com',
  'burnermail.io','33mail.com','spam4.me','anonbox.net','cloudtestlabaccounts.com',
]);

/** @param {string} email @returns {boolean} */
export function isDisposableEmail(email) {
  if (typeof email !== 'string') return false;
  const at = email.lastIndexOf('@');
  if (at < 0) return false;
  const host = email.slice(at + 1).trim().toLowerCase().replace(/\.$/, '');
  if (!host) return false;
  if (DISPOSABLE_DOMAINS.has(host)) return true;
  for (const d of DISPOSABLE_DOMAINS) {
    if (host.endsWith('.' + d)) return true;
  }
  return false;
}
