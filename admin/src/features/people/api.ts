import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { qk } from '../../lib/queryKeys';

export type Platform = 'windows' | 'mac' | 'android' | 'ios';
export type Product = 'site' | 'desktop' | Platform;

export const PLATFORM_LABEL: Record<Platform, string> = {
  windows: 'ويندوز',
  mac: 'ماك',
  android: 'أندرويد',
  ios: 'آيفون',
};

/** The desktop app's own account, as its server reports it. */
export interface DesktopAccount {
  id: string;
  name: string | null;
  email: string;
  approved: boolean;
  banned: boolean;
  platforms: Platform[];
  appVersion: string | null;
  subscription: {
    planLabel: string;
    state: 'active' | 'exhausted' | 'expired' | 'cancelled';
    answersLeft: number;
    answersTotal: number;
    endsAt: string;
  } | null;
}

/** One person: a site account, a desktop account, or both under one email. */
export interface Person {
  id: string;
  email: string;
  name: string | null;
  siteId: string | null;
  siteDisabled: boolean;
  desktop: DesktopAccount | null;
  platforms: Platform[];
  createdAt: string | null;
  lastSeenAt: string | null;
}

export interface PeopleResponse {
  people: Person[];
  page: number;
  limit: number;
  total: number;
  counts: Record<Product | 'people' | 'active30d', number>;
  /** false ⇒ the desktop accounts could not be read; their counts are not real zeros. */
  desktopAvailable: boolean;
  desktopStats: { accounts: number; questions24h: number; liveNow: number; unreadSupport: number } | null;
}

export interface PeopleParams {
  page: number;
  limit: number;
  q?: string;
  product?: Product | '';
}

export function usePeople(params: PeopleParams, { enabled = true } = {}) {
  return useQuery({
    queryKey: qk.people.list(params),
    queryFn: async () =>
      (
        await api.get<PeopleResponse>('/admin/people', {
          params: { ...params, q: params.q || undefined, product: params.product || undefined },
        })
      ).data,
    placeholderData: keepPreviousData,
    enabled,
  });
}

/** The figures alone, for the dashboard and the support badge. */
export function usePeopleCounts(enabled: boolean) {
  return usePeople({ page: 1, limit: 1 }, { enabled });
}
