import { useCallback, useEffect, useRef, useState } from 'react';
import Box from '@mui/material/Box';
import Skeleton from '@mui/material/Skeleton';
import { useColorScheme } from '@mui/material/styles';
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';

import { ErrorState } from '../components/common/ErrorState';
import { requestDesktopTicket, useDesktopAdmin } from '../features/desktop/api';
import { DESKTOP_SECTIONS, desktopPath, type DesktopSection } from '../features/desktop/sections';
import { parseApiError } from '../lib/errors';
import { layout } from '../theme/tokens';

const TAG = 'interprova-admin';
const ANSWER_MS = 15_000;

/**
 * The desktop app's admin, one section at a time, in a frame.
 *
 * It runs on the desktop app's own server, which owns that data; the menu, the
 * sign-in and the colours come from here over postMessage (the other half is
 * lib/site-panel.ts in the desktop app's repo). Every message is checked
 * against the frame's own window and origin, and the sign-in ticket is sent to
 * that origin only.
 */
export function DesktopPage() {
  const { section: param } = useParams();
  const [search] = useSearchParams();
  const navigate = useNavigate();
  const { mode, systemMode } = useColorScheme();
  const theme = (mode === 'system' ? systemMode : mode) === 'dark' ? 'dark' : 'light';
  const adminQ = useDesktopAdmin();
  const url = adminQ.data?.url ?? null;

  const section = DESKTOP_SECTIONS.find((s) => s.key === param)?.key;
  const userId = search.get('user');

  const frame = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);
  const [silent, setSilent] = useState(false);
  const [attempt, setAttempt] = useState(0);

  const send = useCallback(
    (message: Record<string, unknown>) => {
      if (url) frame.current?.contentWindow?.postMessage({ tag: TAG, ...message }, new URL(url).origin);
    },
    [url],
  );

  // What the frame is showing, so its own navigation is not echoed back to it.
  const shown = useRef<string | null>(null);
  const latest = useRef({ section, userId, theme });
  latest.current = { section, userId, theme };

  useEffect(() => {
    if (!url) return undefined;
    const origin = new URL(url).origin;
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== origin || e.source !== frame.current?.contentWindow) return;
      const data = e.data as { tag?: string; type?: string; section?: string } | null;
      if (data?.tag !== TAG) return;
      if (data.type === 'ready') {
        const now = latest.current;
        shown.current = `${now.section}:${now.userId ?? ''}`;
        send({ type: 'init', lang: 'ar', theme: now.theme, section: now.section, userId: now.userId });
        setReady(true);
        setSilent(false);
      } else if (data.type === 'need-ticket') {
        requestDesktopTicket()
          .then((ticket) => send({ type: 'ticket', ticket }))
          .catch((err: unknown) => send({ type: 'ticket', error: parseApiError(err).messageAr }));
      } else if (data.type === 'section') {
        const next = DESKTOP_SECTIONS.find((s) => s.key === data.section)?.key;
        if (!next) return;
        shown.current = `${next}:`;
        navigate(desktopPath(next));
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [url, send, navigate]);

  useEffect(() => {
    if (ready) send({ type: 'theme', theme });
  }, [ready, send, theme]);

  useEffect(() => {
    const wanted = `${section}:${userId ?? ''}`;
    if (!ready || shown.current === wanted) return;
    shown.current = wanted;
    send({ type: 'section', section, userId });
  }, [ready, send, section, userId]);

  useEffect(() => {
    if (!url || ready) return undefined;
    const timer = setTimeout(() => setSilent(true), ANSWER_MS);
    return () => clearTimeout(timer);
  }, [url, ready, attempt]);

  if (!section) return <Navigate to={desktopPath('users' as DesktopSection)} replace />;
  if (adminQ.isError) {
    return <ErrorState error={adminQ.error} variant="page" onRetry={() => void adminQ.refetch()} />;
  }
  if (adminQ.data && !adminQ.data.available) {
    return (
      <ErrorState
        variant="page"
        title="سيرفر برنامج ويندوز وماك غير مضبوط"
        description="أضف عنوانه وكلمة السر المشتركة في إعدادات الخادم."
      />
    );
  }
  if (silent && !ready) {
    return (
      <ErrorState
        variant="page"
        title="سيرفر برنامج ويندوز وماك لا يرد"
        description="حاول مرة أخرى بعد دقيقة. باقي اللوحة يعمل كالمعتاد."
        onRetry={() => {
          setSilent(false);
          setAttempt((n) => n + 1);
        }}
      />
    );
  }

  return (
    <Box
      sx={{
        position: 'relative',
        // The frame scrolls inside itself, so it takes exactly the space under
        // the header and gives back most of the page's bottom padding.
        height: {
          xs: `calc(100dvh - ${layout.headerHeightXs + 32}px)`,
          md: `calc(100dvh - ${layout.headerHeight + 40}px)`,
        },
        mb: { xs: -6, md: -6 },
      }}
    >
      {!ready && <Skeleton variant="rounded" sx={{ position: 'absolute', inset: 0, height: '100%' }} />}
      {url && (
        <Box
          component="iframe"
          key={attempt}
          ref={frame}
          src={url}
          title={DESKTOP_SECTIONS.find((s) => s.key === section)?.labelAr}
          allow="clipboard-write"
          sx={{ width: '100%', height: '100%', border: 0, display: 'block', visibility: ready ? 'visible' : 'hidden' }}
        />
      )}
    </Box>
  );
}
