/**
 * The desktop app's admin sections. They live on the desktop app's own server
 * and are shown here in a frame (DesktopPage); this list is their menu. `key`
 * is the section's name over there.
 */
export const DESKTOP_SECTIONS = [
  { key: 'users', labelAr: 'عملاء البرنامج' },
  { key: 'overview', labelAr: 'ملخص البرنامج' },
  { key: 'live', labelAr: 'الجلسات الحالية' },
  { key: 'support', labelAr: 'رسائل الدعم' },
  { key: 'usage', labelAr: 'استخدام البرنامج' },
  { key: 'ai', labelAr: 'الموديل والمفاتيح والدفع' },
  { key: 'announcements', labelAr: 'إعلانات البرنامج' },
  { key: 'security', labelAr: 'أمان البرنامج' },
] as const;

export type DesktopSection = (typeof DESKTOP_SECTIONS)[number]['key'];

export const DESKTOP_ROOT = '/desktop';
export const desktopPath = (section: DesktopSection, userId?: string) =>
  `${DESKTOP_ROOT}/${section}${userId ? `?user=${encodeURIComponent(userId)}` : ''}`;
