import { Router } from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';

import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { prisma } from '../db/prisma.js';
import { requireUser } from '../middleware/auth.js';
import { paymentLimiter } from '../middleware/rateLimit.js';
import { asyncHandler, HttpError } from '../utils/asyncHandler.js';
import {
  PURCHASABLE_CODES, purchasablePlan, planList, computeExpiry, cycleSecondsFor,
} from '../services/payments/plans.js';
import * as easykash from '../services/payments/easykash.js';
import * as stripe from '../services/payments/stripe.js';
import { mockToken, mockTokenValid } from '../services/payments/mockToken.js';
import { cfg } from '../services/secrets/store.js';
import {
  grantSeconds, clawbackSeconds, expireSubscriptionBucket, lockUser, CYCLE_MS, CFG,
} from '../services/billing/minutes.js';

const router = Router();

/**
 * The gateway new checkouts go through, or null when none is ready.
 *
 * Stripe first: it is the one that offers Google Pay and Apple Pay. A payment
 * already open stays with the gateway it was opened on — its row says which.
 */
function activeProvider() {
  if (stripe.isConfigured()) return 'stripe';
  if (easykash.isConfigured() || env.EASYKASH_MOCK) return 'easykash';
  return null;
}

/**
 * Is this request from the installed Android or iPhone app?
 *
 * React Native's HTTP stack announces itself as okhttp or CFNetwork; every
 * browser, on a phone or not, starts with "Mozilla/". Decided here and not in
 * the app so that the versions already installed obey it too. It guards a store
 * rule, not money: someone who fakes the header just gets to pay.
 */
function isNativeApp(req) {
  return !/^Mozilla\//.test(req.get('user-agent') || '');
}

function canBuy(req) {
  return !isNativeApp(req) || Boolean(cfg('PAYMENTS_IN_APP'));
}

/* -------------------------------------------------------------------------
 * GET /api/payments/config — what the paywall renders.
 *
 * Unauthenticated on purpose: the marketing site reads it too, so that the
 * landing page and the checkout can never advertise different numbers.
 * ---------------------------------------------------------------------- */

router.get('/config', asyncHandler(async (req, res) => {
  // The trial length belongs here even though it is not a plan: it is the
  // headline figure on the pricing page ("the first 10 minutes are free") and
  // it lives in app_settings, where an operator can change it — or zero it as
  // the anti-farming kill switch — without a deploy. Publishing it is what
  // stops the landing page from hardcoding a number that has since moved.
  const trialSeconds = CFG.trial();

  const provider = activeProvider();

  res.json({
    provider: provider ?? 'easykash',
    enabled: provider !== null && canBuy(req),
    // Only EasyKash needs a mobile number; asking everyone for an Egyptian one
    // would turn away the customers a card gateway is there to serve.
    phoneRequired: provider !== 'stripe',
    mock: env.EASYKASH_MOCK,
    currency: 'EGP',
    // Rounded DOWN, like every other minute figure shown to a user: promising
    // less than the balance holds errs in the user's favour.
    trial: { seconds: trialSeconds, minutes: Math.floor(trialSeconds / 60) },
    plans: planList(),
  });
}));

/* -------------------------------------------------------------------------
 * POST /api/payments/checkout
 *
 * Creates a `pending` Payment row FIRST, then asks the gateway for a hosted
 * checkout URL. Creating our own record up front is what makes the callback
 * verifiable: we know the reference, the exact amount, and the user, so a
 * forged callback cannot invent any of them.
 * ---------------------------------------------------------------------- */

const checkoutSchema = z.object({
  // PURCHASABLE_CODES, not every code that resolves: retired plans (yearly)
  // must be renderable in history and unbuyable everywhere else.
  plan: z.enum(PURCHASABLE_CODES),
  // EasyKash requires a mobile number. Collected here if we don't have one.
  phone: z.string().min(8).max(20).optional(),
});

