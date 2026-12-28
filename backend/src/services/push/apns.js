/**
 * Apple Push Notification service, over HTTP/2.
 *
 * The iPhone app registers with the address Apple gave it
 * (`getDevicePushTokenAsync()` returns the raw APNs token on iOS), and FCM
 * cannot send to one: it answers INVALID_ARGUMENT, which fcm.js rightly reads
 * as "dead", so every iPhone was retired by the first notification addressed to
 * it. Apple addresses therefore go to Apple. `fcm.js:send()` tells the two
 * apart by shape and hands them here; nothing above it needs to know.
 *
 * Auth is a provider token: an ES256 JWT signed with the team's .p8 key. Apple
 * wants it reused (more than one new token per 20 minutes is refused with
 * TooManyProviderTokenUpdates) and refuses one older than an hour.
 *
 * Node's `fetch` does not speak HTTP/2 and Apple accepts nothing else, hence
 * `node:http2`. One connection is kept for the length of a broadcast and closed
 * when it goes idle.
 */

import crypto from 'node:crypto';
import http2 from 'node:http2';

import { env } from '../../config/env.js';
import { logger } from '../../utils/logger.js';

const REQUEST_TIMEOUT_MS = 10_000;
const IDLE_MS = 30_000;
const JWT_REUSE_MS = 50 * 60_000;

/**
 * Reasons that disown the ADDRESS. Everything else — a wrong key, a wrong
 * topic, a throttle — is a fault on our side, and retiring devices for it would
 * silence every iPhone at once.
 */
const DEAD_REASONS = new Set(['BadDeviceToken', 'Unregistered', 'ExpiredToken']);

/** APNs tokens are bare hex. An FCM token always contains a colon. */
export const isApnsToken = (token) => /^[0-9a-f]{64,200}$/i.test(String(token ?? ''));

let warned = false;

function credentials() {
  if (!env.APNS_KEY_B64 || !env.APNS_KEY_ID || !env.APNS_TEAM_ID) return null;
  try {
    const key = crypto.createPrivateKey(Buffer.from(env.APNS_KEY_B64, 'base64').toString('utf8'));
    return { key, keyId: env.APNS_KEY_ID, teamId: env.APNS_TEAM_ID };
  } catch {
    // The error is not logged: it can quote the input, and the input is a key.
    if (!warned) logger.warn('APNS_KEY_B64 is set but is not a base64 .p8 key');
    warned = true;
    return null;
  }
}

export function isConfigured() {
  return credentials() !== null;
}

let cachedJwt = null; // { value, issuedAt }

function providerToken() {
  if (cachedJwt && Date.now() - cachedJwt.issuedAt < JWT_REUSE_MS) return cachedJwt.value;
  const { key, keyId, teamId } = credentials();
  const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const issuedAt = Date.now();
  const unsigned = `${part({ alg: 'ES256', kid: keyId })}.${part({ iss: teamId, iat: Math.floor(issuedAt / 1000) })}`;
  const signature = crypto.sign('sha256', Buffer.from(unsigned), { key, dsaEncoding: 'ieee-p1363' });
  cachedJwt = { value: `${unsigned}.${signature.toString('base64url')}`, issuedAt };
  return cachedJwt.value;
}

let session = null;

function connection() {
  if (session && !session.closed && !session.destroyed) return session;
  const s = http2.connect(env.APNS_URL);
  // Without a listener a dropped connection is an uncaught exception. The
  // requests riding on it report their own failure.
  s.on('error', (err) => logger.warn('[push] APNs connection error', { message: err.message }));
  s.on('goaway', () => s.close());
  s.on('close', () => { if (session === s) session = null; });
  s.setTimeout(IDLE_MS, () => s.close());
  s.unref();
  session = s;
  return s;
}

/**
 * `aps` is what iOS shows. The app's own fields go under `body`, because that is
 * the key expo-notifications reads `content.data` from on a remote notification
 * — anywhere else, the tap opens the app but never the right screen.
 */
export function payloadFrom({ notification, data }) {
  return {
    aps: { alert: { title: notification.title, body: notification.body }, sound: 'default' },
    body: data ?? {},
  };
}

/**
 * Send one message, built by fcm.js:buildMessage(), to one iPhone.
 * Same result shape as fcm.js:send(), and like it never throws.
 */
export function send(token, message) {
  if (!isConfigured()) {
    return Promise.resolve({ ok: false, dead: false, code: 'NOT_CONFIGURED', detail: 'no APNs key' });
  }

  return new Promise((resolve) => {
    let settled = false;
    const done = (result) => { if (!settled) { settled = true; resolve(result); } };
    const failed = (code, detail) => done({ ok: false, dead: false, code, detail });

    try {
      const req = connection().request({
        ':method': 'POST',
        ':path': `/3/device/${token}`,
        authorization: `bearer ${providerToken()}`,
        'apns-topic': env.APNS_TOPIC,
        'apns-push-type': 'alert',
        'apns-priority': '10',
        'content-type': 'application/json',
      });

      let status = 0;
      let text = '';
      req.setEncoding('utf8');
      req.setTimeout(REQUEST_TIMEOUT_MS, () => {
        failed('TIMEOUT', `no answer in ${REQUEST_TIMEOUT_MS}ms`);
        req.close(http2.constants.NGHTTP2_CANCEL);
        // A connection that swallowed one request will swallow the next.
        session?.destroy();
      });
      req.on('response', (headers) => { status = headers[':status']; });
      req.on('data', (chunk) => { text += chunk; });
      req.on('error', (err) => failed('HTTP_0', err.message));
      req.on('close', () => failed('HTTP_0', 'connection closed before an answer'));
      req.on('end', () => {
        if (status === 200) return done({ ok: true });
        if (!status) return failed('HTTP_0', 'connection closed before an answer');
        let reason = `HTTP_${status}`;
        try { reason = JSON.parse(text).reason || reason; } catch { /* no body: keep the status */ }
        // An expired or refused provider token must not be reused for 50 minutes.
        if (status === 403) cachedJwt = null;
        return done({ ok: false, dead: DEAD_REASONS.has(reason), code: reason, detail: `HTTP ${status}` });
      });
      req.end(JSON.stringify(payloadFrom(message)));
    } catch (err) {
      failed('HTTP_0', err.message);
    }
  });
}
