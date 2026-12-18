// UI strings (Arabic / English), chosen from the browser language.
const STRINGS = {
  en: {
    shieldsUp: 'Shields are UP', shieldsDown: 'Shields are DOWN',
    shieldsUpHint: 'for this site', shieldsDownHint: 'Site not working? Shields are off for this site.',
    blocked: 'Trackers & ads blocked', advanced: 'Advanced controls', blockedList: 'Blocked resources',
    adblock: 'Trackers & ads blocking', aggressive: 'Aggressive', standard: 'Standard', allowAll: 'Allow all',
    https: 'Upgrade connections to HTTPS', strict: 'Strict', disabled: 'Disabled',
    scripts: 'Block scripts', fingerprinting: 'Block fingerprinting', popups: 'Block popups & popunders',
    popupsBlocked: 'popups blocked',
    cookies: 'Block cookies', cookiesAll: 'All', cookiesCross: 'Cross-site', forget: 'Forget me when I close this site',
    settings: 'Global Shields defaults', notWeb: 'Shields work on web pages (http/https).',
    engineLoading: 'Loading engine…', engineError: 'Engine error',
    // options
    optionsTitle: 'Shields settings', engine: 'Engine', listsEnabled: 'lists enabled', builtAt: 'Built',
    lastUpdate: 'Last list update', never: 'never', updateNow: 'Update lists now', updating: 'Updating…',
    updated: 'Updated lists', errors: 'errors',
    defaultsTitle: 'Default settings for all sites', privacyTitle: 'Privacy features',
    debounce: 'Auto-redirect tracking URLs (debouncing)', queryFilter: 'Remove tracking parameters from URLs',
    gpc: 'Send Global Privacy Control signal', deAmp: 'Auto-redirect AMP pages',
    referrers: 'Limit cross-site referrers to the origin', reduceLanguage: 'Prevent language fingerprinting',
    autoRegionalLists: 'Enable the regional list for my browser language',
    twitchAdblock: 'Block Twitch video & display ads (stream-swap)',
    listsTitle: 'Filter lists', search: 'Search lists…', defaultEngine: 'default engine',
    customTitle: 'Custom filters', customHint: 'Adblock syntax, one rule per line (e.g. ||example.com^ or example.com##.banner).',
    save: 'Save', saved: 'Saved', sitesTitle: 'Per-site settings', reset: 'Reset', noSites: 'No per-site changes yet.',
    resetTitle: 'Reset', resetHint: 'Restores Brave’s default Shields and privacy settings, clears all per-site settings and goes back to your imported list selection. Custom filters are kept.',
    resetAll: 'Reset all settings to defaults', resetConfirm: 'Reset all Shields settings to their defaults? Per-site settings will be removed. This cannot be undone.', resetDone: 'All settings were reset.',
    blockedTitle: 'This site is blocked', blockedText: 'Shields blocked this page because it is on a filter list.',
    goBack: 'Go back', proceed: 'Proceed anyway',
    httpsTitle: 'This site does not support a secure connection',
    httpsText: 'Shields is set to Strict HTTPS upgrades. The site could not be loaded over HTTPS.', loadHttp: 'Load it over HTTP'
  },
  ar: {
    shieldsUp: 'الدرع مُفعّل', shieldsDown: 'الدرع مُطفأ',
    shieldsUpHint: 'لهذا الموقع', shieldsDownHint: 'الموقع لا يعمل؟ الحماية متوقفة لهذا الموقع.',
    blocked: 'متتبعات وإعلانات محجوبة', advanced: 'خيارات متقدمة', blockedList: 'العناصر المحجوبة',
    adblock: 'حجب المتتبعات والإعلانات', aggressive: 'صارم', standard: 'قياسي', allowAll: 'السماح بالكل',
    https: 'ترقية الاتصالات إلى HTTPS', strict: 'صارم', disabled: 'متوقف',
    scripts: 'حجب السكربتات', fingerprinting: 'حجب بصمة المتصفح', popups: 'حجب النوافذ المنبثقة والإعلانات المخفية',
    popupsBlocked: 'نوافذ محجوبة',
    cookies: 'حجب الكوكيز', cookiesAll: 'الكل', cookiesCross: 'عبر المواقع', forget: 'انسني عند إغلاق هذا الموقع',
    settings: 'الإعدادات العامة للدرع', notWeb: 'الدرع يعمل على صفحات الويب (http/https).',
    engineLoading: 'جاري تحميل المحرك…', engineError: 'خطأ في المحرك',
    optionsTitle: 'إعدادات الدرع', engine: 'المحرك', listsEnabled: 'قائمة مفعّلة', builtAt: 'وقت البناء',
    lastUpdate: 'آخر تحديث للقوائم', never: 'أبداً', updateNow: 'حدّث القوائم الآن', updating: 'جاري التحديث…',
    updated: 'قوائم تم تحديثها', errors: 'أخطاء',
    defaultsTitle: 'الإعدادات الافتراضية لكل المواقع', privacyTitle: 'مزايا الخصوصية',
    debounce: 'تجاوز روابط التتبع تلقائياً (Debouncing)', queryFilter: 'إزالة معاملات التتبع من الروابط',
    gpc: 'إرسال إشارة Global Privacy Control', deAmp: 'تحويل صفحات AMP تلقائياً',
    referrers: 'تقليل الـ Referrer بين المواقع إلى أصل الموقع فقط', reduceLanguage: 'منع البصمة عن طريق اللغة',
    autoRegionalLists: 'تفعيل القائمة الإقليمية للغة المتصفح',
    twitchAdblock: 'حجب إعلانات تويتش (فيديو وبنرات البث)',
    listsTitle: 'قوائم الحجب', search: 'ابحث في القوائم…', defaultEngine: 'المحرك الافتراضي',
    customTitle: 'فلاتر مخصصة', customHint: 'بصيغة Adblock، قاعدة في كل سطر (مثل ||example.com^ أو example.com##.banner).',
    save: 'حفظ', saved: 'تم الحفظ', sitesTitle: 'إعدادات كل موقع', reset: 'إعادة تعيين', noSites: 'لا توجد تغييرات خاصة بمواقع بعد.',
    resetTitle: 'إعادة الضبط', resetHint: 'يرجّع إعدادات الدرع والخصوصية لقيم Brave الافتراضية، ويمسح إعدادات كل المواقع، ويرجّع اختيار القوائم المستورد. الفلاتر المخصصة تبقى كما هي.',
    resetAll: 'إعادة تعيين كل الإعدادات للافتراضي', resetConfirm: 'إعادة تعيين كل إعدادات الدرع للوضع الافتراضي؟ ستُمسح إعدادات كل المواقع، ولا يمكن التراجع.', resetDone: 'تمت إعادة تعيين كل الإعدادات.',
    blockedTitle: 'هذا الموقع محجوب', blockedText: 'حجب الدرع هذه الصفحة لأنها موجودة في إحدى قوائم الحجب.',
    goBack: 'رجوع', proceed: 'المتابعة على أي حال',
    httpsTitle: 'هذا الموقع لا يدعم اتصالاً آمناً',
    httpsText: 'الدرع مضبوط على ترقية HTTPS الصارمة، وتعذّر تحميل الموقع عبر HTTPS.', loadHttp: 'افتحه عبر HTTP'
  }
}

export const lang = (navigator.language || 'en').toLowerCase().startsWith('ar') ? 'ar' : 'en'
export const t = (k) => STRINGS[lang][k] ?? STRINGS.en[k] ?? k

export function localize (root = document) {
  document.documentElement.lang = lang
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr'
  for (const el of root.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n)
  for (const el of root.querySelectorAll('[data-i18n-placeholder]')) el.placeholder = t(el.dataset.i18nPlaceholder)
}

export const send = (msg) => new Promise((resolve) => chrome.runtime.sendMessage(msg, resolve))