router.post('/checkout', requireUser, paymentLimiter, asyncHandler(async (req, res) => {
  const { plan: planCode, phone } = checkoutSchema.parse(req.body);
  const plan = purchasablePlan(planCode);
  if (!plan) throw new HttpError(400, 'هذه الباقة لم تعد متاحة / That plan is no longer available');

  const provider = activeProvider();
  if (!provider || !canBuy(req)) {
    throw new HttpError(503, 'الدفع غير مفعّل حاليًا. تواصل مع الدعم / Payments are not enabled yet');
  }

  const user = await prisma.user.findUnique({ where: { id: req.userId } });
  if (!user) throw new HttpError(404, 'User not found');

  const mobile = easykash.normaliseEgyptianMobile(phone || user.phone);
  if (!mobile && provider !== 'stripe') {
    throw new HttpError(400, 'رقم الموبايل مطلوب لإتمام الدفع / A mobile number is required to pay', {
      field: 'phone',
    });
  }
  if (phone && mobile && phone !== user.phone) {
    await prisma.user.update({ where: { id: user.id }, data: { phone: mobile } });
  }

  // Unguessable, unique, and ours. Used as the join key on the callback.
  const reference = `iaa_${user.id}_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`;

  const payment = await prisma.payment.create({
    data: {
      userId: user.id,
      provider,
      reference,
      planCode: plan.code,
      amountCents: plan.amountCents,
      currency: 'EGP',
      status: 'pending',
    },
  });

  try {
    const site = env.APP_URL.replace(/\/$/, '');
    const returnUrl = `${site}/api/payments/return?reference=${encodeURIComponent(reference)}`;
    const customer = { name: user.name, email: user.email, phone: mobile };
    const { redirectUrl, providerRef, raw } = provider === 'stripe'
      ? await stripe.createPayment({
        reference,
        amountCents: plan.amountCents,
        currency: payment.currency,
        planLabel: `Interprova — ${plan.labelEn}`,
        customer,
        successUrl: returnUrl,
        cancelUrl: `${site}/checkout?plan=${encodeURIComponent(plan.code)}`,
      })
      : await easykash.createPayment({
        reference,
        amountEgp: plan.amountCents / 100,
        planLabel: `InterviewAI ${plan.labelEn}`,
        customer,
        redirectUrl: returnUrl,
      });

    await prisma.payment.update({
      where: { id: payment.id },
      data: { providerTxnId: providerRef, rawPayload: JSON.stringify(raw).slice(0, 60000) },
    });

    res.status(201).json({
      reference,
      redirectUrl,
      plan: {
        code: plan.code,
        kind: plan.kind,
        amountEgp: plan.amountCents / 100,
        // A pack has no `days` and a subscription has no `grantSeconds`;
        // sending both as null-or-value keeps one client shape for both.
        days: plan.days ?? null,
        minutes: plan.kind === 'pack' ? plan.grantSeconds / 60 : plan.cycleSeconds / 60,
      },
    });
  } catch (err) {
    await prisma.payment.update({
      where: { id: payment.id },
      data: { status: 'failed', failureReason: String(err.message).slice(0, 500) },
    });
    logger.error('Checkout failed', { reference, code: err.code, message: err.message });
    throw new HttpError(502, 'تعذّر بدء عملية الدفع. حاول مرة أخرى / Could not start the payment');
  }
}));

/* -------------------------------------------------------------------------
 * POST /api/payments/webhook — the only path that grants premium.
 * ---------------------------------------------------------------------- */

