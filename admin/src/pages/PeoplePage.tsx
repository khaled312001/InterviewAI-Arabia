import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import GroupsRounded from '@mui/icons-material/GroupsRounded';
import type { GridColDef } from '@mui/x-data-grid';

import { DataTable } from '../components/common/DataTable';
import { Mono } from '../components/common/Mono';
import { PageHeader } from '../components/common/PageHeader';
import { RelativeTime } from '../components/common/RelativeTime';
import { StatusChip, type Tone } from '../components/common/StatusChip';
import { desktopPath } from '../features/desktop/sections';
import { PlatformCounts } from '../features/people/PlatformCounts';
import {
  PLATFORM_LABEL,
  usePeople,
  type DesktopAccount,
  type Person,
  type Platform,
  type Product,
} from '../features/people/api';
import { dateCol, textCol } from '../lib/columns';
import { formatNumber } from '../lib/format';
import { useDebouncedValue } from '../lib/hooks/useDebouncedValue';
import { useServerPagination } from '../lib/hooks/useServerPagination';

const PRODUCTS: Array<{ value: Product; label: string }> = [
  { value: 'site', label: 'الموقع والموبايل' },
  { value: 'desktop', label: 'برنامج ويندوز وماك' },
  ...(Object.entries(PLATFORM_LABEL) as Array<[Platform, string]>).map(([value, label]) => ({ value, label })),
];

function desktopStatus(d: DesktopAccount): { label: string; tone: Tone } {
  if (d.banned) return { label: 'محظور', tone: 'error' };
  if (!d.approved) return { label: 'ينتظر الموافقة', tone: 'warning' };
  if (!d.subscription) return { label: 'بدون خطة', tone: 'neutral' };
  if (d.subscription.state === 'active') {
    return {
      label: `${d.subscription.planLabel} · ${formatNumber(d.subscription.answersLeft, 'int')} سؤال`,
      tone: 'success',
    };
  }
  if (d.subscription.state === 'exhausted') return { label: 'خلصت الأسئلة', tone: 'warning' };
  return { label: d.subscription.state === 'expired' ? 'خطة منتهية' : 'خطة ملغاة', tone: 'warning' };
}

function Accounts({ person }: { person: Person }) {
  const desktop = person.desktop && desktopStatus(person.desktop);
  return (
    <Stack direction="row" gap={0.75} alignItems="center" sx={{ flexWrap: 'wrap' }}>
      {person.siteId && (
        <StatusChip
          kind="custom"
          value="site"
          label={person.siteDisabled ? 'الموقع (موقوف)' : 'الموقع'}
          tone={person.siteDisabled ? 'error' : 'info'}
        />
      )}
      {desktop && (
        <StatusChip
          kind="custom"
          value="desktop"
          label={`البرنامج: ${desktop.label}`}
          tone={desktop.tone}
          tooltip={person.desktop?.appVersion ? `آخر نسخة استخدمها ${person.desktop.appVersion}` : undefined}
        />
      )}
    </Stack>
  );
}

function Platforms({ person }: { person: Person }) {
  if (person.platforms.length === 0) {
    return (
      <Typography variant="body2" color="text.disabled">
        —
      </Typography>
    );
  }
  return (
    <Stack direction="row" gap={0.5} sx={{ flexWrap: 'wrap' }}>
      {person.platforms.map((p) => (
        <StatusChip key={p} kind="custom" value={p} label={PLATFORM_LABEL[p]} tone="neutral" />
      ))}
    </Stack>
  );
}

const columns: GridColDef<Person>[] = [
  textCol<Person>({ field: 'email', headerName: 'البريد الإلكتروني', flex: 1, minWidth: 230, mono: true, copyable: true }),
  textCol<Person>({ field: 'name', headerName: 'الاسم', flex: 1, minWidth: 140 }),
  {
    field: 'accounts',
    headerName: 'الحسابات',
    flex: 1.4,
    minWidth: 300,
    sortable: false,
    align: 'left',
    headerAlign: 'left',
    renderCell: ({ row }) => <Accounts person={row} />,
  },
  {
    field: 'platforms',
    headerName: 'الأجهزة',
    width: 170,
    sortable: false,
    align: 'left',
    headerAlign: 'left',
    renderCell: ({ row }) => <Platforms person={row} />,
  },
  dateCol<Person>({ field: 'lastSeenAt', headerName: 'آخر ظهور', width: 140, sortable: false }),
  dateCol<Person>({ field: 'createdAt', headerName: 'التسجيل', width: 140, sortable: false }),
];

