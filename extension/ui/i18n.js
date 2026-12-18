import { PLUS } from '../shared/edition.js'

// UI strings (Arabic / English), chosen from the browser language.
const STRINGS = {
  en: {
    shieldsUp: 'Shields are UP', shieldsDown: 'Shields are DOWN',
    shieldsUpHint: 'for this site', shieldsDownHint: 'Site not working? Shields are off for this site.',
    blocked: 'Trackers & ads blocked', advanced: 'Advanced controls', blockedList: 'Blocked resources',
    adblock: 'Trackers & ads blocking', aggressive: 'Aggressive', standard: 'Standard', allowAll: 'Allow all',
    https: 'Upgrade connections to HTTPS', strict: 'Strict', disabled: 'Disabled',
    scripts: 'Block scripts', fingerprinting: 'Block fingerprinting', popups: 'Block popups & popunders',
    popupsBlocked: 'popups blocked', openAnyway: 'Open',
    cookies: 'Block cookies', cookiesAll: 'All', cookiesCross: 'Cross-site', forget: 'Forget me when I close this site',
    settings: 'Advanced settings', notWeb: 'Shields work on web pages (http/https).',
    engineLoading: 'Loading engine…', engineError: 'Engine error',
    // reports and updates
    report: 'Report site', reportTitle: 'Report a problem with this site', reportKind: 'What’s wrong?', reportAddress: 'Address (edit it if it’s private)',
    kind_ad: 'An ad or tracker isn’t blocked', kind_broken: 'The site is broken', kind_popup: 'A popup got through', kind_cookie: 'A cookie notice shows', kind_other: 'Something else',
    reportNote: 'Opens a public GitHub issue with this address, the site’s Shields settings and your browser version. You can review it before you submit it.', reportOpen: 'Continue on GitHub',
    reportText: 'Details (optional)', reportSend: 'Send report', reportSendNote: 'Sends this address, your details, the site’s Shields settings and your extension and browser versions to the developer by email, through Web3Forms. No account needed.', reportGithub: 'Report on GitHub instead', reportSending: 'Sending…', reportSent: 'Sent. Thank you!', reportDenied: 'Not sent, because permission wasn’t given. You can report on GitHub instead.', reportFailed: 'Couldn’t send it. Try again, or report on GitHub.',
    xNote: 'Promoted posts are removed from the timeline itself, so they aren’t part of this number.',
    updates: 'Updates', updateAvailable: 'New version', updateYours: 'you have', updateLatest: 'up to date', updateChecked: 'Last checked', checkUpdate: 'Check now', updateChecking: 'Checking…', updateCheckFailed: 'Couldn’t check',
    blockersTitle: 'Other ad blockers', blockersHint: 'One ad blocker at a time works best: two can break pages and slow them down. To check, the browser asks you to let this extension see your other extensions. It only looks at their names, on this device, and never turns anything off.',
    blockersTip: 'Using another ad blocker too? One at a time works best.', blockersCheck: 'Check', blockersFound: 'Also on:', blockersAdvice: 'It’s better to keep only one ad blocker on.', blockersOpen: 'Open extensions page', dontRemind: 'Don’t remind me',
    blockersNone: 'No other ad blocker is on.', blockersDenied: 'Not checked, because permission wasn’t given.', blockersStop: 'Stop checking', blockersFirefox: 'You can turn one off under Add-ons and themes.',
    installUpdate: 'Update now', downloadUpdate: 'Download', updateNotes: 'What’s new', allReleases: 'All versions', updateCheck: 'Look for a new version once a day',
    updatePick: 'The first time, choose the folder this extension is loaded from (the one with manifest.json) and allow editing. Next time it’s one click, though the browser may ask you to allow editing again.',
    updateManual: 'Your browser doesn’t let an extension replace its own files. Download the new version and load it in place of this one.',
    updateWrongFolder: 'That isn’t the folder this extension runs from. Choose the one that contains its manifest.json.', updateDenied: 'Without permission to edit the folder, the update can’t be installed.',
    updateDownloading: 'Downloading and verifying…', updateInstalling: 'Installing', updateReloading: 'Restarting the extension…', updateFailed: 'The update wasn’t installed', updateDone: 'Updated to',
    // optional features
    pick: 'Block element', zap: 'Remove once', optional: 'Optional, off by default',
    scripts3p: 'Block third-party scripts (breaks many sites)', frames3p: 'Block third-party frames', fonts: 'Block remote fonts',
    extraTitle: 'Extra protection', extraHint: 'Ideas from uBlock Origin, AdGuard and others. Not part of Brave Shields, so all of them are off until you turn them on.',
    webrtc: 'Prevent WebRTC from leaking your local IP address', noPrefetch: 'Don’t preload links before they’re clicked', noNotifications: 'Block notification permission prompts',
    cspReports: 'Block security-policy (CSP) reports', forceEnglish: 'Ask sites for their English (US) version', noPings: 'Disable link-click pings and Chrome’s ad APIs',
    googleTitle: 'Google Search', googleHint: 'Cleans up the results page in any language. Off until you turn them on.',
    googleAi: 'Hide AI answers', googlePaa: 'Hide “People also ask”', googleAiTab: 'Hide the AI Mode tab',
    groupOn: 'Enabled', groupBrave: 'Brave', groupRegional: 'Regional', groupAdguard: 'AdGuard', groupUblock: 'uBlock Origin', groupSecurity: 'Security', groupOther: 'Other', groupCustom: 'Added by you',
    addList: 'Add list', addListPlaceholder: 'https://… address of a filter list', listAdded: 'Added', listExists: 'This list is already added.', listBadUrl: 'Enter an https:// address.', remove: 'Remove',
    missing: 'Could not download', dropped: 'rules don’t fit Chrome’s limit and only apply to element hiding. Turn off a large list to make room.',
    backupTitle: 'Backup', backupHint: 'Saves all settings, custom filters and added lists to a file.', exportBtn: 'Export', importBtn: 'Import…', imported: 'Settings restored.', importFailed: 'This file isn’t a Shields backup.',
    // options
    optionsTitle: 'Shields settings', engine: 'Engine', listsEnabled: 'lists enabled', builtAt: 'Built',
    lastUpdate: 'Last list update', never: 'never', updateNow: 'Update lists now', updating: 'Updating…',
    updated: 'Updated lists', errors: 'errors',
    defaultsTitle: 'Default settings for all sites', privacyTitle: 'Privacy features',
    debounce: 'Auto-redirect tracking URLs (debouncing)', queryFilter: 'Remove tracking parameters from URLs',
    gpc: 'Send Global Privacy Control signal', deAmp: 'Auto-redirect AMP pages',
    referrers: 'Limit cross-site referrers to the origin', reduceLanguage: 'Prevent language fingerprinting',
    autoRegionalLists: 'Enable the regional list for my browser language',
    twitchAdblock: 'Block Twitch video & display ads (stream-swap)', xAds: 'Hide ads (promoted posts) on X / Twitter',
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
    report: 'الإبلاغ عن الموقع', reportTitle: 'الإبلاغ عن مشكلة في هذا الموقع', reportKind: 'ما المشكلة؟', reportAddress: 'العنوان (عدّله إذا كان خاصاً)',
    kind_ad: 'إعلان أو متتبع لم يُحجب', kind_broken: 'الموقع لا يعمل', kind_popup: 'نافذة منبثقة لم تُحجب', kind_cookie: 'ظهر إشعار الكوكيز', kind_other: 'شيء آخر',
    reportNote: 'يفتح بلاغاً عاماً في GitHub فيه هذا العنوان وإعدادات الدرع للموقع وإصدار متصفحك. يمكنك مراجعته قبل إرساله.', reportOpen: 'المتابعة في GitHub',
    reportText: 'تفاصيل (اختياري)', reportSend: 'إرسال البلاغ', reportSendNote: 'يرسل هذا العنوان وتفاصيلك وإعدادات الدرع للموقع وإصدار الإضافة والمتصفح إلى المطوّر بالبريد عبر Web3Forms. لا يحتاج إلى حساب.', reportGithub: 'الإبلاغ عبر GitHub بدلاً من ذلك', reportSending: 'جارٍ الإرسال…', reportSent: 'تم الإرسال. شكراً لك!', reportDenied: 'لم يُرسل لعدم منح الإذن. يمكنك الإبلاغ عبر GitHub بدلاً من ذلك.', reportFailed: 'تعذّر الإرسال. حاول مجدداً أو أبلغ عبر GitHub.',
    xNote: 'تُزال المنشورات الإعلانية من الصفحة نفسها، لذلك لا تدخل في هذا العدد.',
    updates: 'التحديثات', updateAvailable: 'إصدار جديد', updateYours: 'لديك', updateLatest: 'أحدث إصدار', updateChecked: 'آخر فحص', checkUpdate: 'افحص الآن', updateChecking: 'جاري الفحص…', updateCheckFailed: 'تعذّر الفحص',
    blockersTitle: 'موانع الإعلانات الأخرى', blockersHint: 'يُفضّل تشغيل مانع إعلانات واحد فقط، فتشغيل اثنين قد يعطّل الصفحات ويبطّئها. للفحص، سيطلب المتصفح السماح لهذه الإضافة برؤية إضافاتك الأخرى. تقرأ أسماءها فقط على جهازك، ولا توقف أي شيء.',
    blockersTip: 'هل تستخدم مانع إعلانات آخر أيضاً؟ يُفضّل تشغيل واحد فقط.', blockersCheck: 'فحص', blockersFound: 'يعمل أيضاً:', blockersAdvice: 'يُفضّل إبقاء مانع إعلانات واحد فقط.', blockersOpen: 'فتح صفحة الإضافات', dontRemind: 'لا تذكّرني',
    blockersNone: 'لا يعمل أي مانع إعلانات آخر.', blockersDenied: 'لم يتم الفحص لعدم منح الإذن.', blockersStop: 'إيقاف الفحص', blockersFirefox: 'يمكنك إيقاف أحدها من «الإضافات والسمات».',
    installUpdate: 'حدّث الآن', downloadUpdate: 'تنزيل', updateNotes: 'ما الجديد', allReleases: 'كل الإصدارات', updateCheck: 'البحث عن إصدار جديد مرة كل يوم',
    updatePick: 'في المرة الأولى، اختر المجلد الذي حمّلت منه الإضافة (الذي فيه manifest.json) واسمح بالتعديل. في المرات القادمة تكفي ضغطة واحدة، وقد يطلب المتصفح السماح بالتعديل مرة أخرى.',
    updateManual: 'متصفحك لا يسمح للإضافة باستبدال ملفاتها. نزّل الإصدار الجديد وحمّله بدلاً من الحالي.',
    updateWrongFolder: 'هذا ليس المجلد الذي تعمل منه الإضافة. اختر المجلد الذي فيه ملف manifest.json الخاص بها.', updateDenied: 'لا يمكن تثبيت التحديث بدون إذن تعديل المجلد.',
    updateDownloading: 'جاري التنزيل والتحقق…', updateInstalling: 'جاري التثبيت', updateReloading: 'جاري إعادة تشغيل الإضافة…', updateFailed: 'لم يُثبَّت التحديث', updateDone: 'تم التحديث إلى',
    pick: 'حجب عنصر', zap: 'إزالة مؤقتة', optional: 'اختياري ومطفأ افتراضياً',
    scripts3p: 'حجب سكربتات المواقع الأخرى (يعطّل مواقع كثيرة)', frames3p: 'حجب إطارات المواقع الأخرى', fonts: 'حجب الخطوط الخارجية',
    extraTitle: 'حماية إضافية', extraHint: 'أفكار من uBlock Origin وAdGuard وغيرهما. ليست من Brave Shields، لذلك كلها مطفأة حتى تفعّلها.',
    webrtc: 'منع WebRTC من كشف عنوان IP المحلي', noPrefetch: 'عدم تحميل الروابط مسبقاً قبل الضغط عليها', noNotifications: 'حجب طلبات إذن الإشعارات',
    cspReports: 'حجب تقارير سياسة الأمان (CSP)', forceEnglish: 'طلب النسخة الإنجليزية (US) من المواقع', noPings: 'إيقاف إشعارات الضغط على الروابط وواجهات Chrome الإعلانية',
    googleTitle: 'بحث Google', googleHint: 'ترتيب صفحة النتائج بأي لغة. مطفأة حتى تفعّلها.',
    googleAi: 'إخفاء إجابات الذكاء الاصطناعي', googlePaa: 'إخفاء «أسئلة أخرى»', googleAiTab: 'إخفاء تبويب «وضع AI»',
    groupOn: 'المفعّلة', groupBrave: 'Brave', groupRegional: 'إقليمية', groupAdguard: 'AdGuard', groupUblock: 'uBlock Origin', groupSecurity: 'أمان', groupOther: 'أخرى', groupCustom: 'أضفتها أنت',
    addList: 'إضافة قائمة', addListPlaceholder: 'https://… رابط قائمة الحجب', listAdded: 'تمت الإضافة', listExists: 'هذه القائمة مضافة من قبل.', listBadUrl: 'أدخل رابطاً يبدأ بـ https://', remove: 'حذف',
    missing: 'تعذّر تحميل', dropped: 'قاعدة تجاوزت حد Chrome وتعمل لإخفاء العناصر فقط. أطفئ قائمة كبيرة لتوفير مساحة.',
    backupTitle: 'نسخة احتياطية', backupHint: 'تحفظ كل الإعدادات والفلاتر المخصصة والقوائم المضافة في ملف.', exportBtn: 'تصدير', importBtn: 'استيراد…', imported: 'تمت استعادة الإعدادات.', importFailed: 'هذا الملف ليس نسخة احتياطية للدرع.',
    shieldsUp: 'الدرع مُفعّل', shieldsDown: 'الدرع مُطفأ',
    shieldsUpHint: 'لهذا الموقع', shieldsDownHint: 'الموقع لا يعمل؟ الحماية متوقفة لهذا الموقع.',
    blocked: 'متتبعات وإعلانات محجوبة', advanced: 'خيارات متقدمة', blockedList: 'العناصر المحجوبة',
    adblock: 'حجب المتتبعات والإعلانات', aggressive: 'صارم', standard: 'قياسي', allowAll: 'السماح بالكل',
    https: 'ترقية الاتصالات إلى HTTPS', strict: 'صارم', disabled: 'متوقف',
    scripts: 'حجب السكربتات', fingerprinting: 'حجب بصمة المتصفح', popups: 'حجب النوافذ المنبثقة والإعلانات المخفية',
    popupsBlocked: 'نوافذ محجوبة', openAnyway: 'فتح',
    cookies: 'حجب الكوكيز', cookiesAll: 'الكل', cookiesCross: 'عبر المواقع', forget: 'انسني عند إغلاق هذا الموقع',
    settings: 'الإعدادات المتقدمة', notWeb: 'الدرع يعمل على صفحات الويب (http/https).',
    engineLoading: 'جاري تحميل المحرك…', engineError: 'خطأ في المحرك',
    optionsTitle: 'إعدادات الدرع', engine: 'المحرك', listsEnabled: 'قائمة مفعّلة', builtAt: 'وقت البناء',
    lastUpdate: 'آخر تحديث للقوائم', never: 'أبداً', updateNow: 'حدّث القوائم الآن', updating: 'جاري التحديث…',
    updated: 'قوائم تم تحديثها', errors: 'أخطاء',
    defaultsTitle: 'الإعدادات الافتراضية لكل المواقع', privacyTitle: 'مزايا الخصوصية',
    debounce: 'تجاوز روابط التتبع تلقائياً (Debouncing)', queryFilter: 'إزالة معاملات التتبع من الروابط',
    gpc: 'إرسال إشارة Global Privacy Control', deAmp: 'تحويل صفحات AMP تلقائياً',
    referrers: 'تقليل الـ Referrer بين المواقع إلى أصل الموقع فقط', reduceLanguage: 'منع البصمة عن طريق اللغة',
    autoRegionalLists: 'تفعيل القائمة الإقليمية للغة المتصفح',
    twitchAdblock: 'حجب إعلانات تويتش (فيديو وبنرات البث)', xAds: 'إخفاء الإعلانات (المنشورات المروّجة) في X / تويتر',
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
  // controls for features the plain edition doesn't have
  if (!PLUS) for (const el of root.querySelectorAll('[data-plus]')) el.remove()
  if (typeof browser !== 'undefined' && browser.runtime?.getBrowserInfo) for (const el of root.querySelectorAll('[data-chromium]')) el.remove()
  document.documentElement.lang = lang
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr'
  for (const el of root.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n)
  for (const el of root.querySelectorAll('[data-i18n-placeholder]')) el.placeholder = t(el.dataset.i18nPlaceholder)
}

export const send = (msg) => new Promise((resolve) => chrome.runtime.sendMessage(msg, resolve))
