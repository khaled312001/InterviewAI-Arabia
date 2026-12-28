/**
 * Calls to the desktop app's server.
 *
 * The desktop app keeps its own accounts there. Every call is server to server
 * and carries a shared secret; emails travel in the body, never in the URL.
 */

import { env } from '../config/env.js';

const base = () => env.MEETING_AI_API_URL.replace(/\/+$/, '');

export function desktopConfigured() {
  return Boolean(env.MEETING_AI_API_URL && env.MEETING_AI_INTERNAL_SECRET.length >= 32);
}

/** Where the desktop app's admin page is shown from inside this site's panel. */
export function desktopAdminUrl() {
  return `${env.MEETING_AI_ADMIN_URL.replace(/\/+$/, '') || base()}/admin?panel=1`;
}

/** The raw response, for a caller that reads meaning into the status. */
export function desktopFetch(path, body = {}) {
  return fetch(`${base()}/api/internal/${path}`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${env.MEETING_AI_INTERNAL_SECRET}`,
      'content-type': 'application/json',
      // The desktop server's CSRF gate wants its client header on every POST.
      'x-requested-with': 'RIC-Desktop',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(6000),
  });
}

/** One call, parsed. Throws when the desktop server does not answer it. */
export async function desktopCall(path, body) {
  const res = await desktopFetch(path, body);
  if (!res.ok) throw new Error(`desktop server ${res.status}`);
  return res.json();
}