/** Everyone registered anywhere: the site, the phone apps and the desktop app. */
export function PeoplePage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { paginationModel, onPaginationModelChange, page, pageSize, reset } = useServerPagination();
  const [search, setSearch] = useState('');
  const q = useDebouncedValue(search, 300);
  const product = PRODUCTS.find((p) => p.value === params.get('product'))?.value ?? '';

  // In the address, so the dashboard's cards can open a filtered list.
  const setProduct = (value: string) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value) next.set('product', value);
        else next.delete('product');
        next.delete('page');
        return next;
      },
      { replace: true },
    );

  const mounted = useRef(false);
  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      return;
    }
    reset();
  }, [q, reset]);

  const query = usePeople({ page, limit: pageSize, q, product });
  const filtered = Boolean(q || product);
  const clear = () => {
    setSearch('');
    setProduct('');
  };

  // The site account page is the fuller one; a desktop-only customer opens in
  // the desktop app's own section.
  const open = (p: Person) =>
    navigate(p.siteId ? `/users/${p.siteId}` : desktopPath('users', p.desktop?.id));

  return (
    <>
      <PageHeader
        title="كل العملاء"
        description="كل من له حساب على الموقع أو تطبيق الموبايل أو برنامج ويندوز وماك، في قائمة واحدة."
        icon={<GroupsRounded />}
      />

      <PlatformCounts query={query} />

      <DataTable<Person>
        rows={query.data?.people}
        columns={columns}
        query={query}
        paginationModel={paginationModel}
        onPaginationModelChange={onPaginationModelChange}
        rowCount={query.data?.total}
        onRowClick={open}
        toolbar={
          <Stack direction={{ xs: 'column', md: 'row' }} gap={1.5} alignItems={{ md: 'center' }}>
            <TextField
              placeholder="ابحث بالبريد أو الاسم…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              sx={{ maxWidth: { md: 320 } }}
              inputProps={{ 'aria-label': 'بحث في كل العملاء' }}
            />
            <TextField
              select
              label="يستخدم"
              value={product}
              onChange={(e) => setProduct(e.target.value)}
              sx={{ maxWidth: { md: 220 } }}
            >
              <MenuItem value="">الكل</MenuItem>
              {PRODUCTS.map((p) => (
                <MenuItem key={p.value} value={p.value}>
                  {p.label}
                </MenuItem>
              ))}
            </TextField>
            <Box sx={{ flexGrow: 1 }} />
            {filtered && (
              <Button variant="text" color="inherit" onClick={clear}>
                مسح عوامل التصفية
              </Button>
            )}
          </Stack>
        }
        renderMobileCard={(row) => (
          <Card variant="outlined" onClick={() => open(row)} sx={{ cursor: 'pointer' }}>
            <CardContent>
              <Stack gap={1}>
                <Typography variant="subtitle2" noWrap>
                  {row.name || '—'}
                </Typography>
                <Mono value={row.email} />
                <Accounts person={row} />
                <Stack direction="row" alignItems="center" gap={1}>
                  <Platforms person={row} />
                  <Box sx={{ flexGrow: 1 }} />
                  <RelativeTime value={row.lastSeenAt} variant="caption" color="text.secondary" />
                </Stack>
              </Stack>
            </CardContent>
          </Card>
        )}
        empty={{
          title: filtered ? 'لا نتائج مطابقة' : 'لا يوجد عملاء بعد',
          description: filtered ? 'جرّب بحثًا أوسع أو امسح عوامل التصفية.' : 'سيظهر هنا كل من ينشئ حسابًا.',
          action: filtered ? (
            <Button variant="outlined" onClick={clear}>
              مسح عوامل التصفية
            </Button>
          ) : undefined,
        }}
      />
    </>
  );
}
