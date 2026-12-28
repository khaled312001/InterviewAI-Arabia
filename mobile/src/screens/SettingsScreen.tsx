/**
 * SettingsScreen — grouped preferences.
 *
 * Structure follows the "one card per concern" rule: appearance, language,
 * notifications, legal, support, account. Every row is a real `ListRow`, so
 * touch targets, chevron direction, and pressed states are consistent instead
 * of being re-derived per screen (the previous version shipped chips with a
 * 34px target and hardcoded Arabic labels that never translated).
 *
 * The master "إشعارات" switch is real: it registers or detaches this device's
 * FCM token against `/user/push/*`, and it is one of only two places in the app
 * allowed to raise the system permission prompt (see src/push/registration.ts
 * for why that matters). It shows the *effective* state — a stored preference
 * of "on" against a permission revoked in system settings reads as off, because
 * that is what the user will actually experience.
 *
 * The three topic switches below it are real too (see src/push/topics.ts):
 * the practice and weekly reminders are scheduled on the device, and "product
 * news" travels with the device registration so broadcasts skip a device that
 * switched it off. Each shows its effective state as well — a reminder switch
 * without the OS permission reads as off, because nothing would arrive.
 */

import { memo, useCallback, useEffect, useState } from 'react';
import { View, StyleSheet, Pressable, Switch, Linking, Platform, Alert, AppState, Modal, Share } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { MotiView } from 'moti';
import { useNavigation } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import Constants from 'expo-constants';

import { setAppLanguage } from '../i18n';
import { useBalance } from '../store/balance';
import { useAuth } from '../store/auth';
import {
  disablePush, enablePush, ensureNotificationPermission, isPushSupported, pushSnapshot,
  readTopics, writeTopics, syncPushRegistration, DEFAULT_TOPICS, REMINDER_HOURS,
  type NotificationTopic, type PushSnapshot, type TopicPrefs,
} from '../push';
import { useAppTheme, useThemePreference } from '../theme/useTheme';
import { useMarketPreference, MARKET_CODES } from '../store/market';
import { Screen, Text, Card, Badge, ListRow, SectionHeader, Skeleton, Button, Input } from '../components';
import { api } from '../api/client';
import { SHOWS_STORE } from '../storeRules';

/* Public pages owned by the marketing site — not localisable copy.
 * These MUST be Interprova's own policies, not Barmagly's: barmagly.tech/privacy
 * is the agency's policy and says nothing about interview recordings, AI
 * providers or this app's data. Google Play compares the policy against the
 * app's actual behaviour, and `/privacy#delete-account` is the deletion URL
 * declared in the Data safety form. */
const WEBSITE_URL = 'https://interprova.com';
const PRIVACY_URL = 'https://interprova.com/privacy';
const TERMS_URL = 'https://interprova.com/terms';
const PLAY_STORE_URL = 'https://play.google.com/store/apps/details?id=com.interprova.app';
/** iPhone: the App Store listing, and its write-a-review page. */
const APP_STORE_URL = 'https://apps.apple.com/app/id6852923715';
const STORE_URL = Platform.OS === 'ios' ? APP_STORE_URL : PLAY_STORE_URL;
const PLAY_STORE_NATIVE = 'market://details?id=com.interprova.app';

type IconName = keyof typeof Ionicons.glyphMap;
type ThemePreference = 'system' | 'light' | 'dark';