router.post('/webhook', asyncHandler(async (req, res) => {
  const body = req.body ?? {};

  // Always ACK quickly. Gateways retry on non-2xx, and retrying a request we
  // have already recorded just amplifies load; failures are recorded on the
  // WebhookEvent row for inspection instead.
  const ack = (extra = {}) => res.status(200).json({ ok: true, ...extra });

  if (!easykash.isConfigured() && !env.EASYKASH_MOCK) {
    logger.warn('EasyKash webhook received while gateway disabled');
    return ack({ ignored: true });
  }

  const parsed = easykash.parseCallback(body);

  // Idempotency: one row per (provider, external id). A replayed success
  // payload previously re-granted a month of premium and could silently undo
  // an admin refund.
  const externalId = String(
    parsed.providerTxnId ||
    crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex'),
  ).slice(0, 191);

  let event;
  try {
    event = await prisma.webhookEvent.create({
      data: { provider: 'easykash', externalId, payload: JSON.stringify(body).slice(0, 60000) },
    });
  } catch (e) {
    // Unique violation → already seen.
    if (e.code === 'P2002') {
      logger.info('Duplicate EasyKash webhook ignored', { externalId });
      return ack({ duplicate: true });
    }
    throw e;
  }

  const fail = async (reason) => {
    await prisma.webhookEvent.update({
      where: { id: event.id },
      data: { error: reason.slice(0, 500), processedAt: new Date() },
    });
    logger.warn('EasyKash webhook rejected', { externalId, reason });
    return ack({ accepted: false, reason });
  };

  // Signature. Mandatory whenever a secret is configured; refusing to verify
  // is not an option in production.
  if (easykash.canVerifyWebhooks()) {
    const sigHeader = cfg('EASYKASH_SIGNATURE_HEADER');
    const provided =
      (sigHeader && req.get(sigHeader)) ||
      body.signatureHash || body.signature || body.hmac;
    const check = easykash.verifySignature(body, provided);
    if (!check.valid) return fail(`invalid_signature:${check.reason || 'mismatch'}`);
  } else if (env.isProd && !env.EASYKASH_MOCK) {
    return fail('webhook_secret_not_configured');
  }

  if (!parsed.reference) return fail('missing_customer_reference');

  const payment = await prisma.payment.findUnique({
    where: { reference: String(parsed.reference) },
    include: { user: true },
  });
  if (!payment) return fail(`unknown_reference:${parsed.reference}`);

  // Amount check. Without it, a gateway misconfiguration (or a tampered hosted
  // page) could activate a 1199 EGP yearly plan for 1 EGP.
  if (Number.isFinite(parsed.amount)) {
    const paidCents = Math.round(parsed.amount * 100);
    if (paidCents < payment.amountCents) {
      await prisma.payment.update({
        where: { id: payment.id },
        data: {
          status: 'failed',
          failureReason: `underpaid: got ${paidCents}, expected ${payment.amountCents}`,
          rawPayload: JSON.stringify(body).slice(0, 60000),
        },
      });
      return fail(`amount_mismatch:${paidCents}<${payment.amountCents}`);
    }
  }
  if (parsed.currency && parsed.currency !== payment.currency) {
    return fail(`currency_mismatch:${parsed.currency}`);
  }

  if (parsed.isRefunded) {
    await handleRefund(payment, body);
    await prisma.webhookEvent.update({ where: { id: event.id }, data: { processedAt: new Date() } });
    return ack({ handled: 'refund' });
  }

  if (!parsed.isPaid) {
    await prisma.payment.update({
      where: { id: payment.id },
      data: {
        status: parsed.isFailed ? 'failed' : 'pending',
        method: parsed.method ?? undefined,
        failureReason: parsed.isFailed ? `gateway_status:${parsed.rawStatus}` : null,
        rawPayload: JSON.stringify(body).slice(0, 60000),
      },
    });
    await prisma.webhookEvent.update({ where: { id: event.id }, data: { processedAt: new Date() } });
    return ack({ handled: parsed.isFailed ? 'failed' : 'pending' });
  }

  // Already settled — nothing to do, and specifically do NOT re-extend.
  if (payment.status === 'paid') {
    await prisma.webhookEvent.update({ where: { id: event.id }, data: { processedAt: new Date() } });
    return ack({ handled: 'already_paid' });
  }

  const handled = await fulfil({ payment, parsed, body });
  await prisma.webhookEvent.update({ where: { id: event.id }, data: { processedAt: new Date() } });
  return ack({ handled });
}));

/* ------------------------------------------------------------------ *
 * Stripe
 * ------------------------------------------------------------------ */

/**
 * Ask Stripe about a pending payment and act on the answer.
 *
 * The single way a Stripe payment is settled, whoever noticed first: the
 * webhook, the customer's browser coming back, the status poll or the sweep.
 * They can overlap; fulfilment is safe to enter twice (see the row lock in
 * activateSubscription and the unique ledger key in grantPackMinutes).
 *
 * @returns {Promise<string>} the payment's status after the check
 */
