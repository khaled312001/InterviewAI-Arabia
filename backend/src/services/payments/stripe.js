/**
 * Stripe Checkout adapter — cards, Google Pay and Apple Pay.
 *
 * WHY HOSTED CHECKOUT. The customer pays on Stripe's own page, so no card
 * number or wallet token ever reaches this server, and Google Pay / Apple Pay
 * need no code here: Stripe shows each wallet on the devices that support it,
 * as long as it is switched on in the Stripe dashboard (Settings → Payment
 * methods). The website, the web app and the phone apps all open the same URL.
 *
 * THE RULE THIS FILE KEEPS: nothing Stripe-shaped that arrives from outside is
 * believed. Neither the browser coming back nor a webhook body credits an
 * account. Both are only a hint to go and ASK — `retrieveSession()` reads the
 * session from api.stripe.com with our secret key, and that answer decides.
 * This is also why the webhook is optional: the return trip, the status poll
 * and a sweep every few minutes (services/cron.js) each ask the same question.
 *
 * Called over plain fetch, like easykash.js, so the shared host needs no extra
 * package. The API host is a constant and not a setting: the secret key goes
 * out with every request, and a configurable host is a way to collect it.
 */

import crypto from 'node:crypto';
import { env } from '../../config/env.js';
import { cfg } from '../secrets/store.js';
import { logger } from '../../utils/logger.js';

const API = 'https://api.stripe.com/v1';
const TIMEOUT_MS = 20_000;
/** How old a signed webhook may be. Stripe's own libraries use five minutes. */
const SIGNATURE_TOLERANCE_S = 300;
/** Stripe allows 30 minutes to 24 hours. Two is ample and leaves few open links. */
const SESSION_TTL_S = 2 * 60 * 60;

/**
 * On, and holding a key this environment may use.
 *
 * A TEST key is refused in production: with one, Stripe accepts the published
 * 4242… card, reports the session `paid`, and real minutes would be credited
 * for nothing.
 */
export function isConfigured() {
  const key = String(cfg('STRIPE_SECRET_KEY') || '');
  if (!cfg('STRIPE_ENABLED') || !/^(sk|rk)_(live|test)_/.test(key)) return false;
  return !env.isProd || /^(sk|rk)_live_/.test(key);
}

