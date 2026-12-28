/**
 * Wording for the iPhone build, laid over ar.ts / en.ts at start-up.
 * Only the strings that talk about buying or subscribing are replaced — see
 * storeRules.ts for the reason.
 */

export const iosStoreEn = {
  plan: {
    premium: 'Premium',
    freeTagline: 'Your minute balance',
    premiumTagline: 'Every track is open to you',
    upgrade: 'Your balance',
    upgradeLong: 'See your balance',
    manage: 'Details',
    unlockTitle: 'Your minutes',
    unlockBody: 'Interview time is counted by the second, and your statement shows every second used.',
  },
  home: {
    premium: 'Premium',
    balanceHint: 'Interview time is counted by the second.',
    balanceSubHint: 'Your monthly minutes run until {{date}}.',
    balanceEmpty: "You're out of minutes.",
    buyMinutes: 'Details',
  },
  category: {
    answerCostFree: 'Practice answers do not use your minutes.',
    balanceEmpty: 'You do not have enough minutes to start.',
    premiumTitle: 'This field is not part of your account',
    premiumBody: 'Pick another field to start practising now.',
    premiumCta: 'Your balance',
    lockedSamples: 'Sample questions are hidden for this field',
  },
  interview: {
    upgrade: 'Your balance',
    limitBody: 'You can view your session summary now.',
    answerCostFree: 'Practice answers do not use your minutes.',
  },
  dashboard: {
    openHint: 'Your minutes, CVs and applications in one place',
    practice: { free: 'Free' },
    apps: { title: 'Settings' },
  },
  subscription: {
    title: 'Your balance',
    subtitle: 'Your interview minutes',
    manage: 'Your balance',
    balanceSubPart: 'Including {{label}} monthly, until {{date}}',
    balanceEmpty: 'No minutes left.',
    activeTitle: 'Premium is active',
    activeBody: 'Every specialized track is open to you.',
  },
  meeting: {
    quotaBody: 'Your interview minutes have run out.',
    quotaCta: 'Your balance',
    startBlockedCta: 'Your balance',
    warnBody: '{{label}} left.',
    buyMore: 'Your balance',
  },
  meetingSetup: { cvCostFree: 'CV analysis does not use your minutes.' },
  ledger: {
    subNote: 'Including {{label}} monthly, ending {{date}}',
    kind: {
      purchase: 'Minutes added',
      subscription_grant: 'Monthly minutes',
      expiry: 'Monthly minutes ended',
    },
    bucket: { subscription: 'Monthly minutes' },
  },
  settings: {
    managePlan: 'Your balance',
    upgradePlan: 'Your balance',
    shareMessage: "I'm practising job interviews with Interprova — real questions and instant AI feedback. https://interprova.com",
  },
  career: {
    errors: { quota: 'Your balance is not enough for this.' },
    costNote: 'Uses your balance like a CV analysis.',
  },
  assist: {
    errors: { quota: 'You are out of minutes.' },
    buyMinutes: 'Your balance',
  },
};

export const iosStoreAr: typeof iosStoreEn = {
  plan: {
    premium: 'مميّز',
    freeTagline: 'رصيدك من الدقائق',
    premiumTagline: 'كل المجالات مفتوحة لك',
    upgrade: 'رصيدك',
    upgradeLong: 'عرض رصيدك',
    manage: 'التفاصيل',
    unlockTitle: 'دقائقك',
    unlockBody: 'وقت المقابلة محسوب بالثانية، وكشف الحساب يوضّح كل ثانية استخدمتها.',
  },
  home: {
    premium: 'مميّز',
    balanceHint: 'وقت المقابلة محسوب بالثانية.',
    balanceSubHint: 'دقائقك الشهرية سارية حتى {{date}}.',
    balanceEmpty: 'نفدت دقائقك.',
    buyMinutes: 'التفاصيل',
  },
  category: {
    answerCostFree: 'الإجابات التدريبية لا تُخصم من دقائقك.',
    balanceEmpty: 'دقائقك لا تكفي لبدء الجلسة.',
    premiumTitle: 'هذا المجال ليس ضمن حسابك',
    premiumBody: 'اختر مجالًا آخر لتبدأ التدريب الآن.',
    premiumCta: 'رصيدك',
    lockedSamples: 'نماذج الأسئلة مخفية في هذا المجال',
  },
  interview: {
    upgrade: 'رصيدك',
    limitBody: 'يمكنك عرض ملخص جلستك الآن.',
    answerCostFree: 'الإجابات التدريبية لا تُخصم من دقائقك.',
  },
  dashboard: {
    openHint: 'دقائقك وسيرتك وتقديماتك في مكان واحد',
    practice: { free: 'مجاني' },
    apps: { title: 'الإعدادات' },
  },
  subscription: {
    title: 'رصيدك',
    subtitle: 'دقائق مقابلاتك',
    manage: 'رصيدك',
    balanceSubPart: 'منها {{label}} شهرية، حتى {{date}}',
    balanceEmpty: 'لا توجد دقائق متبقية.',
    activeTitle: 'حسابك مميّز',
    activeBody: 'كل المجالات المتخصّصة مفتوحة لك.',
  },
  meeting: {
    quotaBody: 'انتهت دقائق مقابلاتك.',
    quotaCta: 'رصيدك',
    startBlockedCta: 'رصيدك',
    warnBody: 'متبقي {{label}}.',
    buyMore: 'رصيدك',
  },
  meetingSetup: { cvCostFree: 'تحليل السيرة الذاتية لا يُخصم من دقائقك.' },
  ledger: {
    subNote: 'منها {{label}} شهرية، تنتهي في {{date}}',
    kind: {
      purchase: 'إضافة دقائق',
      subscription_grant: 'دقائق شهرية',
      expiry: 'انتهاء الدقائق الشهرية',
    },
    bucket: { subscription: 'دقائق شهرية' },
  },
  settings: {
    managePlan: 'رصيدك',
    upgradePlan: 'رصيدك',
    shareMessage: 'أتدرّب على مقابلات العمل مع Interprova — أسئلة واقعية وتقييم فوري بالذكاء الاصطناعي. https://interprova.com',
  },
  career: {
    errors: { quota: 'رصيدك لا يكفي لهذه العملية.' },
    costNote: 'يُخصم من رصيدك مثل تحليل السيرة.',
  },
  assist: {
    errors: { quota: 'نفدت دقائقك.' },
    buyMinutes: 'رصيدك',
  },
};