async function settleStripePayment(payment) {
  if (payment.provider !== 'stripe' || payment.status !== 'pending') return payment.status;
  // Set when the session was created; without it there is nothing to look up.
  if (!payment.providerTxnId?.startsWith('cs_')) return payment.status;

  const session = await stripe.retrieveSession(payment.providerTxnId);

  if (session.isExpired) {
    await prisma.payment.updateMany({
      where: { id: payment.id, status: 'pending' },
      data: { status: 'expired', failureReason: 'checkout_expired' },
    });
    return 'expired';
  }
  if (!session.isPaid) return 'pending';

  // Paid, but not for what was sold. Not retried and not credited: someone has
  // to look at it, so it is stamped with the reason and logged.
  const problem = session.reference !== payment.reference ? 'reference_mismatch'
    : session.currency !== payment.currency ? `currency_mismatch:${session.currency}`
      : session.amountCents < payment.amountCents ? `amount_mismatch:${session.amountCents}<${payment.amountCents}`
        : env.isProd && !session.livemode ? 'test_mode_payment'
          : null;
  if (problem) {
    logger.error('Stripe payment does not match its checkout', { reference: payment.reference, problem });
    await prisma.payment.updateMany({
      where: { id: payment.id, status: 'pending' },
      data: { status: 'failed', failureReason: problem, rawPayload: JSON.stringify(session.raw) },
    });
    return 'failed';
  }

  await fulfil({ payment, parsed: session, body: session.raw });
  const settled = await prisma.payment.findUnique({ where: { id: payment.id }, select: { status: true } });
  return settled?.status ?? payment.status;
}

/** For the paths a customer is waiting on: an outage at Stripe is not an error here. */
async function trySettleStripe(payment) {
  try {
    return await settleStripePayment(payment);
  } catch (err) {
    logger.warn('Stripe payment check failed; the sweep will retry', {
      reference: payment.reference, message: err.message,
    });
    return payment.status;
  }
}

/**
 * Settle payments nobody came back for — the tab closed on Stripe's page, the
 * phone locked. A session lives two hours, so by three every one of them is
 * either paid or expired; the two-day window only covers a long outage.
 */
export async function sweepStripePayments({ limit = 50 } = {}) {
  if (!stripe.isConfigured()) return { stripeChecked: 0, stripeSettled: 0 };
  const now = Date.now();
  const pending = await prisma.payment.findMany({
    where: {
      provider: 'stripe',
      status: 'pending',
      createdAt: { gt: new Date(now - 48 * 3600_000), lt: new Date(now - 2 * 60_000) },
    },
    orderBy: { createdAt: 'desc' },
    take: limit,
  });
  let settled = 0;
  for (const payment of pending) {
    if (await trySettleStripe(payment) === 'paid') settled += 1;
  }
  return { stripeChecked: pending.length, stripeSettled: settled };
}

/**
 * Optional: makes crediting immediate when the browser never returns, and is
 * the only way a refund made in the Stripe dashboard reaches us by itself.
 *
 * The body supplies an id and nothing more. A non-2xx is returned when a check
 * could not be completed, because Stripe then delivers the event again.
 */
router.post('/stripe/webhook', asyncHandler(async (req, res) => {
  if (!stripe.isConfigured() || !stripe.canVerifyWebhooks()) return res.json({ ok: true, ignored: true });
  if (!stripe.verifySignature(req.rawBody, req.get('stripe-signature'))) {
    logger.warn('Stripe webhook rejected: bad signature');
    throw new HttpError(400, 'Invalid signature');
  }

  const type = String(req.body?.type || '');
  const object = req.body?.data?.object ?? {};

  if (type.startsWith('checkout.session.') && object.id) {
    const payment = await prisma.payment.findFirst({
      where: { provider: 'stripe', reference: String(object.client_reference_id || '') },
    });
    if (!payment) return res.json({ ok: true, handled: 'unknown_reference' });
    return res.json({ ok: true, handled: await settleStripePayment(payment) });
  }

  if (type === 'charge.refunded' && object.id) {
    const charge = await stripe.retrieveCharge(String(object.id));
    // A partial refund is a goodwill gesture, not a return of the product.
    if (!charge.fullyRefunded || !charge.paymentIntent) return res.json({ ok: true, handled: 'partial_refund' });
    const payment = await prisma.payment.findFirst({
      where: { provider: 'stripe', providerTxnId: charge.paymentIntent, status: 'paid' },
    });
    if (!payment) return res.json({ ok: true, handled: 'nothing_to_refund' });
    await handleRefund(payment, charge.raw);
    return res.json({ ok: true, handled: 'refund' });
  }

  res.json({ ok: true, ignored: true });
}));