async function request(method, path, params) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const { idempotencyKey, ...fields } = params ?? {};
    const res = await fetch(`${API}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${cfg('STRIPE_SECRET_KEY')}`,
        ...(method === 'POST' ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
      },
      body: method === 'POST' ? new URLSearchParams(fields).toString() : undefined,
      signal: controller.signal,
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      // Code and type only. Stripe's message for a bad key quotes part of it.
      const err = new Error(`Stripe HTTP ${res.status} ${data?.error?.code || data?.error?.type || ''}`.trim());
      err.code = 'GATEWAY_ERROR';
      err.status = res.status;
      logger.error('Stripe request failed', {
        method, path: path.split('/').slice(0, 3).join('/'), status: res.status,
        code: data?.error?.code, type: data?.error?.type, param: data?.error?.param,
      });
      throw err;
    }
    return data;
  } catch (err) {
    if (err.name === 'AbortError') {
      const e = new Error('Stripe request timed out');
      e.code = 'GATEWAY_TIMEOUT';
      throw e;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Open a hosted checkout for one plan.
 *
 * Always a ONE-OFF payment, for subscriptions too. The site promises "no
 * auto-renewal and no recurring charge", and a renewal is a new purchase that
 * extends the expiry (plans.js: computeExpiry), so nothing here may recur.
 */
export async function createPayment({
  reference, amountCents, currency, planLabel, customer, successUrl, cancelUrl,
}) {
  if (!isConfigured()) {
    const err = new Error('Stripe is not configured');
    err.code = 'GATEWAY_NOT_CONFIGURED';
    throw err;
  }

  const session = await request('POST', '/checkout/sessions', {
    // The reference is unique per attempt, so a retried POST cannot open two.
    idempotencyKey: `checkout:${reference}`,
    mode: 'payment',
    'line_items[0][quantity]': '1',
    'line_items[0][price_data][currency]': currency.toLowerCase(),
    'line_items[0][price_data][unit_amount]': String(amountCents),
    'line_items[0][price_data][product_data][name]': planLabel,
    client_reference_id: reference,
    'metadata[reference]': reference,
    'payment_intent_data[metadata][reference]': reference,
    ...(customer.email ? { customer_email: customer.email } : {}),
    success_url: successUrl,
    cancel_url: cancelUrl,
    expires_at: String(Math.floor(Date.now() / 1000) + SESSION_TTL_S),
    // The price on our page is the price on the statement. Left on, Stripe may
    // quote another currency with a conversion fee added.
    'adaptive_pricing[enabled]': 'false',
  });

  if (!session?.url) {
    const err = new Error('Stripe did not return a payment URL');
    err.code = 'GATEWAY_ERROR';
    throw err;
  }
  return { redirectUrl: session.url, providerRef: session.id, raw: summary(session) };
}

/** What is worth keeping of a session. The full object carries customer details. */
function summary(s) {
  return {
    id: s.id,
    status: s.status,
    payment_status: s.payment_status,
    amount_total: s.amount_total,
    currency: s.currency,
    payment_intent: typeof s.payment_intent === 'object' ? s.payment_intent?.id ?? null : s.payment_intent,
    livemode: s.livemode,
  };
}

/** The session as Stripe has it now — the only thing allowed to settle a payment. */
export async function retrieveSession(sessionId) {
  const s = await request('GET', `/checkout/sessions/${encodeURIComponent(sessionId)}`);
  return {
    reference: s.client_reference_id ?? s.metadata?.reference ?? null,
    providerTxnId: summary(s).payment_intent || s.id,
    amountCents: s.amount_total,
    currency: String(s.currency || '').toUpperCase(),
    method: 'stripe',
    isPaid: s.payment_status === 'paid',
    // `complete` and unpaid is a delayed method still clearing: keep waiting.
    isExpired: s.status === 'expired' && s.payment_status !== 'paid',
    livemode: Boolean(s.livemode),
    raw: summary(s),
  };
}

/** A charge as Stripe has it now, for refunds. */
export async function retrieveCharge(chargeId) {
  const c = await request('GET', `/charges/${encodeURIComponent(chargeId)}`);
  return {
    paymentIntent: typeof c.payment_intent === 'object' ? c.payment_intent?.id : c.payment_intent,
    // True only when ALL of it went back; a partial refund leaves it false.
    fullyRefunded: Boolean(c.refunded),
    raw: { id: c.id, refunded: c.refunded, amount: c.amount, amount_refunded: c.amount_refunded },
  };
}

/** True when a signing secret is stored and callbacks can be checked locally. */
export function canVerifyWebhooks() {
  return Boolean(cfg('STRIPE_WEBHOOK_SECRET'));
}

/**
 * Stripe-Signature: `t=<unix>,v1=<hex>[,v1=<hex>…]`, HMAC-SHA256 over
 * `<t>.<raw body>`. Several v1 values appear while a secret is being rolled;
 * one valid value is enough.
 */
export function verifySignature(rawBody, header, now = Date.now()) {
  if (!rawBody || !header) return false;
  const parts = String(header).split(',').map((p) => p.trim().split('='));
  const t = Number(parts.find(([k]) => k === 't')?.[1]);
  if (!Number.isFinite(t) || Math.abs(now / 1000 - t) > SIGNATURE_TOLERANCE_S) return false;

  const expected = crypto
    .createHmac('sha256', cfg('STRIPE_WEBHOOK_SECRET'))
    .update(`${t}.`)
    .update(rawBody)
    .digest();

  return parts
    .filter(([k, v]) => k === 'v1' && /^[0-9a-f]{64}$/i.test(v || ''))
    .some(([, v]) => crypto.timingSafeEqual(expected, Buffer.from(v, 'hex')));
}