/** "8:00 م" / "8:00 PM" — hours only, so no locale-dependent Intl needed. */
function hourLabel(hour: number, t: (k: string) => string): string {
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${h12}:00 ${hour < 12 ? t('settings.am') : t('settings.pm')}`;
}

const NOTIFICATION_ROWS: {
  key: NotificationTopic;
  icon: IconName;
  titleKey: string;
  hintKey: string;
}[] = [
  { key: 'practice', icon: 'alarm-outline', titleKey: 'settings.notifyPractice', hintKey: 'settings.notifyPracticeHint' },
  { key: 'weekly', icon: 'stats-chart-outline', titleKey: 'settings.notifyWeekly', hintKey: 'settings.notifyWeeklyHint' },
  { key: 'product', icon: 'megaphone-outline', titleKey: 'settings.notifyProduct', hintKey: 'settings.notifyProductHint' },
];

function openUrl(url: string) {
  Linking.openURL(url).catch(() => {});
}

/**
 * Cross-platform destructive confirm.
 * react-native-web routes `Alert.alert` to `window.alert`, which has no
 * buttons — so the destructive callback would never fire on the web build.
 */
function confirmDestructive(opts: {
  title: string; body: string; confirmLabel: string; cancelLabel: string; onConfirm: () => void;
}) {
  if (Platform.OS === 'web') {
    const ok = typeof window !== 'undefined' && typeof window.confirm === 'function'
      ? window.confirm(`${opts.title}\n\n${opts.body}`)
      : false;
    if (ok) opts.onConfirm();
    return;
  }
  Alert.alert(opts.title, opts.body, [
    { text: opts.cancelLabel, style: 'cancel' },
    { text: opts.confirmLabel, style: 'destructive', onPress: opts.onConfirm },
  ]);
}

/* ------------------------------------------------------------------ *
 * Pieces
 * ------------------------------------------------------------------ */

const OptionTile = memo(function OptionTile({
  icon, label, selected, onPress, hint,
}: {
  icon: IconName;
  label: string;
  selected: boolean;
  onPress: () => void;
  hint: string;
}) {
  const theme = useAppTheme();

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ selected }}
      style={({ pressed }) => [
        styles.tile,
        {
          minHeight: theme.layout.touchTarget + theme.spacing.xl,
          borderRadius: theme.radii.md,
          borderWidth: 1.5,
          borderColor: selected ? theme.colors.primary : theme.colors.border,
          backgroundColor: selected ? theme.colors.primaryMuted : theme.colors.surface,
          paddingVertical: theme.spacing.md,
          paddingHorizontal: theme.spacing.sm,
          gap: theme.spacing.xs,
          transform: [{ scale: pressed ? 0.98 : 1 }],
        },
      ]}
    >
      <Ionicons
        name={icon}
        size={theme.layout.icon.md}
        color={selected ? theme.colors.primary : theme.colors.textMuted}
      />
      <Text
        role="caption"
        weight={selected ? 'bold' : 'regular'}
        tone={selected ? 'primary' : 'secondary'}
        align="center"
        numberOfLines={1}
      >
        {label}
      </Text>
    </Pressable>
  );
});

const NotificationRow = memo(function NotificationRow({
  icon, title, hint, value, onToggle, divider,
}: {
  icon: IconName;
  title: string;
  hint: string;
  value: boolean;
  onToggle: () => void;
  divider: boolean;
}) {
  const theme = useAppTheme();

  return (
    <ListRow
      icon={icon}
      iconTone="primary"
      title={title}
      subtitle={hint}
      divider={divider}
      showChevron={false}
      trailing={
        <Switch
          value={value}
          onValueChange={onToggle}
          accessibilityLabel={title}
          accessibilityHint={hint}
          trackColor={{ false: theme.colors.borderStrong, true: theme.colors.primary }}
          thumbColor={Platform.OS === 'android' ? theme.colors.surface : undefined}
          ios_backgroundColor={theme.colors.borderStrong}
        />
      }
    />
  );
});

function SettingsSkeleton() {
  const theme = useAppTheme();
  return (
    <View style={{ gap: theme.spacing['2xl'], paddingTop: theme.spacing.lg }}>
      <Skeleton height={92} radius={theme.radii.lg} />
      {[0, 1, 2].map((i) => (
        <View key={i} style={{ gap: theme.spacing.sm }}>
          <Skeleton width="40%" height={16} />
          <Skeleton height={140} radius={theme.radii.lg} />
        </View>
      ))}
    </View>
  );
}

/* ------------------------------------------------------------------ *
 * Screen
 * ------------------------------------------------------------------ */

export function SettingsScreen() {
  const { t, i18n } = useTranslation();
  const theme = useAppTheme();
  const navigation = useNavigation<any>();
  const user = useAuth((s) => s.user);
  const balance = useBalance((s) => s.balance);
  const { preference, setPreference } = useThemePreference();
  const marketPreference = useMarketPreference((s) => s.preference);
  const setMarketPreference = useMarketPreference((s) => s.setPreference);

  const [topics, setTopics] = useState<TopicPrefs>(DEFAULT_TOPICS);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    readTopics()
      .then((prefs) => { if (!cancelled) setTopics(prefs); })
      .catch(() => {})
      .finally(() => { if (!cancelled) setReady(true); });
    return () => { cancelled = true; };
  }, []);

  /* ---- push ---- */

  // `supported` is known synchronously, so the row is in the layout from the
  // first frame — reading it from the async snapshot instead makes the whole
  // notifications card jump a row taller once the promise lands.
  const [push, setPush] = useState<PushSnapshot>({
    supported: isPushSupported, enabled: false, permission: 'undetermined',
  });
  const [pushBusy, setPushBusy] = useState(false);

  /**
   * Re-read on mount and on every return to the foreground.
   *
   * Focus is not enough: sending the user to system settings to un-block
   * notifications never unmounts or re-focuses this screen, so without the
   * AppState listener the switch still reads "off" after they came back having
   * turned it on — and they conclude the app is broken.
   */
  useEffect(() => {
    let cancelled = false;
    const read = () => {
      pushSnapshot()
        .then((snapshot) => { if (!cancelled) setPush(snapshot); })
        .catch(() => {});
    };
    read();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') read();
    });
    return () => { cancelled = true; sub.remove(); };
  }, []);

  const onTogglePush = useCallback(async () => {
    if (pushBusy) return;
    setPushBusy(true);
    try {
      if (push.enabled) {
        await disablePush();
        return;
      }
      const result = await enablePush();
      if (result.ok) return;
      if (result.permission === 'blocked') {
        // The system prompt is spent. Nothing in this app can raise it again,
        // so the only honest response is to point at the one place that can.
        Alert.alert(t('settings.pushBlockedTitle'), t('settings.pushBlockedBody'), [
          { text: t('common.cancel'), style: 'cancel' },
          {
            text: t('settings.pushOpenSettings'),
            onPress: () => { Linking.openSettings().catch(() => {}); },
          },
        ]);
      } else if (result.reason === 'network' || result.reason === 'no-token') {
        // Offline, or the device could not be issued a token. Both are
        // recoverable and both are worth saying out loud — a switch that snaps
        // back with no explanation reads as a bug.
        Alert.alert(t('settings.notifications'), t('settings.pushFailed'));
      }
    } finally {
      // Always from the source of truth, never from the tap: the OS gets the
      // final say on whether this switch is on.
      setPush(await pushSnapshot());
      setPushBusy(false);
    }
  }, [push.enabled, pushBusy, t]);

  /**
   * What each topic switch shows: the preference AND the thing it depends on.
   * A reminder without the OS permission, or news without a registered
   * device, would never arrive — so the switch says off.
   */
  const topicOn = useCallback((key: NotificationTopic) => (
    key === 'product'
      ? topics.product && push.enabled
      : topics[key] && push.permission === 'granted'
  ), [push.enabled, push.permission, topics]);

  const [topicBusy, setTopicBusy] = useState(false);

  const onToggleTopic = useCallback(async (key: NotificationTopic) => {
    if (topicBusy) return;
    setTopicBusy(true);
    try {
      if (topicOn(key)) {
        setTopics(await writeTopics({ [key]: false }));
        // Tell the server this device is out of broadcasts now.
        if (key === 'product') await syncPushRegistration({ force: true });
        return;
      }

      if (key === 'product') {
        setTopics(await writeTopics({ product: true }));
        // News rides on the device registration: with push off there is no
        // registration, so turning news on turns push on (which registers
        // with news included). With push on, just re-register.
        if (!push.enabled) await onTogglePush();
        else await syncPushRegistration({ force: true });
        return;
      }

      const permission = await ensureNotificationPermission();
      if (permission === 'blocked') {
        Alert.alert(t('settings.notifyBlockedTitle'), t('settings.notifyBlockedBody'), [
          { text: t('common.cancel'), style: 'cancel' },
          { text: t('settings.pushOpenSettings'), onPress: () => { Linking.openSettings().catch(() => {}); } },
        ]);
        return;
      }
      if (permission !== 'granted') return;
      setTopics(await writeTopics({ [key]: true }));
    } finally {
      setPush(await pushSnapshot());
      setTopicBusy(false);
    }
  }, [onTogglePush, push.enabled, t, topicBusy, topicOn]);

  const onPickReminderHour = useCallback(async (hour: number) => {
    setTopics(await writeTopics({ reminderHour: hour }));
  }, []);

  const onShareApp = useCallback(() => {
    Share.share({ message: t('settings.shareMessage', { url: STORE_URL }) }).catch(() => {});
  }, [t]);

  const onRateApp = useCallback(() => {
    if (Platform.OS === 'android') {
      // The Play app when it is there, the web listing when it is not.
      Linking.openURL(PLAY_STORE_NATIVE).catch(() => openUrl(PLAY_STORE_URL));
    } else if (Platform.OS === 'ios') {
      openUrl(`${APP_STORE_URL}?action=write-review`);
    } else {
      openUrl(PLAY_STORE_URL);
    }
  }, []);

  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const logout = useAuth((st) => st.logout);

  const onPickTheme = useCallback((p: ThemePreference) => setPreference(p), [setPreference]);
  const onPickLanguage = useCallback((lng: 'ar' | 'en') => { setAppLanguage(lng); }, []);
  const onOpenSubscription = useCallback(() => navigation.navigate('Subscription'), [navigation]);

  /**
   * Account deletion. Google Play requires this to be reachable *inside* the
   * app, not only as a support email.
   *
   * Two steps on purpose: a destructive confirm, then the password. Re-asking
   * for the password means a phone left unlocked on a desk cannot erase
   * someone's history, and it is the same check the API enforces.
   */
  const onDeleteAccount = useCallback(() => {
    confirmDestructive({
      title: t('settings.deleteConfirmTitle'),
      body: t('settings.deleteConfirmBody'),
      confirmLabel: t('settings.deleteConfirmCta'),
      cancelLabel: t('common.cancel'),
      onConfirm: () => {
        setDeletePassword('');
        setDeleteError(null);
        setDeleteOpen(true);
      },
    });
  }, [t]);

  /**
   * An account created through Google has no password to re-enter, so asking
   * for one would make it undeletable — and Play requires in-app deletion.
   * The server draws the same distinction and still demands the password from
   * every account that has one; this only removes a prompt that cannot be
   * answered. `!== false` on purpose: an older backend omits the field, and
   * the safe reading of "unknown" is "ask".
   */
  const needsPassword = user?.hasPassword !== false;

  const submitDeletion = useCallback(async () => {
    if (needsPassword && !deletePassword) {
      setDeleteError(t('settings.deletePasswordRequired'));
      return;
    }
    setDeleting(true);
    setDeleteError(null);
    try {
      // axios sends a body on DELETE only under `data`.
      await api.delete('/user/me', { data: needsPassword ? { password: deletePassword } : {} });
      setDeleteOpen(false);
      // The account is gone; the stored tokens now authenticate nothing.
      await logout();
    } catch (err: any) {
      const code = err?.response?.data?.code;
      setDeleteError(
        code === 'BAD_PASSWORD'
          ? t('settings.deleteWrongPassword')
          : err?.response?.data?.error || t('settings.deleteFailed'),
      );
    } finally {
      setDeleting(false);
    }
  }, [deletePassword, needsPassword, logout, t]);

  // The balance's plan first, like Home and Profile: it is computed from the
  // expiry, where `user.plan` was the raw column and once said "Premium" for
  // an account every other screen correctly called free.
  const isPremium = (balance?.plan ?? user?.plan) === 'premium';
  const appVersion = (Constants.expoConfig?.version as string | undefined) ?? '—';

  if (!ready) {
    return (
      <Screen scroll edges={['bottom']} testID="settings-loading">
        <SettingsSkeleton />
      </Screen>
    );
  }

  return (
    <Screen scroll edges={['bottom']} testID="settings">
      {/* ------------------------------ Plan ------------------------------ */}
      <MotiView
        from={{ opacity: 0, translateY: 12 }}
        animate={{ opacity: 1, translateY: 0 }}
        transition={{ type: 'timing', duration: theme.motion.duration.normal }}
        style={{ marginTop: theme.spacing.lg }}
      >
        <Card
          variant="elevated"
          padding="md"
          onPress={onOpenSubscription}
          accessibilityLabel={isPremium ? t('settings.managePlan') : t('settings.upgradePlan')}
          accessibilityHint={t('subscription.subtitle')}
          style={isPremium ? { borderColor: theme.colors.accentBorder, borderWidth: 1.5 } : null}
        >
          <View style={[styles.row, { gap: theme.spacing.md }]}>
            <View
              style={[
                styles.planIcon,
                {
                  width: theme.layout.avatar.md,
                  height: theme.layout.avatar.md,
                  borderRadius: theme.radii.md,
                  backgroundColor: isPremium ? theme.colors.accentMuted : theme.colors.primaryMuted,
                },
              ]}
            >
              <Ionicons
                name={isPremium ? 'star' : 'sparkles'}
                size={theme.layout.icon.lg}
                color={isPremium ? theme.colors.accent : theme.colors.primary}
              />
            </View>

            <View style={styles.flex}>
              <Text role="caption" tone="muted">{t('settings.plan')}</Text>
              <Text role="h4" weight="bold" style={{ marginTop: theme.spacing.xxs }}>
                {isPremium ? t('settings.planPremium') : t('settings.planFree')}
              </Text>
            </View>

            <Badge
              label={isPremium ? t('settings.managePlan') : t('settings.upgradePlan')}
              tone={isPremium ? 'accent' : 'primary'}
              size="md"
            />
          </View>
        </Card>
      </MotiView>

      {/* --------------------------- Appearance --------------------------- */}
      <View style={{ marginTop: theme.spacing['2xl'] }}>
        <SectionHeader title={t('settings.appearance')} subtitle={t('settings.themeHint')} />
        <Card variant="outlined" padding="sm">
          <View
            style={[styles.tileRow, { gap: theme.spacing.sm }]}
            accessibilityRole="radiogroup"
            accessibilityLabel={t('settings.darkMode')}
          >
            <OptionTile
              icon="phone-portrait-outline"
              label={t('settings.system')}
              hint={t('settings.themeHint')}
              selected={preference === 'system'}
              onPress={() => onPickTheme('system')}
            />
            <OptionTile
              icon="sunny-outline"
              label={t('settings.light')}
              hint={t('settings.darkMode')}
              selected={preference === 'light'}
              onPress={() => onPickTheme('light')}
            />
            <OptionTile
              icon="moon-outline"
              label={t('settings.dark')}
              hint={t('settings.darkMode')}
              selected={preference === 'dark'}
              onPress={() => onPickTheme('dark')}
            />
          </View>
        </Card>
      </View>

      {/* ---------------------------- Language ---------------------------- */}
      <View style={{ marginTop: theme.spacing['2xl'] }}>
        <SectionHeader title={t('settings.language')} subtitle={t('settings.languageHint')} />
        <Card variant="outlined" padding="sm">
          <View
            style={[styles.tileRow, { gap: theme.spacing.sm }]}
            accessibilityRole="radiogroup"
            accessibilityLabel={t('settings.language')}
          >
            <OptionTile
              icon="language-outline"
              label={t('settings.languages.ar')}
              hint={t('settings.languageHint')}
              selected={i18n.language === 'ar'}
              onPress={() => onPickLanguage('ar')}
            />
            <OptionTile
              icon="globe-outline"
              label={t('settings.languages.en')}
              hint={t('settings.languageHint')}
              selected={i18n.language === 'en'}
              onPress={() => onPickLanguage('en')}
            />
          </View>
        </Card>
      </View>

      {/* --------------------------- Job market --------------------------- */}
      {/* Nine options, so this is the one group that wraps rather than sharing
          a single row. "Automatic" leads because it is the default and is
          right for almost everyone — the country tiles exist for the traveller
          and the expat whose handset region is not where they are job-hunting. */}
      <View style={{ marginTop: theme.spacing['2xl'] }}>
        <SectionHeader title={t('settings.market')} subtitle={t('settings.marketHint')} />
        <Card variant="outlined" padding="sm">
          <View
            style={[styles.tileWrap, { gap: theme.spacing.sm }]}
            accessibilityRole="radiogroup"
            accessibilityLabel={t('settings.market')}
          >
            <View style={styles.tileCell}>
              <OptionTile
                icon="phone-portrait-outline"
                label={t('settings.marketAuto')}
                hint={t('settings.marketHint')}
                selected={marketPreference === null}
                onPress={() => setMarketPreference(null)}
              />
            </View>
            {MARKET_CODES.map((code) => (
              <View key={code} style={styles.tileCell}>
                <OptionTile
                  icon="briefcase-outline"
                  label={t(`settings.markets.${code}`)}
                  hint={t('settings.marketHint')}
                  selected={marketPreference === code}
                  onPress={() => setMarketPreference(code)}
                />
              </View>
            ))}
          </View>
        </Card>
      </View>

      {/* -------------------------- Notifications ------------------------- */}
      {/* Hidden rather than disabled on web: browser push needs a service
          worker and a VAPID key this deployment does not have, the backend only
          speaks FCM device tokens, and there is no scheduler for reminders. A
          switch that can never do anything is worse than no switch. */}
      {push.supported ? (
        <View style={{ marginTop: theme.spacing['2xl'] }}>
          <SectionHeader title={t('settings.notifications')} />
          <Card variant="outlined" padding="none">
            <NotificationRow
              icon="notifications-outline"
              title={t('settings.pushEnabled')}
              hint={t('settings.pushEnabledHint')}
              value={push.enabled}
              onToggle={() => { void onTogglePush(); }}
              divider
            />
            {NOTIFICATION_ROWS.map((row, i) => (
              <View key={row.key}>
                <NotificationRow
                  icon={row.icon}
                  title={t(row.titleKey)}
                  hint={t(row.hintKey)}
                  value={topicOn(row.key)}
                  onToggle={() => { void onToggleTopic(row.key); }}
                  divider={i < NOTIFICATION_ROWS.length - 1 || (row.key === 'practice' && topicOn('practice'))}
                />
                {row.key === 'practice' && topicOn('practice') ? (
                  <View
                    style={{
                      paddingHorizontal: theme.spacing.lg,
                      paddingVertical: theme.spacing.md,
                      gap: theme.spacing.sm,
                      borderBottomWidth: theme.layout.hairline,
                      borderBottomColor: theme.colors.divider,
                    }}
                  >
                    <Text role="caption" tone="muted">{t('settings.reminderTime')}</Text>
                    <View
                      style={[styles.chipWrap, { gap: theme.spacing.sm }]}
                      accessibilityRole="radiogroup"
                      accessibilityLabel={t('settings.reminderTime')}
                    >
                      {REMINDER_HOURS.map((hour) => {
                        const selected = topics.reminderHour === hour;
                        return (
                          <Pressable
                            key={hour}
                            onPress={() => { void onPickReminderHour(hour); }}
                            accessibilityRole="radio"
                            accessibilityState={{ selected }}
                            style={({ pressed }) => [
                              styles.chip,
                              {
                                minHeight: theme.layout.touchTarget - theme.spacing.sm,
                                paddingHorizontal: theme.spacing.md,
                                borderRadius: theme.radii.pill,
                                borderWidth: 1.5,
                                borderColor: selected ? theme.colors.primary : theme.colors.border,
                                backgroundColor: selected ? theme.colors.primaryMuted : theme.colors.surface,
                                opacity: pressed ? 0.8 : 1,
                              },
                            ]}
                          >
                            <Text role="caption" weight={selected ? 'bold' : 'regular'} tone={selected ? 'primary' : 'secondary'}>
                              {hourLabel(hour, t)}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>
                ) : null}
              </View>
            ))}
          </Card>
        </View>
      ) : null}

      {/* ------------------------------ Legal ----------------------------- */}
      <View style={{ marginTop: theme.spacing['2xl'] }}>
        <SectionHeader title={t('settings.legal')} />
        <Card variant="outlined" padding="none">
          <ListRow
            icon="shield-checkmark-outline"
            title={t('settings.privacy')}
            divider
            onPress={() => openUrl(PRIVACY_URL)}
          />
          <ListRow
            icon="document-text-outline"
            title={t('settings.terms')}
            onPress={() => openUrl(TERMS_URL)}
          />
        </Card>
      </View>

      {/* ----------------------------- Support ---------------------------- */}
      <View style={{ marginTop: theme.spacing['2xl'] }}>
        <SectionHeader title={t('settings.support')} />
        <Card variant="outlined" padding="none">
          <ListRow
            icon="globe-outline"
            title={t('settings.website')}
            subtitle={t('settings.websiteValue')}
            divider
            onPress={() => openUrl(WEBSITE_URL)}
          />
          <ListRow
            icon="mail-outline"
            title={t('settings.email')}
            subtitle={t('settings.supportEmail')}
            divider
            onPress={() => openUrl(`mailto:${t('settings.supportEmail')}`)}
          />
          <ListRow
            icon="share-social-outline"
            title={t('settings.shareApp')}
            subtitle={t('settings.shareAppHint')}
            divider={SHOWS_STORE}
            onPress={onShareApp}
          />
          {/* Last row, so no divider — a trailing rule under the final item
              draws a line to nothing. */}
          {SHOWS_STORE ? (
            <ListRow
              icon="star-outline"
              iconTone="accent"
              title={t('settings.rateApp')}
              subtitle={t('settings.rateAppHint')}
              onPress={onRateApp}
            />
          ) : null}
        </Card>
      </View>

      {/* ----------------------------- Account ---------------------------- */}
      <View style={{ marginTop: theme.spacing['2xl'] }}>
        <SectionHeader title={t('settings.account')} />
        <Card variant="outlined" padding="none">
          <ListRow
            icon="star-outline"
            iconTone="accent"
            title={isPremium ? t('settings.managePlan') : t('settings.upgradePlan')}
            subtitle={t('subscription.subtitle')}
            divider
            onPress={onOpenSubscription}
          />
          <ListRow
            icon="trash-outline"
            title={t('settings.deleteAccount')}
            subtitle={t('settings.deleteAccountHint')}
            danger
            showChevron={false}
            onPress={onDeleteAccount}
          />
        </Card>
      </View>

      <Modal
        visible={deleteOpen}
        transparent
        animationType="fade"
        onRequestClose={() => { if (!deleting) setDeleteOpen(false); }}
      >
        <View style={[styles.modalScrim, { padding: theme.spacing.lg }]}>
          <Card
            style={{ width: '100%', maxWidth: 420, gap: theme.spacing.md }}
          >
            <Text role="h4" weight="bold">{t('settings.deleteConfirmTitle')}</Text>
            <Text role="bodySm" tone="muted">
              {needsPassword ? t('settings.deletePasswordPrompt') : t('settings.deleteNoPasswordPrompt')}
            </Text>

            {needsPassword ? (
              <Input
                label={t('auth.password')}
                value={deletePassword}
                onChangeText={(v) => { setDeletePassword(v); setDeleteError(null); }}
                secureTextEntry
                autoCapitalize="none"
                autoComplete="current-password"
                editable={!deleting}
                error={deleteError ?? undefined}
                testID="delete-password"
              />
            ) : deleteError ? (
              <Text role="bodySm" tone="danger">{deleteError}</Text>
            ) : null}

            <View style={{ gap: theme.spacing.sm }}>
              <Button
                title={t('settings.deleteConfirmCta')}
                variant="danger"
                loading={deleting}
                onPress={() => { void submitDeletion(); }}
                testID="delete-submit"
              />
              <Button
                title={t('common.cancel')}
                variant="ghost"
                disabled={deleting}
                onPress={() => setDeleteOpen(false)}
              />
            </View>
          </Card>
        </View>
      </Modal>

      {/* ----------------------------- Version ---------------------------- */}
      <View style={{ marginTop: theme.spacing['2xl'] }}>
        <Card variant="filled" padding="none">
          <ListRow
            icon="information-circle-outline"
            iconTone="neutral"
            title={t('settings.version')}
            showChevron={false}
            trailing={<Text role="caption" tone="muted">{appVersion}</Text>}
          />
        </Card>
        <Text role="micro" tone="muted" align="center" style={{ marginTop: theme.spacing.lg }}>
          {t('settings.builtBy')}
        </Text>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  modalScrim: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(6,11,22,0.66)' },
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center' },
  planIcon: { alignItems: 'center', justifyContent: 'center' },
  tileRow: { flexDirection: 'row' },
  tile: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  // `tile` is flex:1, which collapses inside a wrapping container — so each
  // wrapped tile gets a cell with a real basis to fill instead. Three per row
  // on a phone, and the percentage leaves room for the gap between them.
  tileWrap: { flexDirection: 'row', flexWrap: 'wrap' },
  tileCell: { flexGrow: 1, flexBasis: '30%', minWidth: 96 },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap' },
  chip: { alignItems: 'center', justifyContent: 'center' },
});
