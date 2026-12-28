import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { qk } from '../../lib/queryKeys';

export function useDesktopAdmin() {
  return useQuery({
    queryKey: qk.desktop.frame(),
    queryFn: async () => (await api.get<{ available: boolean; url: string | null }>('/admin/desktop')).data,
    staleTime: Infinity,
  });
}

export async function requestDesktopTicket(): Promise<string> {
  return (await api.post<{ ticket: string }>('/admin/desktop/ticket')).data.ticket;
}

/** Best effort: signing out here must never wait on the desktop server. */
export function signOutOfDesktop(token: string): void {
  // The token is passed in: by the time axios reads the stored one, the sign-out
  // that called this has already removed it.
  void api
    .post('/admin/desktop/sign-out', null, { headers: { Authorization: `Bearer ${token}` } })
    .catch(() => undefined);
}
