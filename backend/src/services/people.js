/**
 * Everyone with an account, on any product, as one list.
 *
 * The website and the phone apps share one account (`users`); the desktop app
 * has its own accounts on its own server. The two are joined by email, or by
 * the link a customer made themselves (`desktop_links`) when the emails differ.
 *
 * What a person uses is only ever reported from evidence:
 *   windows / mac   — the desktop app itself has called its server from there
 *   android / ios   — the phone app registered there for notifications, so a
 *                     phone whose owner refused them is not counted
 */

import { query } from '../db/mysql.js';
import { logger } from '../utils/logger.js';
import { desktopCall, desktopConfigured } from './desktop.js';

export const PLATFORMS = ['windows', 'mac', 'android', 'ios'];
export const PRODUCTS = ['site', 'desktop', ...PLATFORMS];

const CACHE_MS = 30_000;
let cache = null; // { at, value }

/** The desktop side, or null when its server is not set up or not answering. */
export async function desktopSummary() {
  if (!desktopConfigured()) return null;
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.value;
  try {
    const value = await desktopCall('admin/summary');
    cache = { at: Date.now(), value };
    return value;
  } catch (err) {
    logger.warn('desktop summary failed', { message: err.message });
    return null;
  }
}

const time = (v) => { const t = v ? new Date(v).getTime() : 0; return Number.isNaN(t) ? 0 : t; };
const iso = (t) => (t ? new Date(t).toISOString() : null);

/** Pure, so the joining rules can be tested without either database. */
export function mergePeople({ users, devices, links, desktopAccounts }) {
  const phones = new Map(); // user id -> { android?: lastSeen, ios?: lastSeen }
  for (const d of devices) {
    const id = String(d.userId);
    const platform = d.platform === 'ios' ? 'ios' : 'android';
    const mine = phones.get(id) ?? {};
    mine[platform] = Math.max(mine[platform] ?? 0, time(d.lastSeenAt));
    phones.set(id, mine);
  }

  const desktopByEmail = new Map(desktopAccounts.map((a) => [a.email.toLowerCase(), a]));
  const linked = new Map(links.map((l) => [String(l.userId), String(l.desktopEmail).toLowerCase()]));
  // An address someone linked with its password belongs to them, not to a
  // site account that merely carries the same email.
  const claimed = new Map([...linked].map(([userId, email]) => [email, userId]));

  const people = [];
  const placed = new Set();
  for (const u of users) {
    const id = String(u.id);
    const email = String(u.email).toLowerCase();
    const wanted = linked.get(id) ?? (claimed.has(email) ? null : email);
    const desktop = wanted ? desktopByEmail.get(wanted) ?? null : null;
    if (desktop) placed.add(desktop.id);
    const mine = phones.get(id) ?? {};
    people.push({
      id: `site-${id}`,
      email,
      name: u.name,
      siteId: id,
      siteDisabled: Boolean(u.isDisabled),
      desktop,
      platforms: PLATFORMS.filter((p) => p in mine || desktop?.platforms.includes(p)),
      createdAt: iso(Math.min(time(u.createdAt), time(desktop?.createdAt) || Infinity)),
      lastSeenAt: iso(Math.max(time(u.lastLoginAt), time(desktop?.lastSeenAt), ...Object.values(mine), 0)),
    });
  }
  for (const a of desktopAccounts) {
    if (placed.has(a.id)) continue;
    people.push({
      id: `desktop-${a.id}`,
      email: a.email.toLowerCase(),
      name: a.name,
      siteId: null,
      siteDisabled: false,
      desktop: a,
      platforms: PLATFORMS.filter((p) => a.platforms.includes(p)),
      createdAt: iso(time(a.createdAt)),
      lastSeenAt: iso(time(a.lastSeenAt)),
    });
  }
  return people.sort((a, b) => time(b.createdAt) - time(a.createdAt));
}

export function uses(person, product) {
  if (product === 'site') return person.siteId !== null;
  if (product === 'desktop') return person.desktop !== null;
  return person.platforms.includes(product);
}

/** `desktopAvailable: false` means the desktop accounts are missing, not zero. */
export async function allPeople() {
  const [users, devices, links, desktop] = await Promise.all([
    // A deleted account stays as an anonymous row for its payment records.
    query(
      `SELECT id, email, name, is_disabled AS isDisabled, last_login_at AS lastLoginAt, created_at AS createdAt
       FROM users WHERE email NOT LIKE 'deleted-%@deleted.interprova.app'`,
    ),
    query(
      `SELECT user_id AS userId, platform, MAX(last_seen_at) AS lastSeenAt
       FROM device_tokens WHERE user_id IS NOT NULL GROUP BY user_id, platform`,
    ),
    query('SELECT user_id AS userId, desktop_email AS desktopEmail FROM desktop_links'),
    desktopSummary(),
  ]);
  const people = mergePeople({ users, devices, links, desktopAccounts: desktop?.accounts ?? [] });
  return { people, desktopAvailable: Boolean(desktop), desktopStats: desktop?.stats ?? null };
}