/* ------------------------------------------------------------------ *
 * Fulfilment
 * ------------------------------------------------------------------ */

/**
 * Two product kinds, one payment path.
 *
 * `purchasablePlan()` — not `getPlan()` — so a replayed callback for a
 * checkout of a retired plan finds nothing to activate rather than quietly
 * resurrecting it.
 */
async function fulfil({ payment, parsed, body }) {
  const plan = purchasablePlan(payment.planCode);
  if (!plan) {
    await prisma.payment.update({
      where: { id: payment.id },
      data: {
        status: 'failed',
        failureReason: `plan_retired:${payment.planCode}`,
        rawPayload: JSON.stringify(body).slice(0, 60000),
      },
    });
    logger.warn('Paid callback for a non-purchasable plan', {
      reference: payment.reference, planCode: payment.planCode,
    });
    return 'plan_retired';
  }

  if (plan.kind === 'pack') {
    await grantPackMinutes({ payment, plan, parsed, body });
    return 'pack_credited';
  }
  await activateSubscription({ payment, plan, parsed, body });
  return 'activated';
}

/**
 * Credit a time pack.
 *
 * Idempotent twice over, because a gateway WILL deliver the same success event
 * more than once:
 *   - `payment.status === 'paid'` short-circuits in the webhook, and
 *   - `time_ledger.idempotency_key = 'payment:<id>'` is unique, and the ledger
 *     row is written BEFORE the counter moves, so a replay that slips past the
 *     first check aborts before crediting anything.
 *
 * Purchased seconds are PERPETUAL. They never expire, they stack without limit,
 * and that is the pack's entire proposition for the occasional user.
 */
async function grantPackMinutes({ payment, plan, parsed, body }) {
  const now = new Date();

  // ONE transaction, because the two halves fail in opposite directions.
  // Crediting the seconds and then marking the payment `paid` in a separate
  // statement leaves a window where a worker recycle strands the pair: the
  // customer HAS the minutes, but the Payment row is still `pending`, so
  // GET /payments/status/:reference keeps reporting failure and the checkout
  // screen tells them their 100 EGP did not go through. A gateway retry cannot
  // heal it either — the WebhookEvent unique index short-circuits the replay
  // before it reaches here — so the row would stay wrong until someone noticed
  // it in the payments grid, with revenue under-counted by a real sale.
  //
  // The double-credit direction was already safe (`payment:<id>` is a unique
  // ledger key); this closes the under-credit direction.
  const result = await prisma.$transaction(async (tx) => {
    // Same lock and re-check as activateSubscription: notices of one payment
    // arriving together queue here, and the later ones find it already done
    // instead of failing on the ledger key and reporting it as unpaid.
    await lockUser(tx, payment.userId);
    const fresh = await tx.payment.findUnique({ where: { id: payment.id }, select: { status: true } });
    if (fresh?.status === 'paid' || fresh?.status === 'refunded') return { granted: 0, duplicate: true };

    const granted = await grantSeconds({
      userId: payment.userId,
      seconds: plan.grantSeconds,
      kind: 'purchase',
      bucket: 'perpetual',
      paymentId: payment.id,
      idempotencyKey: `payment:${payment.id}`,
      note: `${plan.labelEn} (${plan.grantSeconds / 60} min)`,
      tx,
    });

    await tx.payment.update({
      where: { id: payment.id },
      data: {
        status: 'paid',
        paidAt: now,
        method: parsed?.method ?? undefined,
        providerTxnId: parsed?.providerTxnId ? String(parsed.providerTxnId) : payment.providerTxnId,
        rawPayload: JSON.stringify(body).slice(0, 60000),
      },
    });

    return granted;
  });

  logger.info('Time pack credited', {
    userId: payment.userId.toString(),
    plan: plan.code,
    reference: payment.reference,
    seconds: plan.grantSeconds,
    granted: result.granted,
    duplicate: Boolean(result.duplicate),
  });
}

