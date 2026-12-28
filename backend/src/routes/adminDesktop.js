/**
 * The part of the admin panel that spans both products: everyone's accounts in
 * one list, and the desktop app's own admin sections shown inside this panel.
 * Mounted under /api/admin. Super admins only, because the desktop side has no
 * lesser role to map a moderator to.
 */

import { Router } from 'express';
import { requireAdmin } from '../middleware/auth.js';
import { desktopAdminUrl, desktopConfigured, desktopFetch } from '../services/desktop.js';
import { allPeople, PRODUCTS, uses } from '../services/people.js';
import { logger } from '../utils/logger.js';
import { asyncHandler, HttpError } from '../utils/asyncHandler.js';

const router = Router();
const ACTIVE_MS = 30 * 86_400_000;

/** GET /people?q=&product=&page=&limit= — one row per person, newest first. */
router.get('/people', requireAdmin('super_admin'), asyncHandler(async (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
  const q = String(req.query.q || '').trim().toLowerCase();
  const product = PRODUCTS.includes(req.query.product) ? req.query.product : null;

  const { people, desktopAvailable, desktopStats } = await allPeople();
  const activeSince = Date.now() - ACTIVE_MS;
  const rows = people.filter((p) =>
    (!product || uses(p, product))
    && (!q || p.email.includes(q) || String(p.name || '').toLowerCase().includes(q)
      || Boolean(p.desktop?.email.includes(q))));

  res.json({
    people: rows.slice((page - 1) * limit, page * limit),
    page,
    limit,
    total: rows.length,
    // Of everyone, whatever the filter: the figures above the table.
    counts: {
      people: people.length,
      active30d: people.filter((p) => p.lastSeenAt && Date.parse(p.lastSeenAt) >= activeSince).length,
      ...Object.fromEntries(PRODUCTS.map((x) => [x, people.filter((p) => uses(p, x)).length])),
    },
    desktopAvailable,
    desktopStats,
  });
}));

/**
 * POST /desktop/ticket — a one-minute, one-use sign-in to the desktop app's
 * admin page for the admin making this call. That server issues it only for an
 * email on its own admin list, so this grants nobody anything new.
 */
router.post('/desktop/ticket', requireAdmin('super_admin'), asyncHandler(async (req, res) => {
  if (!desktopConfigured()) throw new HttpError(503, 'The desktop server is not set up', undefined, 'DESKTOP_UNAVAILABLE');
  let answer;
  let data = {};
  try {
    answer = await desktopFetch('admin/ticket', { email: req.admin.email });
    data = await answer.json().catch(() => ({}));
  } catch (err) {
    logger.warn('desktop ticket failed', { message: err.message });
    throw new HttpError(502, 'The desktop server did not answer', undefined, 'DESKTOP_UNREACHABLE');
  }
  if (answer.status === 403) {
    throw new HttpError(409, 'This email is not an admin of the desktop app', undefined, 'DESKTOP_NOT_ADMIN');
  }
  if (!answer.ok || !data.ticket) throw new HttpError(502, 'The desktop server did not answer', undefined, 'DESKTOP_UNREACHABLE');
  res.json({ ticket: data.ticket });
}));

/** GET /desktop — where the desktop app's admin page is, for the frame. */
router.get('/desktop', requireAdmin('super_admin'), (_req, res) => {
  res.json({ available: desktopConfigured(), url: desktopConfigured() ? desktopAdminUrl() : null });
});

/** POST /desktop/sign-out — signing out here also ends the sessions made there. */
router.post('/desktop/sign-out', requireAdmin('super_admin'), asyncHandler(async (req, res) => {
  if (desktopConfigured()) {
    await desktopFetch('admin/sign-out', { email: req.admin.email })
      .catch((err) => logger.warn('desktop sign-out failed', { message: err.message }));
  }
  res.json({ ok: true });
}));

export default router;
