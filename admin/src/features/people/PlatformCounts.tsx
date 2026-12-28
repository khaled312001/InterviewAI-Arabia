import Alert from '@mui/material/Alert';
import Grid from '@mui/material/Grid2';
import AndroidRounded from '@mui/icons-material/AndroidRounded';
import AppleIcon from '@mui/icons-material/Apple';
import GroupsRounded from '@mui/icons-material/GroupsRounded';
import LaptopMacRounded from '@mui/icons-material/LaptopMacRounded';
import LanguageRounded from '@mui/icons-material/LanguageRounded';
import WindowRounded from '@mui/icons-material/WindowRounded';
import type { UseQueryResult } from '@tanstack/react-query';
import { StatCard, type StatCardProps } from '../../components/common/StatCard';
import { formatNumber } from '../../lib/format';
import type { PeopleResponse, Product } from './api';

const CARDS: Array<{
  key: Product | 'people';
  label: string;
  hint?: string;
  icon: React.ReactNode;
  tone: StatCardProps['tone'];
}> = [
  { key: 'people', label: 'كل العملاء', icon: <GroupsRounded />, tone: 'brand' },
  { key: 'site', label: 'الموقع والموبايل', hint: 'حساب واحد للاثنين', icon: <LanguageRounded />, tone: 'info' },
  { key: 'windows', label: 'برنامج ويندوز', hint: 'فتحوا البرنامج عليه', icon: <WindowRounded />, tone: 'brand' },
  { key: 'mac', label: 'برنامج ماك', hint: 'فتحوا البرنامج عليه', icon: <LaptopMacRounded />, tone: 'gold' },
  { key: 'android', label: 'تطبيق أندرويد', hint: 'فعّلوا إشعاراته', icon: <AndroidRounded />, tone: 'success' },
  { key: 'ios', label: 'تطبيق آيفون', hint: 'فعّلوا إشعاراته', icon: <AppleIcon />, tone: 'info' },
];

const DESKTOP_ONLY = new Set<string>(['windows', 'mac']);

/** How many people there are, and what they use. Each card opens its list. */
export function PlatformCounts({ query }: { query: UseQueryResult<PeopleResponse> }) {
  const { data } = query;
  return (
    <>
      {data && !data.desktopAvailable && (
        <Alert severity="warning">
          سيرفر برنامج ويندوز وماك لا يرد الآن، لذلك حساباته غير محسوبة هنا.
        </Alert>
      )}
      <Grid container spacing={{ xs: 2, md: 3 }}>
        {CARDS.map((c, i) => (
          <Grid key={c.key} size={{ xs: 6, md: 4, lg: 2 }}>
            <StatCard
              index={i}
              label={c.label}
              value={data && !data.desktopAvailable && DESKTOP_ONLY.has(c.key) ? '—' : data?.counts[c.key]}
              icon={c.icon}
              tone={c.tone}
              hint={
                c.key === 'people' && data
                  ? `${formatNumber(data.counts.active30d, 'int')} نشط آخر ٣٠ يومًا`
                  : c.hint
              }
              href={c.key === 'people' ? '/people' : `/people?product=${c.key}`}
              loading={query.isLoading}
              error={query.isError}
            />
          </Grid>
        ))}
      </Grid>
    </>
  );
}