async function activateSubscription({ payment, plan: known, parsed, body }) {
  const plan = known ?? purchasablePlan(payment.planCode);
  if (!plan) throw new HttpError(409, `Plan ${payment.planCode} is not purchasable`);
  const now = new Date();

  let activated = null;
  let expiresAt = null;

  await prisma.$transaction(async (tx) => {
    // The current expiry is read INSIDE the transaction, behind the same user
    // row lock every other balance mutation takes. Reading it outside made
    // computeExpiry lossy under concurrency: two genuine payments settling in
    // the same second (two references, so two Payment rows — neither the
    // WebhookEvent dedup nor the `status === 'paid'` guard sees them as
    // duplicates) both read the same expiry, both compute the same extension,
    // and the second upsert's `update: { expiresAt }` overwrites rather than
    // extends. The customer pays for two months and receives one. computeExpiry
    // exists precisely to stop a renewal destroying remaining time; serialising
    // the read with the write is what makes that guarantee hold.
    await lockUser(tx, payment.userId);

    // Two notices of ONE payment (the browser returning while the webhook
    // lands) reach here together. Whoever got the lock second must not extend
    // the expiry again.
    const fresh = await tx.payment.findUnique({ where: { id: payment.id }, select: { status: true } });
    if (fresh?.status === 'paid' || fresh?.status === 'refunded') return;

    const current = await tx.subscription.findFirst({
      where: { userId: payment.userId, status: 'active' },
      orderBy: { expiresAt: 'desc' },
    });
    expiresAt = computeExpiry({
      currentExpiresAt: current?.expiresAt ?? null,
      days: plan.days,
      now,
    });

    const subscription = await tx.subscription.upsert({
      where: { providerRef: payment.reference },
      create: {
        userId: payment.userId,
        provider: payment.provider,
        providerRef: payment.reference,
        planCode: plan.code,
        status: 'active',
        startedAt: now,
        expiresAt,
        rawPayload: JSON.stringify(body).slice(0, 60000),
      },
      update: { status: 'active', expiresAt },
    });

    await tx.payment.update({
      where: { id: payment.id },
      data: {
        status: 'paid',
        paidAt: now,
        method: parsed.method ?? undefined,
        providerTxnId: parsed.providerTxnId ? String(parsed.providerTxnId) : payment.providerTxnId,
        subscriptionId: subscription.id,
        rawPayload: JSON.stringify(body).slice(0, 60000),
      },
    });

    // Supersede any older active subscription so `status` resolution is
    // unambiguous and the expiry sweep can't downgrade a paying user.
    await tx.subscription.updateMany({
      where: { userId: payment.userId, status: 'active', id: { not: subscription.id } },
      data: { status: 'expired' },
    });

    await tx.user.update({
      where: { id: payment.userId },
      data: { plan: 'premium', premiumUntil: expiresAt },
    });

    activated = subscription;
  });

  // The first cycle's allowance, granted immediately so the subscriber has
  // minutes the moment they pay rather than whenever the hourly job next runs.
  // Cycle 0's idempotency key is the same one grantSubscriptionCycles() would
  // compute, so the two can never both credit it.
  if (activated) {
    await grantSeconds({
      userId: payment.userId,
      seconds: cycleSecondsFor(plan.code),
      kind: 'subscription_grant',
      bucket: 'subscription',
      subscriptionId: activated.id,
      paymentId: payment.id,
      idempotencyKey: `sub:${activated.id}:cycle:0`,
      expiresAt: new Date(Math.min(now.getTime() + CYCLE_MS, expiresAt.getTime())),
      note: `${plan.labelEn} cycle 0`,
    });
  }

  if (!activated) return;
  logger.info('Subscription activated', {
    userId: payment.userId.toString(),
    plan: plan.code,
    reference: payment.reference,
    expiresAt: expiresAt.toISOString(),
    amountCents: payment.amountCents,
  });
}

async function handleRefund(payment, body) {
  const now = new Date();
  const plan = purchasablePlan(payment.planCode);
  let covered = false;

  // A refunded pack takes its UNSPENT minutes back and nothing more. The
  // clamp is the whole point: minutes already spent are gone, and driving the
  // balance negative would bill the user's next purchase for this one. It
  // writes a negative ledger row rather than deleting the grant, so the audit
  // trail that justified the refund survives the refund.
  if (plan?.kind === 'pack') {
    const result = await clawbackSeconds({
      userId: payment.userId,
      seconds: plan.grantSeconds,
      kind: 'refund',
      paymentId: payment.id,
      idempotencyKey: `payment:${payment.id}:refund`,
      note: `refund of ${plan.labelEn}`,
    });
    logger.info('Pack refund reversed minutes', {
      reference: payment.reference, clawed: result.clawed, unrecovered: result.unrecovered,
    });
  }

  await prisma.$transaction(async (tx) => {
    await tx.payment.update({
      where: { id: payment.id },
      data: { status: 'refunded', refundedAt: now, rawPayload: JSON.stringify(body).slice(0, 60000) },
    });

    const sub = await tx.subscription.findUnique({ where: { providerRef: payment.reference } });
    if (sub) {
      await tx.subscription.update({
        where: { id: sub.id },
        data: { status: 'refunded', cancelledAt: now },
      });
    }

    // Only drop the user to free if no OTHER active subscription covers them.
    const stillCovered = await tx.subscription.findFirst({
      where: {
        userId: payment.userId,
        status: 'active',
        expiresAt: { gt: now },
        ...(sub ? { id: { not: sub.id } } : {}),
      },
      orderBy: { expiresAt: 'desc' },
    });

    await tx.user.update({
      where: { id: payment.userId },
      data: stillCovered
        ? { plan: 'premium', premiumUntil: stillCovered.expiresAt }
        : { plan: 'free', premiumUntil: null },
    });

    covered = Boolean(stillCovered);
  });

  // A refunded subscription's allowance goes with it. Left alone, the cycle
  // seconds would stay spendable until their own timestamp passed — up to
  // thirty days of minutes on a payment that was given back.
  if (plan?.kind === 'subscription' && !covered) {
    await expireSubscriptionBucket(payment.userId, `refund:${payment.reference}`);
  }

  logger.info('Payment refunded', { reference: payment.reference });
}

/* -------------------------------------------------------------------------
 * GET /api/payments/return — where the gateway sends the browser back.
 * ---------------------------------------------------------------------- */

router.get('/return', asyncHandler(async (req, res) => {
  const reference = String(req.query.reference || '');
  const payment = reference
    ? await prisma.payment.findUnique({ where: { reference } })
    : null;

  // The webhook is the source of truth and may not have landed yet, so the
  // client polls /subscriptions/status rather than trusting this redirect.
  // Stripe can be asked directly, so its customers usually land on the result.
  const status = payment ? await trySettleStripe(payment) : 'unknown';
  // /checkout, not /subscription. There has never been a page at /subscription
  // on this origin — the web app lives under /app and has no route by that name
  // — so every customer the gateway sent back landed on a 404 right after
  // paying. The public checkout page reads `payment` and `ref`, polls the
  // status endpoint below, and shows the result.
  const target = `${env.APP_URL.replace(/\/$/, '')}/checkout?payment=${encodeURIComponent(status)}&ref=${encodeURIComponent(reference)}`;
  res.redirect(302, target);
}));

/* -------------------------------------------------------------------------
 * GET /api/payments/status/:reference — client polls this after returning.
 * ---------------------------------------------------------------------- */

router.get('/status/:reference', requireUser, asyncHandler(async (req, res) => {
  const payment = await prisma.payment.findUnique({
    where: { reference: req.params.reference },
  });
  if (!payment || payment.userId !== req.userId) throw new HttpError(404, 'Payment not found');
  res.json({
    reference: payment.reference,
    status: await trySettleStripe(payment),
    planCode: payment.planCode,
    amountEgp: payment.amountCents / 100,
    paidAt: payment.paidAt,
  });
}));

/* -------------------------------------------------------------------------
 * Mock checkout — development only. Lets the whole payment→activation flow be
 * tested before credentials exist.
 *
 * TWO LOCKS, because this path calls the real fulfilment code and credits real
 * minutes:
 *
 * 1. env.js FORCES EASYKASH_MOCK OFF IN PRODUCTION, so this block cannot mount
 *    on a live deploy no matter what the .env file says. The brief asks for
 *    enabling payments to be a configuration change; that must not also mean
 *    that enabling a free minute minter is one.
 *
 * 2. An HMAC over the reference (services/payments/mockToken.js), issued only
 *    to the authenticated user whose checkout created it. `mock-complete`
 *    cannot carry requireUser — it is a browser form POST with no Authorization
 *    header — and a reference is not a secret: it is printed in the return
 *    URL's query string. Before this, POSTing a reference somebody else's
 *    browser had shown you completed their payment; POSTing your own in a loop
 *    minted 3 hours of interview time every checkout, 8 checkouts per 10
 *    minutes, for nothing.
 * ---------------------------------------------------------------------- */

if (env.EASYKASH_MOCK && !env.isProd) {
  /** Refuses anything that did not come from a checkout this user created. */
  const mockPaymentFor = async (reference, token) => {
    if (!mockTokenValid(reference, token)) {
      logger.warn('mock checkout rejected: bad or missing token', { reference });
      throw new HttpError(403, 'Invalid mock checkout token');
    }
    const payment = await prisma.payment.findUnique({ where: { reference } });
    if (!payment) throw new HttpError(404, 'Unknown reference');
    return payment;
  };

  router.get('/mock-checkout', asyncHandler(async (req, res) => {
    const reference = String(req.query.reference || '');
    const token = String(req.query.t || '');
    const payment = await mockPaymentFor(reference, token);

    res.type('html').send(`<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>محاكاة الدفع</title>
<style>
 body{font-family:system-ui,sans-serif;background:#0F172A;color:#fff;display:grid;place-items:center;min-height:100vh;margin:0}
 .c{background:#1E293B;padding:32px;border-radius:18px;max-width:420px;width:90%;text-align:center}
 h1{font-size:20px;margin:0 0 8px} p{color:#94A3B8;margin:0 0 24px;line-height:1.7}
 b{color:#FBBF24;font-size:24px}
 button{width:100%;padding:14px;border:0;border-radius:12px;font-size:16px;font-weight:700;cursor:pointer;margin-top:10px}
 .ok{background:#22C55E;color:#052e16}.no{background:#334155;color:#e2e8f0}
</style></head><body><div class="c">
<h1>وضع المحاكاة — لا يوجد دفع حقيقي</h1>
<p>الخطة: ${payment.planCode}<br><b>${(payment.amountCents / 100).toFixed(2)} ج.م</b></p>
<form method="POST" action="/api/payments/mock-complete">
  <input type="hidden" name="reference" value="${reference}">
  <input type="hidden" name="t" value="${mockToken(reference)}">
  <button class="ok" name="outcome" value="paid" type="submit">تأكيد الدفع بنجاح</button>
  <button class="no" name="outcome" value="failed" type="submit">محاكاة فشل الدفع</button>
</form></div></body></html>`);
  }));

  router.post('/mock-complete', paymentLimiter, asyncHandler(async (req, res) => {
    const reference = String(req.body.reference || '');
    const outcome = String(req.body.outcome || 'paid');
    const payment = await mockPaymentFor(reference, String(req.body.t || ''));

    if (outcome === 'paid' && payment.status !== 'paid') {
      // Same fulfilment branch as the real webhook, so the mock exercises the
      // pack-crediting path too rather than only the subscription one.
      await fulfil({
        payment,
        parsed: { method: 'mock', providerTxnId: `mock_${reference}` },
        body: { mock: true },
      });
    } else if (outcome !== 'paid') {
      await prisma.payment.update({
        where: { id: payment.id },
        data: { status: 'failed', failureReason: 'mock_failed' },
      });
    }
    res.redirect(302, `/api/payments/return?reference=${encodeURIComponent(reference)}`);
  }));
}

export default router;
