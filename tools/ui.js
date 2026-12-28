(() => {
  'use strict';

  const E = window.CheckersEngine;
  const C = window.CheckersCountries || null;
  const A = window.CheckersAnalyzer;
  const HT = window.CheckersHowToSVG;
  const $ = id => document.getElementById(id);
  const escapeHtml = s => String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

  const APP_VERSION = E.APP_VERSION || '2.0';
  const VERSION_LABEL = APP_VERSION.startsWith('v') ? APP_VERSION : ('v' + APP_VERSION);
  const PREFS_KEY = 'checkersRoyale.prefs.v2';
  const ONBOARDING_KEY = 'checkersRoyale.onboarding.v2';
  const SESSION_STORE_KEY = 'checkersRoyale.session.v2';
  const TIMES = ['3', '5', '10', '15', '30', 'custom'];
  const LEVEL_KEYS = ['veryeasy', 'easy', 'medium', 'hard', 'extreme', 'impossible'];
  const LEVEL_ALIASES = { normal: 'medium', veryhard: 'hard', legendary: 'impossible' };
  const API_BASE = (window.CR_API_BASE || '').replace(/\/$/, '');
  const PIECE_IMG = {
    b: 'pieces/piece_black.png',
    bk: 'pieces/piece_black_king.png',
    w: 'pieces/piece_white.png',
    wk: 'pieces/piece_white_king.png'
  };
  const FIXED_SCREENS = new Set([
    's-offline', 's-online', 's-casual-match', 's-ranked', 's-leaderboard',
    's-casual-rooms', 's-casual-room-create', 's-casual-room-join',
    's-placement', 's-play-friends', 's-add-friends',
    's-account', 's-settings', 's-lang-select', 's-country',
    's-privacy', 's-how', 's-about'
  ]);
  const PARENT_SCREEN = {
    's-main': null,
    's-offline': 's-main',
    's-online': 's-main',
    's-casual-match': 's-online',
    's-ranked': 's-online',
    's-leaderboard': 's-ranked',
    's-casual-rooms': 's-online',
    's-casual-room-create': 's-casual-rooms',
    's-casual-room-join': 's-casual-rooms',
    's-play-friends': 's-online',
    's-account': 's-settings',
    's-country': 's-settings',
    's-settings': 's-main',
    's-lang-select': 's-settings',
    's-privacy': 's-settings',
    's-how': 's-main',
    's-about': 's-settings'
  };

  function diagReport(type, detail) {
    try {
      if (window.DesktopDiag && typeof window.DesktopDiag.report === 'function') {
        window.DesktopDiag.report(type, detail);
      }
    } catch (_e) {}
  }

  function storeGet(key) {
    try {
      if (window.DesktopStore && typeof window.DesktopStore.get === 'function') {
        const v = window.DesktopStore.get(key);
        if (v !== null && v !== undefined && v !== '') return String(v);
      }
    } catch (_e) {}
    try { return localStorage.getItem(key); } catch (_e) { return null; }
  }
  function storeSet(key, value) {
    const str = String(value);
    try {
      if (window.DesktopStore && typeof window.DesktopStore.set === 'function') {
        window.DesktopStore.set(key, str);
      }
    } catch (_e) {}
    try { localStorage.setItem(key, str); } catch (_e) {}
  }
  function storeRemove(key) {
    try {
      if (window.DesktopStore && typeof window.DesktopStore.remove === 'function') {
        window.DesktopStore.remove(key);
      }
    } catch (_e) {}
    try { localStorage.removeItem(key); } catch (_e) {}
  }

  let onboardingDoneCache = null;
  function isOnboardingDone() {
    if (onboardingDoneCache === null) onboardingDoneCache = storeGet(ONBOARDING_KEY) === 'done';
    return onboardingDoneCache;
  }
  function markOnboardingDone() {
    if (onboardingDoneCache === true) return;
    onboardingDoneCache = true;
    storeSet(ONBOARDING_KEY, 'done');
  }

  function preloadPieceAssets() {
    Object.values(PIECE_IMG).forEach(src => {
      try {
        const img = new Image();
        img.src = src;
      } catch (_e) {}
    });
  }

  // Session & Online state
  let authToken = null;
  let currentUser = null;
  let pendingRecovery = null; // { username, confirmToken }
  let accountForceForm = null; // null | 'login' | 'register' | 'recover'
  let afterAuthGoTo = null;
  let ws = null;
  let wsAuthed = false;
  let wsReconnectTimer = null;
  let wasWsDisconnected = false;
  let onlineWaitingRoom = null;
  let onlineWaitingMode = null; // 'casual' | 'friend'
  let inRankedQueue = false;
  let inCasualQueue = false;
  let seekingRoom = false;
  let navStack = ['s-main'];
  let matchReturnScreen = 's-main';
  let clientClockTimer = null;
  let selectedPlacement = null;
  let addFriendsReturnTo = 's-account';
  let accountReturnTo = 's-main';
  let friendSearchSeq = 0;
  let friendSearchTimer = null;
  let lastFriendSearchQuery = '';
  let pendingOutgoingInviteByFriend = new Map(); // friendId -> inviteObj
  let inviteExpireTimer = null;

  let wsPingTimer = null;
  let wsConnLevel = 'off'; // 'good' | 'fair' | 'weak' | 'off'
  let countryPickerMode = 'settings'; // 'settings' | 'onboarding'
  let pendingCountryCode = null;
  let countryChangeBusy = false;
  let countryServerOffsetMs = 0;
  let invalidSqTimer = null;
  let friendsLoadSeq = 0;
  let playFriendsLoadSeq = 0;
  let historyLoadSeq = 0;
  let leaderboardLoadSeq = 0;
  let sessionsLoadSeq = 0;
  let profileLoadSeq = 0;
  let pendingWsQueueAction = null; // 'casual' | 'ranked' | null
  let reviewRafId = null;
  let lastRvScrollIdx = null;
  let savePrefsTimer = null;
  let countrySearchTimer = null;
  let lastBoardFitKey = '';
  const busyButtons = new WeakSet();

  async function runButtonAction(btn, fn) {
    if (btn && (busyButtons.has(btn) || btn.disabled)) return undefined;
    const prevDisabled = btn ? btn.disabled : false;
    if (btn) {
      busyButtons.add(btn);
      btn.disabled = true;
      btn.classList.add('is-busy');
      btn.setAttribute('aria-busy', 'true');
    }
    try {
      return await fn();
    } finally {
      if (btn) {
        busyButtons.delete(btn);
        btn.classList.remove('is-busy');
        btn.removeAttribute('aria-busy');
        if (!prevDisabled) btn.disabled = false;
      }
    }
  }

  const SUPPORTED_LANGS = ['en', 'ar', 'es', 'fr', 'de', 'pt', 'ru', 'zh', 'ja', 'ko'];
  const LANG_NATIVE = {
    en: 'English',
    ar: 'العربية',
    es: 'Español',
    fr: 'Français',
    de: 'Deutsch',
    pt: 'Português (Brasil)',
    ru: 'Русский',
    zh: '中文（简体）',
    ja: '日本語',
    ko: '한국어'
  };
  // Preferences (persisted locally in localStorage — English is ALWAYS the first-launch default)
  const prefs = {
    lang: 'en',
    offMode: 'ai',      // 'ai' | 'pvp'
    level: 'impossible',
    color: 'white',     // 'white' | 'black' | 'random'
    time: '10',
    customMin: ''
  };

  try {
    const saved = JSON.parse(storeGet(PREFS_KEY) || 'null');
    if (saved && typeof saved === 'object') {
      if (SUPPORTED_LANGS.includes(saved.lang)) prefs.lang = saved.lang;
      if (['ai', 'pvp'].includes(saved.offMode)) prefs.offMode = saved.offMode;
      if (LEVEL_KEYS.includes(saved.level)) prefs.level = saved.level;
      else if (LEVEL_ALIASES[saved.level]) prefs.level = LEVEL_ALIASES[saved.level];
      if (['white', 'black', 'random'].includes(saved.color)) prefs.color = saved.color;
      if (TIMES.includes(saved.time)) prefs.time = saved.time;
      if (typeof saved.customMin === 'string' && /^\d{0,3}$/.test(saved.customMin)) prefs.customMin = saved.customMin;
    }
  } catch (_e) {}

  const savePrefs = (immediate = false) => {
    const flush = () => {
      savePrefsTimer = null;
      storeSet(PREFS_KEY, JSON.stringify(prefs));
    };
    if (savePrefsTimer) clearTimeout(savePrefsTimer);
    if (immediate) {
      flush();
    } else {
      savePrefsTimer = setTimeout(flush, 120);
    }
  };

  function saveSecureToken(tok) {
    authToken = tok || null;
    try {
      if (window.AndroidSecure && typeof window.AndroidSecure.saveToken === 'function') {
        if (tok) window.AndroidSecure.saveToken(tok);
        else window.AndroidSecure.clearToken();
        return;
      }
    } catch (_e) {}
    try {
      if (window.DesktopStore && typeof window.DesktopStore.set === 'function') {
        if (tok) window.DesktopStore.set(SESSION_STORE_KEY, tok);
        else window.DesktopStore.remove(SESSION_STORE_KEY);
      }
    } catch (_e) {}
  }

  function loadSecureToken() {
    try {
      if (window.AndroidSecure && typeof window.AndroidSecure.loadToken === 'function') {
        return window.AndroidSecure.loadToken() || null;
      }
    } catch (_e) {}
    try {
      if (window.DesktopStore && typeof window.DesktopStore.get === 'function') {
        return window.DesktopStore.get(SESSION_STORE_KEY) || null;
      }
    } catch (_e) {}
    return null;
  }

  // ---------- Full Translations (AR / EN / FR + ES / DE / PT / RU / TR via locales_extra.js) ----------
  // Only "Checkers Royale" stays in English across all languages.
  const T = {
    ar: {
      entryTitle: 'كيف تفضّل اللعب؟',
      entrySub: 'اختر اللعب عبر الإنترنت أو ابدأ اللعب دون إنترنت على جهازك.',
      entryOnlineDesc: 'العب ضد لاعبين حقيقيين في المباريات العادية أو المصنّفة أو مع الأصدقاء.',
      entryOfflineDesc: 'دخول فوري دون حساب للعب ضد الذكاء الاصطناعي أو مع لاعب آخر على الجهاز نفسه.',
      playOnline: 'العب أونلاين',
      playOffline: 'العب أوفلاين',
      chooseOfflineMode: 'اختر نمط اللعب دون إنترنت',
      chooseOnlineMode: 'اختر نمط اللعب عبر الإنترنت',
      switchToOnline: 'الانتقال إلى اللعب عبر الإنترنت',
      accountBtn: 'الحساب والأصدقاء',
      accountScreenTitle: 'الحساب والأصدقاء',
      friendsBtn: 'الأصدقاء',
      leaderboardBtn: 'الترتيب العالمي',
      leaderboardSub: 'أفضل 100 لاعب حسب التصنيف',
      viewLeaderboard: 'عرض الترتيب',
      refreshBtn: 'تحديث',
      lbCountFmt: 'عرض {shown} من أصل {total} لاعب مسجّل',
      myRankOutsideTop100: 'ترتيبك الشخصي (خارج أفضل 100)',
      settings: 'الإعدادات',
      how: 'طريقة اللعب',
      about: 'حول اللعبة',
      back: 'رجوع',
      close: 'إغلاق',
      startGameBtn: 'ابدأ اللعبة',
      modeAI: 'ضد الذكاء الاصطناعي',
      modeAId: 'ستة مستويات لصعوبة الذكاء الاصطناعي',
      modePvP: 'لاعبان على نفس الجهاز',
      modePvPd: 'لعب محلي دون حساب مع مراجعة بعد المباراة',
      modeCasualMatch: 'مباراة عادية',
      modeCasualMatchd: 'مطابقة تلقائية سريعة مع لاعب حقيقي دون إنشاء غرفة',
      modeRanked: 'مباراة مصنّفة',
      modeRankedd: 'تحدٍ تنافسي · 10 دقائق · نظام التصنيف والترتيب العالمي',
      modeCasualRooms: 'غرف عامة',
      modeCasualRoomsd: 'إنشاء غرفة أو انضمام تلقائي',
      modeFriend: 'اللعب مع الأصدقاء',
      modeFriendd: 'دعوة صديق مباشر أو استقبال الدعوات',
      level: 'مستوى صعوبة الذكاء الاصطناعي',
      veryeasy: 'سهل جداً', easy: 'سهل', medium: 'متوسط', hard: 'صعب', extreme: 'خارق', impossible: 'مستحيل',
      colorLabel: 'لون القطع',
      colorWhite: 'الأبيض', colorBlack: 'الأسود', colorRandom: 'عشوائي',
      time: 'مدة المباراة', min: 'د', custom: 'مخصص',
      hint: 'أعداد صحيحة من 1 إلى 180 دقيقة',
      errTime: 'أدخل عدداً صحيحاً بين 1 و180',
      exit: 'خروج', resign: 'استسلام', resignConfirmTitle: 'تأكيد الاستسلام؟', resignConfirmText: 'إذا استسلمت فستنتهي المباراة بفوز خصمك.', confirmResign: 'نعم، أستسلم', offerDraw: 'طلب تعادل', drawOfferSent: 'أُرسل طلب التعادل.', drawOfferIncoming: 'يعرض عليك خصمك التعادل. هل تقبل؟', drawOfferAccept: 'قبول التعادل', drawOfferReject: 'رفض', drawAccepted: 'قبل الخصم التعادل.', drawDeclined: 'رفض الخصم طلب التعادل.', playerActions: 'إجراءات اللاعب',
      navBack: 'السابق', navForward: 'التالي',
      viewPastBanner: 'وضع المشاهدة فقط — لا يمكن تحريك القطع ({cur}/{total})',
      returnLive: 'العودة للحالية',
      you: 'أنت', computer: 'الكمبيوتر', player1: 'اللاعب الأول', player2: 'اللاعب الثاني',
      white: 'الأبيض', black: 'الأسود',
      thinking: 'الذكاء الاصطناعي يفكر…',
      continueCapture: 'أكمل سلسلة الأسر بالقطعة نفسها',
      yourTurn: 'دورك ({side})',
      oppTurn: 'دور الخصم ({side})',
      pvpTurn: 'دور {side}',
      winTitle: 'فاز {side}!',
      drawTitle: 'تعادل!',
      guardTitle: 'خطأ في حالة الرقعة',
      guardSub: 'أُوقفت المباراة لحماية سلامة القطع. ابدأ لعبة جديدة.',
      timeOutMsg: 'انتهى الوقت — فاز الخصم بالوقت',
      drawRep: 'انتهت بالتعادل بسبب تكرار الوضعية ثلاث مرات.',
      draw80: 'انتهت بالتعادل بعد 80 نصف نقلة دون أسر أو حركة جندي.',
      winNormal: 'انتهت المباراة وفق قواعد اللعبة.',
      resignSub: 'انتهت المباراة بالاستسلام.',
      newGame: 'لعبة جديدة',
      reviewGame: 'مراجعة المباراة',
      reviewTitle: 'مراجعة المباراة',
      backToMenu: 'القائمة الرئيسية',
      xTitle: 'مغادرة المباراة؟',
      xText: 'الساعتان متوقفتان الآن. إذا خرجت إلى القائمة الرئيسية فستنتهي المباراة الحالية.',
      xLeave: 'الخروج إلى القائمة',
      xStay: 'متابعة اللعب',
      language: 'اللغة',
      on: 'تشغيل', off: 'إيقاف',
      createRoom: 'إنشاء غرفة', joinRoom: 'الانضمام إلى غرفة',
      createRoomDesc: 'اختر إعداداتك وانتظر انضمام لاعب آخر تلقائياً.',
      joinRoomDesc: 'ابحث عن غرفة عامة متاحة وانضم إليها دون رمز.',
      casualRoomsChoiceSub: 'اختر إنشاء غرفة عامة أو الانضمام إلى غرفة مفتوحة.',
      cancel: 'إلغاء', findOpponent: 'ابحث عن مباراة مصنّفة', cancelSearch: 'إلغاء البحث',
      rankedRulesNote: 'المدة المعتمدة: 10 دقائق لكل لاعب، ويُحدَّد اللون تلقائياً.',
      casualMatchDefaultNote: 'بحث تلقائي بإعدادات عادلة موحّدة (10 دقائق · لون عشوائي) دون التأثير على التصنيف.',
      connConnected: 'متصل بالخادم',
      connConnecting: 'جارٍ الاتصال بالخادم…',
      publicRoomWaitMsg: 'غرفتك العامة جاهزة — بانتظار انضمام لاعب لبدء المباراة تلقائياً بإعداداتك.',
      seekingRoomMsg: 'جارٍ البحث عن غرفة عامة متاحة…',
      friendWaitMsg: 'تم إرسال الدعوة — بانتظار قبول صديقك.',
      searchingMsg: 'جارٍ البحث عن منافس مصنّف…',
      searchingCasualMsg: 'جارٍ البحث عن خصم…',
      loginHeading: 'تسجيل الدخول',
      registerHeading: 'إنشاء حساب جديد',
      recoverHeading: 'استعادة كلمة المرور',
      loginBtn: 'تسجيل الدخول',
      registerBtn: 'إنشاء حساب',
      resetPwBtn: 'إعادة تعيين كلمة المرور',
      guestBtn: 'متابعة كضيف',
      noAccountLink: 'ليس لديك حساب؟ إنشاء حساب جديد',
      forgotPwLink: 'نسيت كلمة المرور؟',
      haveAccountLink: 'لديك حساب بالفعل؟ تسجيل الدخول',
      backToLoginLink: 'العودة إلى تسجيل الدخول',
      usernamePh: 'اسم المستخدم (3 إلى 20 حرفاً أو رقماً)',
      passwordPh: 'كلمة المرور (8 أحرف على الأقل)',
      confirmPasswordPh: 'تأكيد كلمة المرور',
      newPasswordPh: 'كلمة المرور الجديدة',
      confirmNewPasswordPh: 'تأكيد كلمة المرور الجديدة',
      oldPasswordPh: 'كلمة المرور الحالية',
      recCodePh: 'رمز الاستعادة XXXX-XXXX-XXXX-XXXX',
      errPwMismatch: 'كلمتا المرور غير متطابقتين.',
      authHint: 'دون بريد إلكتروني أو هاتف. سيظهر لك رمز استعادة مرة واحدة فقط بعد إنشاء الحساب.',
      recoverHint: 'أدخل اسم المستخدم ورمز الاستعادة المحفوظ لتعيين كلمة مرور جديدة.',
      saveRecCodeWarning: 'احفظ رمز الاستعادة هذا الآن في مكان آمن. لن يُعرض مرة أخرى، وتأكيده يلغي الجلسات والرموز القديمة.',
      savedRecCodeBtn: 'حفظت الرمز — متابعة',
      changePwBtn: 'تغيير كلمة المرور',
      logoutBtn: 'تسجيل الخروج',
      exitGuest: 'مغادرة وضع الضيف',
      saveBtn: 'حفظ',
      historyTitle: 'آخر المباريات',
      rankedHistoryTitle: 'سجل المباريات المصنّفة',
      noRankedHistory: 'لا توجد مباريات مصنّفة مسجّلة بعد.',
      noMatchesYet: 'لا توجد مباريات مسجّلة بعد.',
      noLeaderboardYet: 'لا يوجد لاعبون في قائمة المتصدرين بعد.',
      addFriendBtn: 'إضافة صديق',
      searchUserPh: 'ابحث باسم المستخدم (@username)…',
      searchBtn: 'بحث',
      sendFriendReq: 'إرسال طلب',
      reqSent: 'تم الإرسال',
      alreadyFriends: 'صديق بالفعل',
      noSearchResults: 'لم يتم العثور على المستخدم',
      invitesTitle: 'دعوات اللعب الواردة',
      requestsTitle: 'طلبات الصداقة الواردة',
      friendsListTitle: 'قائمة الأصدقاء',
      noFriendsYet: 'لا يوجد لديك أصدقاء حالياً.',
      accept: 'قبول', reject: 'رفض', remove: 'إزالة', invite: 'دعوة',
      online: 'متصل', offline: 'غير متصل',
      statusRegistered: 'حساب مسجّل',
      statusGuest: 'حساب ضيف',
      statusSignedOut: 'غير مسجل الدخول',
      needLogin: 'يرجى تسجيل الدخول للمتابعة.',
      needAccountFriends: 'نظام الأصدقاء متاح للحسابات المسجلة فقط.',
      needAccountRanked: 'المباراة المصنّفة تتطلب حساباً مسجلاً.',
      privacyTitle: 'الخصوصية والأمان',
      privacySummarySub: 'حالة الاتصال، طلبات الصداقة، وأمان الحساب',
      privAccountHeading: 'خصوصية الحساب',
      privGuestNote: 'سجّل الدخول بحساب لتعديل إعدادات الخصوصية وعرض الجلسات النشطة.',
      showOnlineStatusLbl: 'إظهار حالة الاتصال',
      showOnlineStatusDesc: 'عند إيقافه، لن يظهر اتصالك للآخرين، مع بقاء اللعب عبر الإنترنت متاحاً بشكل طبيعي.',
      privFriendReqHeading: 'طلبات الصداقة',
      allowFriendReqLbl: 'السماح بطلبات الصداقة',
      allowFriendReqDesc: 'عند إيقافه، لن يتمكن الآخرون من إرسال طلبات صداقة جديدة إليك. لا يؤثر ذلك على أصدقائك الحاليين.',
      accountSecurityHeading: 'أمان الحساب',
      activeSessionsDesc: 'الأجهزة والجلسات المسجّلة حالياً في حسابك.',
      currentSessionBadge: 'هذا الجهاز',
      noOtherSessionsNote: 'لا توجد جلسات أخرى نشطة حالياً.',
      guestsNoSessionsNote: 'لا توجد جلسات محفوظة لحساب الضيف.',
      signOutOtherDevices: 'تسجيل الخروج من الأجهزة الأخرى',
      otherDevicesSignedOut: 'تم إنهاء الجلسات الأخرى بنجاح.',
      sessionDeviceWeb: 'متصفح / تطبيق ويب',
      sessionStartedLbl: 'بدأت في',
      privacyInfoHeading: 'معلومات الخصوصية',
      privacyInfoText: 'تخزّن Checkers Royale البيانات اللازمة فقط لتشغيل حسابك واللعب عبر الإنترنت. تبقى تفضيلات اللغة والمنطقة والتنسيق محفوظة محلياً على جهازك ولا تُغيّر توقيت الخادم أو ساعات المباراة.',
      openingStageLabel: 'مرحلة الافتتاحية',
      rvTabMoves: 'النقلات',
      rvTabSummary: 'الملخص',
      rvShowBest: 'إظهار الأفضل',
      rvHideBest: 'إخفاء الأفضل',
      rvBestLine: 'الخط الأفضل',
      rvReturnOrig: 'العودة للوضعية',
      rvPlay: 'تشغيل',
      rvPause: 'إيقاف',
      rvKeyMoments: 'اللحظات الحاسمة',
      rvNoMoments: 'لا توجد لحظات حاسمة إضافية في هذه المباراة.',
      rvAccuracy: 'الدقة',
      rvAvgLoss: 'متوسط الفقد',
      rvBestMoves: 'أفضل نقلات',
      rvSideWhite: 'الأبيض',
      rvSideBlack: 'الأسود',
      rvBestLineLabel: 'أفضل استمرار',
      rvEvalGain: 'التغير',
      rvEvalAfter: 'التقييم',
      rvLineStepInfo: 'عرض الخط المقترح (خطوة {step}/{total})',
      rvEvalFullMatch: 'تطور أفضلية المباراة كاملة',
      rvMatchTotals: 'إجمالي تصنيفات المباراة',
      rvTryMoves: 'تجربة نقلات',
      rvExitTry: 'إيقاف التجربة',
      rvSbUndo: 'تراجع',
      rvSbRedo: 'إعادة',
      rvSbReset: 'الأصلية',
      rvSbTurnW: 'دور الأبيض',
      rvSbTurnB: 'دور الأسود',
      rvSbPlies: '{n} نقلة تجريبية',
      rvSbLegExp: 'تجريبية',
      rvSbLegBest: 'الأفضل',
      rvSbLegOpp: 'رد الخصم',
      rvSbLegLine: 'أفضل خط',
      rvSbVsOrig: 'الأصلية: {orig} ({origEval}) مقابل التجريبية: {trial} ({trialEval})',
      rvSbThreatInfo: 'تهديد: {t}',
      rvSbCapAvail: 'فرص أسر متاحة: {n}',
      rvSbPromoReady: 'توجد فرصة ترقية!',
      rvSbPromoDone: 'ترقية إلى ملك طائر!',
      rvSbGameOver: 'انتهت المباراة في هذا المسار التجريبي.',
      rvSbHint: 'اضغط على أي قطعة لصاحب الدور لتجربة نقلة بديلة أو رد مختلف للخصم.',
      rvSbOppReply: 'أفضل رد للخصم',
      rvPcBestList: 'أفضل نقلاته',
      rvPcWorstList: 'أكثر أخطائه تأثيراً',
      rvPcNone: 'لا يوجد',
      htChAll: 'الكل',
      htChBasics: 'الأساسيات',
      htChCaptures: 'الأسر',
      htChKings: 'الملك والنهاية',
      htChModes: 'الأوضاع',
      htStep0: 'قبل الأسر',
      htStep1: '1. للأمام',
      htStep2: '2. للخلف',
      htStepReset: 'إعادة',
      analyzing: 'جارٍ تحليل النقلات: {done} من {total}',
      analysisDone: 'اكتمل التحليل ({total} نقلة)',
      startPos: 'بداية المباراة',
      bestWas: 'الأفضل',
      played: 'اللعب',
      movesWord: 'نقلة',
      oppDisconn: 'انقطع اتصال الخصم — أمامه 60 ثانية للعودة والساعة مستمرة.',
      wsDisconn: 'انقطع الاتصال بالخادم — جارٍ إعادة المحاولة…',
      wsReconn: 'عاد الاتصال بالخادم بنجاح.',
      sessionRevoked: 'انتهت صلاحية الجلسة — يرجى تسجيل الدخول مجدداً.',
      inviteReceivedMsg: 'لديك دعوة لعب من {name}',
      friendAcceptedMsg: 'قبل {name} طلب الصداقة',
      inviteDeclinedMsg: 'رفض الخصم الدعوة.',
      roomJoinedMsg: 'انضم خصم — بدأت المباراة!',
      matchFoundMsg: 'تم العثور على خصم — بدأت المباراة!',
      inviteSentMsg: 'تم إرسال الدعوة بنجاح.',
      aboutDesc: 'لعبة داما 8×8 مع الملك الطائر والأسر الإجباري وأسر الجندي (الأسر الأول للأمام فقط، ثم في جميع الاتجاهات القطرية الأربعة خلال السلسلة)، وستة مستويات لصعوبة الذكاء الاصطناعي، وأنماط لعب عبر الإنترنت ودون إنترنت.',
      versionLabel: 'الإصدار',
      copyrightLabel: '© 2026 Checkers Royale',
      rNames: { Royal: 'ملكية', Masterpiece: 'تحفة', Excellent: 'ممتازة', Solid: 'سليمة', Mistake: 'خطأ', Blunder: 'خطأ فادح', Opening: 'افتتاحية' },
      rDescs: {
        Royal: 'أقوى نقلة تكتيكية أو حاسمة في الموقف.',
        Masterpiece: 'نقلة مبدعة تصنع أفضلية كبيرة غير واضحة.',
        Excellent: 'نقلة قوية جداً تحافظ على الأفضلية أو تبنيها.',
        Solid: 'نقلة آمنة ومنطقية تحافظ على توازن الموقف.',
        Mistake: 'نقلة غير دقيقة تمنح الخصم أفضلية ملموسة.',
        Blunder: 'خطأ كبير يكلف قطعة أو يخسر الموقف.',
        Opening: 'علامة لمرحلة الافتتاحية فقط ولا تلغي تقييم جودة النقلة.'
      },
      modeLabels: { ai: 'البوت', pvp: 'لاعبان محلياً', ranked: 'مباراة مصنّفة', casual_match: 'مباراة عادية', casual: 'غرفة عامة', friend: 'مع صديق' },
      statsW: 'فوز', statsL: 'خسارة', statsD: 'تعادل', eloLbl: 'التصنيف', globalRankLbl: 'الترتيب العالمي',
      pwUpdated: 'تم تحديث كلمة المرور بنجاح.',
      changeDisplayNameBtn: 'تغيير اسم العرض',
      displayNamePh: 'اسم العرض الجديد (1 إلى 30 حرفاً)',
      displayNameHint: 'يتغيّر اسم العرض فقط ويبقى اسم المستخدم (@username) ثابتاً.',
      displayNameUpdated: 'تم تحديث اسم العرض بنجاح.',
      errInvalidDisplayName: 'أدخل اسم عرض بين 1 و30 حرفاً دون رموز غير مسموحة.',
      aboutOverviewTitle: 'نظرة عامة',
      aboutFeaturesTitle: 'المزايا الفعلية في الإصدار',
      aboutFeatures: [
        'داما 8×8 بقواعد الملك الطائر والأسر الإجباري، حيث يتحرك الجندي ويبدأ أسره الأول للأمام فقط، ثم يكمل الأسر المتعدد في الاتجاهات الأربعة مع الترقية الفورية.',
        'لعب عبر الإنترنت: مباراة عادية، مباراة مصنّفة بتصنيف ELO وترتيب عالمي، غرف عامة، والعب مع الأصدقاء.',
        'لعب دون إنترنت: 6 مستويات للذكاء الاصطناعي ونمط لاعبين على نفس الجهاز.',
        'مراجعة المباراة مع تقييمات نقلات خاصة بالداما وتنقل قراءة فقط بين الوضعيات.',
        'دعم كامل لـ 10 لغات (الإنجليزية، العربية، الإسبانية، الفرنسية، الألمانية، البرتغالية (البرازيل)، الروسية، الصينية، اليابانية، الكورية) مع إعدادات اللغة والمنطقة ومركز الأمان والخصوصية.'
      ],
      aboutInfoTitle: 'معلومات الإصدار',
      reqSentToast: 'تم إرسال طلب الصداقة.',
      colorPrefs: { white: 'الأبيض', black: 'الأسود', random: 'عشوائي' },
      moveRejected: 'نقلة غير مسموحة.',
      genericErr: 'تعذر إتمام الطلب. حاول مرة أخرى.',
      placementScreenTitle: 'تحديد المستوى',
      placementTitle: 'كيف تصف خبرتك في لعبة الداما؟',
      placementDesc: 'اختر الوصف الذي يناسب خبرتك الحالية في اللعبة.',
      placementConfirm: 'تأكيد ومتابعة',
      expOptions: [
        { key: 'complete_beginner', title: 'مبتدئ تماماً', desc: 'لم ألعب الداما من قبل، أو بالكاد أعرف طريقة اللعب.' },
        { key: 'very_beginner', title: 'مبتدئ جداً', desc: 'أعرف القواعد الأساسية، لكنني ما زلت أتعلم كيف تسير اللعبة.' },
        { key: 'beginner', title: 'مبتدئ', desc: 'لعبت بضع مباريات، لكن خبرتي ما زالت محدودة.' },
        { key: 'beginner_intermediate', title: 'مبتدئ متوسط', desc: 'أفهم الأسر والترقية والتخطيط البسيط، لكنني ما زلت أرتكب أخطاء كثيرة.' },
        { key: 'intermediate', title: 'متوسط', desc: 'ألعب بانتظام وأفهم الاستراتيجيات الأساسية وكيفية توقّع نقلات الخصم.' },
        { key: 'advanced', title: 'متقدم', desc: 'لدي خبرة جيدة، وأفهم استراتيجيات متعددة وأخطط لعدة نقلات قادمة.' },
        { key: 'expert', title: 'خبير', desc: 'لدي خبرة واسعة وأتقن التكتيكات المتقدمة والتوليفات واللعب الاستراتيجي.' }
      ],
      pfSubtitle: 'ادعُ أصدقاءك للعب Checkers Royale.',
      addFriendsBtn: 'إضافة أصدقاء',
      searchSectionTitle: 'بحث',
      pymkTitle: 'أشخاص قد تعرفهم',
      suggestedThrough: 'مقترح عبر {name}',
      noFriendsYet: 'لا يوجد لديك أصدقاء بعد.',
      noSearchResults: 'لم يتم العثور على المستخدم',
      invitePending: 'معلّقة',
      inviteExpiredMsg: 'انتهت صلاحية الدعوة.',
      mutualFriendToast: 'أصبحتما صديقين!',
      ariaGame: 'اللعبة',
      ariaBoard: 'رقعة الداما',
      ariaNav: 'التنقل بين النقلات',
      ariaReview: 'مراجعة المباراة',
      ariaAccount: 'الحساب',
      ariaMinutes: 'الدقائق',
      ariaClear: 'مسح',
      accountMgmtTitle: 'إدارة الحساب',
      accountMgmtDesc: 'يمكنك حذف حسابك وجميع بياناتك الشخصية نهائياً من هنا.',
      deleteAccBtn: 'حذف الحساب',
      deleteAccConfirmTitle: 'حذف الحساب؟',
      deleteAccConfirmBody: 'هل أنت متأكد من رغبتك في حذف حسابك نهائياً؟ لا يمكن التراجع عن هذا الإجراء.',
      accountDeletedMsg: 'تم حذف حسابك نهائياً.',
      deletedUserLabel: 'مستخدم محذوف',
      modeFriends: 'اللعب مع الأصدقاء',
      secPrivTitle: 'مركز الأمان والخصوصية',
      secPrivSub: 'خصوصية الحساب، أمان الجلسات، رمز الاستعادة، ومعلومات الحماية',
      accountSettingsTitle: 'الحساب',
      accountSettingsSub: 'الملف الشخصي، الأصدقاء، سجل المباريات، وتسجيل الخروج',
      languageLabel: 'اللغة',
      creatorLabel: 'صانع اللعبة',
      creatorRole: 'صانع اللعبة',
      inviteToPlayBtn: 'دعوة للعب',
      totalMatchesLbl: 'المباريات',
      winRateLbl: 'نسبة الفوز',
      displayNameEditLabel: 'اسم العرض',
      recoveryCodeTitle: 'رمز الاستعادة',
      regenRecoveryBtn: 'إعادة إنشاء رمز الاستعادة',
      recoveryCodeHashedNote: 'يُخزَّن رمز الاستعادة الحالي على هيئة قيمة تجزئة، لذلك لا يمكن عرضه مجدداً. يمكنك إصدار رمز جديد بعد تأكيد كلمة المرور الحالية، وسيلغي ذلك الرمز القديم فوراً.',
      regenRecoveryPwPh: 'أدخل كلمة المرور الحالية للتأكيد',
      regenRecoveryConfirm: 'إصدار رمز جديد',
      regenRecoveryNewTitle: 'رمز الاستعادة الجديد (يُعرض مرة واحدة فقط)',
      regenRecoverySavedBtn: 'تم حفظ الرمز الجديد',
      regenRecoverySuccess: 'تم إصدار رمز استعادة جديد وإلغاء الرمز السابق.',
      errPwRequired: 'يرجى إدخال كلمة المرور الحالية.',
      sessionMgmtTitle: 'الجلسات النشطة',
      revokeConfirmTitle: 'تسجيل الخروج من الجلسات الأخرى؟',
      revokeConfirmBody: 'سيتم إنهاء جميع الجلسات الأخرى المسجّلة على حسابك مع إبقاء هذا الجهاز متصلاً.',
      revokeConfirmBtn: 'إنهاء الجلسات الأخرى',
      accProtectionTitle: 'حماية الحساب',
      openSessionsBtn: 'إدارة الجلسات النشطة',
      secInfoTitle: 'معلومات الأمان',
      secInfoBullets: [
        'تُخزَّن كلمات المرور ورموز الاستعادة على هيئة قيم تجزئة، ولا تُحفظ كنص صريح.',
        'يؤدي تغيير كلمة المرور إلى إنهاء جميع الجلسات الأخرى تلقائياً.',
        'لا توجد ميزة إشعارات تسجيل الدخول حالياً لعدم توفر خدمة إرسال تنبيهات بريدية أو فورية.'
      ],
      privacyInfoBullets: [
        'بيانات الحساب المحفوظة: اسم المستخدم (@username)، اسم العرض، بيانات الدخول المخزّنة على هيئة قيم تجزئة، وتاريخ إنشاء الحساب.',
        'بيانات اللعب: سجل المباريات، التصنيف التنافسي (ELO)، قائمة الأصدقاء وطلبات الصداقة، وحالة إعدادات الخصوصية.',
        'تفضيلات الجهاز: اللغة والمنطقة الزمنية وتنسيق التاريخ والوقت تبقى في جهازك فقط.',
        'ملاحظات الترجمة المرسلة تُحفظ للمراجعة دون ربطها بأي طرف خارجي.'
      ],
      countryTitle: 'الدولة',
      countrySub: 'اختر دولتك يدوياً. يظهر العلم فقط بجانب اسمك، ويمكن تغيير الدولة مرة واحدة كل 30 يوماً.',
      countryPickerTitle: 'اختيار الدولة',
      countrySearchPh: 'ابحث عن دولة…',
      countryNone: 'لم يتم اختيار دولة',
      countryUpdated: 'تم تحديث الدولة.',
      countryNoResults: 'لم يتم العثور على دول مطابقة.',
      countryStepTitle: 'اختر دولتك (مطلوب)',
      countryStepSub: 'اختيار يدوي مطلوب لحسابك. يمكن تغيير الدولة مرة واحدة فقط كل 30 يوماً.',
      regCountryLabel: 'الدولة (مطلوب)',
      regCountryPlaceholder: 'اختر دولتك…',
      errCountryRequired: 'يجب اختيار دولة لإكمال إنشاء الحساب.',
      errServerCountryFlowOutdated: 'الخادم المتصل يستخدم إصداراً قديماً ما زال يطلب الدولة أثناء إنشاء الحساب. يرجى إعادة نشر الخادم (Cloudflare Worker) ليعمل اختيار الدولة بعد تحديد المستوى.',
      countryCannotClear: 'لا يمكن ترك الدولة فارغة.',
      countryUnchanged: 'هذه هي دولتك الحالية بالفعل.',
      countryUpdateFailed: 'تعذّر حفظ تغيير الدولة. لم يتم احتساب أي مهلة.',
      countryCooldownBlocked: 'لا يمكنك تغيير دولتك إلا مرة واحدة كل 30 يوماً.',
      countryCooldownTitle: 'تغيير الدولة متاح كل 30 يوماً',
      countryCooldownRemainLbl: 'الوقت المتبقي',
      countryCooldownNextLbl: 'أقرب موعد متاح للتغيير',
      countryTimeFmt: '{d} يوم · {h} ساعة · {m} دقيقة',
      countryConfirmTitle: 'تأكيد تغيير الدولة؟',
      countryConfirmBody: 'سيتم تغيير دولتك إلى {country}. بعد الحفظ لن تتمكن من تغييرها مرة أخرى قبل مرور 30 يوماً كاملة.',
      countryConfirmBtn: 'تأكيد التغيير',
      selectLanguageBtn: 'اختيار اللغة',
      activeSessionsTitle: 'الجلسات النشطة',
      devicePhone: 'هاتف',
      deviceTablet: 'جهاز لوحي',
      deviceDesktop: 'كمبيوتر',
      disconnectWin: 'انقطع اتصال الخصم — فزت!',
      disconnectLoss: 'خسرت بسبب انقطاع الاتصال.',
      connGood: 'اتصال جيد',
      connFair: 'اتصال متوسط',
      connWeak: 'اتصال ضعيف',
      connOff: 'غير متصل',
      regenCodeBtn: 'رمز جديد',
      regenCodeOk: 'تم تحديث رمز الغرفة.',
      editPwLabel: 'كلمة المرور',
      editBtn: 'تعديل'
    },
    en: {
      entryTitle: 'How do you like to play?',
      entrySub: 'Choose Online play or start Offline immediately on this device.',
      entryOnlineDesc: 'Play real opponents in Casual, Ranked Match, or with Friends.',
      entryOfflineDesc: 'No account needed — play vs Bot or Local 2-Player.',
      playOnline: 'Play Online',
      playOffline: 'Play Offline',
      chooseOfflineMode: 'Choose an offline mode',
      chooseOnlineMode: 'Choose an online mode',
      switchToOnline: 'Switch to Play Online',
      accountBtn: 'Account & Friends',
      accountScreenTitle: 'Account & Friends',
      friendsBtn: 'Friends',
      leaderboardBtn: 'Global Leaderboard',
      leaderboardSub: 'Top 100 players by ELO',
      viewLeaderboard: 'View Top 100',
      refreshBtn: 'Refresh',
      lbCountFmt: 'Showing {shown} of {total} registered players',
      myRankOutsideTop100: 'Your rank (outside Top 100)',
      settings: 'Settings',
      how: 'How to Play',
      about: 'About',
      back: 'Back',
      close: 'Close',
      startGameBtn: 'Start Game',
      modeAI: 'vs Bot',
      modeAId: 'Six Bot difficulty levels',
      modePvP: 'Two Players (Local)',
      modePvPd: 'Local play without an account',
      modeCasualMatch: 'Casual Match',
      modeCasualMatchd: 'Instant auto-matchmaking against a real opponent',
      modeRanked: 'Ranked Match',
      modeRankedd: 'Competitive · 10 min · ELO & Global Leaderboard',
      modeCasualRooms: 'Casual Rooms',
      modeCasualRoomsd: 'Create a public room or auto-join',
      modeFriend: 'Play with Friends',
      modeFriendd: 'Invite a friend directly',
      level: 'Bot Difficulty',
      veryeasy: 'Very Easy', easy: 'Easy', medium: 'Medium', hard: 'Hard', extreme: 'Extreme', impossible: 'Impossible',
      colorLabel: 'Piece Color',
      colorWhite: 'White', colorBlack: 'Black', colorRandom: 'Random',
      time: 'Match Time', min: 'min', custom: 'Custom',
      hint: 'Whole minutes from 1 to 180',
      errTime: 'Enter a whole number between 1 and 180',
      exit: 'Exit', resign: 'Resign', resignConfirmTitle: 'Resign from this game?', resignConfirmText: 'If you resign, your opponent wins the match.', confirmResign: 'Yes, resign', offerDraw: 'Offer Draw', drawOfferSent: 'Draw offer sent.', drawOfferIncoming: 'Your opponent offered a draw. Do you accept?', drawOfferAccept: 'Accept Draw', drawOfferReject: 'Decline', drawAccepted: 'Your opponent accepted the draw.', drawDeclined: 'Your opponent declined the draw.', playerActions: 'Player actions',
      navBack: 'Back', navForward: 'Forward',
      viewPastBanner: 'Read-only history view ({cur}/{total})',
      returnLive: 'Back to live',
      you: 'You', computer: 'Bot', player1: 'Player 1', player2: 'Player 2',
      white: 'White', black: 'Black',
      thinking: 'Bot is thinking…',
      continueCapture: 'Continue capturing with the same piece',
      yourTurn: 'Your turn ({side})',
      oppTurn: 'Opponent’s turn ({side})',
      pvpTurn: '{side} to move',
      winTitle: '{side} wins!',
      drawTitle: 'Draw!',
      guardTitle: 'Board state error',
      guardSub: 'Match halted to protect piece integrity. Start a new game.',
      timeOutMsg: 'Time expired — opponent wins on time',
      drawRep: 'Draw by threefold repetition.',
      draw80: 'Draw after 80 half-moves without a capture or man move.',
      winNormal: 'The game ended under the rules.',
      resignSub: 'Match ended by resignation.',
      newGame: 'New Game', reviewGame: 'Game Review', reviewTitle: 'Game Review', backToMenu: 'Main Menu',
      xTitle: 'Leave match?',
      xText: 'Both clocks are paused. Leaving to the main menu will end this match.',
      xLeave: 'Exit to Menu', xStay: 'Continue Playing',
      language: 'Language',
      on: 'On', off: 'Off',
      createRoom: 'Create Room', joinRoom: 'Join Room',
      createRoomDesc: 'Choose settings and wait for an opponent to join.',
      joinRoomDesc: 'Auto-join an open public room with no code required.',
      casualRoomsChoiceSub: 'Choose whether to create a public room or join an open one.',
      cancel: 'Cancel', findOpponent: 'Find Ranked Match', cancelSearch: 'Cancel Search',
      rankedRulesNote: 'Ranked standard: 10 minutes per player, random color.',
      casualMatchDefaultNote: 'Direct matchmaking using fair default settings (10 min · random color).',
      connConnected: 'Connected to server',
      connConnecting: 'Connecting to server…',
      publicRoomWaitMsg: 'Your public room is ready — waiting for another player to auto-join.',
      seekingRoomMsg: 'Searching for an open public room…',
      friendWaitMsg: 'Invite sent — waiting for your friend to accept.',
      searchingMsg: 'Searching for a ranked opponent…',
      searchingCasualMsg: 'Searching for an opponent…',
      loginHeading: 'Sign In', registerHeading: 'Create Account', recoverHeading: 'Reset Password',
      loginBtn: 'Sign In', registerBtn: 'Create Account', resetPwBtn: 'Reset Password',
      guestBtn: 'Continue as Guest',
      noAccountLink: 'Don’t have an account? Create one',
      forgotPwLink: 'Forgot password?',
      haveAccountLink: 'Already have an account? Sign In',
      backToLoginLink: 'Back to Sign In',
      usernamePh: 'Username (3-20 letters/digits)', passwordPh: 'Password (min 8 chars)',
      confirmPasswordPh: 'Confirm password', newPasswordPh: 'New password',
      confirmNewPasswordPh: 'Confirm new password', oldPasswordPh: 'Current password',
      recCodePh: 'Recovery Code XXXX-XXXX-XXXX-XXXX', errPwMismatch: 'Passwords do not match.',
      authHint: 'No email or phone required. A one-time Recovery Code appears after registration.',
      recoverHint: 'Enter your username and saved Recovery Code to set a new password.',
      saveRecCodeWarning: 'Save this Recovery Code securely now. Confirming revokes old sessions and codes.',
      savedRecCodeBtn: 'I saved the code — Continue',
      changePwBtn: 'Change Password', logoutBtn: 'Sign Out', exitGuest: 'Leave Guest Session', saveBtn: 'Save',
      historyTitle: 'Recent Matches', rankedHistoryTitle: 'Ranked Match History',
      noRankedHistory: 'No ranked matches yet.', noMatchesYet: 'No matches yet.',
      noLeaderboardYet: 'No ranked players yet.',
      addFriendBtn: 'Add Friend', searchUserPh: 'Search by @username…', searchBtn: 'Search',
      sendFriendReq: 'Add', reqSent: 'Sent', alreadyFriends: 'Friends',
      noSearchResults: 'User not found.',
      invitesTitle: 'Game Invites', requestsTitle: 'Incoming Requests', friendsListTitle: 'My Friends',
      noFriendsYet: "You don't have any friends yet.",
      accept: 'Accept', reject: 'Reject', remove: 'Remove', invite: 'Invite',
      online: 'Online', offline: 'Offline',
      statusRegistered: 'Registered Account', statusGuest: 'Guest Account', statusSignedOut: 'Not signed in',
      needLogin: 'Please sign in to continue.',
      needAccountFriends: 'Friends are available for registered accounts only.',
      needAccountRanked: 'Ranked Match requires a registered account.',
      privacyTitle: 'Privacy & Security',
      privacySummarySub: 'Online visibility, friend requests, and account security',
      privAccountHeading: 'Account Privacy',
      privGuestNote: 'Sign in with a registered account to manage privacy settings and active sessions.',
      showOnlineStatusLbl: 'Show Online Status',
      showOnlineStatusDesc: 'When off, others cannot see whether you are online. Online play continues normally.',
      privFriendReqHeading: 'Friend Requests',
      allowFriendReqLbl: 'Allow Friend Requests',
      allowFriendReqDesc: 'When off, other players cannot send you new friend requests. Existing friends are unaffected.',
      accountSecurityHeading: 'Account Security',
      activeSessionsDesc: 'Devices and sessions currently signed in to your account.',
      currentSessionBadge: 'This device',
      noOtherSessionsNote: 'No other active sessions right now.',
      guestsNoSessionsNote: 'Guest sessions do not have saved device sessions.',
      signOutOtherDevices: 'Sign out other devices',
      otherDevicesSignedOut: 'Signed out all other devices.',
      sessionDeviceWeb: 'Web / App session',
      sessionStartedLbl: 'Signed in',
      privacyInfoHeading: 'Privacy Information',
      privacyInfoText: 'Checkers Royale stores only the data needed to operate your account and online play. Language, time zone, and format preferences stay locally on your device and never alter server timestamps or match clocks.',
      openingStageLabel: 'Opening Stage',
      rvTabMoves: 'Moves',
      rvTabSummary: 'Summary',
      rvShowBest: 'Show Best',
      rvHideBest: 'Hide Best',
      rvBestLine: 'Best Line',
      rvReturnOrig: 'Return to Game',
      rvPlay: 'Play',
      rvPause: 'Pause',
      rvKeyMoments: 'Key Moments',
      rvNoMoments: 'No major turning points recorded in this game.',
      rvAccuracy: 'Accuracy',
      rvAvgLoss: 'Avg loss',
      rvBestMoves: 'Best moves',
      rvSideWhite: 'White',
      rvSideBlack: 'Black',
      rvBestLineLabel: 'Best line',
      rvEvalGain: 'Change',
      rvEvalAfter: 'Eval',
      rvLineStepInfo: 'Previewing best line ({step}/{total})',
      rvEvalFullMatch: 'Full match evaluation graph',
      rvMatchTotals: 'Full match totals',
      rvTryMoves: 'Try Moves',
      rvExitTry: 'Exit Try',
      rvSbUndo: 'Undo',
      rvSbRedo: 'Redo',
      rvSbReset: 'Original',
      rvSbTurnW: 'White to move',
      rvSbTurnB: 'Black to move',
      rvSbPlies: '{n} trial moves',
      rvSbLegExp: 'Trial move',
      rvSbLegBest: 'Best move',
      rvSbLegOpp: 'Opp. reply',
      rvSbLegLine: 'Best line',
      rvSbVsOrig: 'Orig: {orig} ({origEval}) vs Trial: {trial} ({trialEval})',
      rvSbThreatInfo: 'Threat: {t}',
      rvSbCapAvail: 'Captures available: {n}',
      rvSbPromoReady: 'Promotion available!',
      rvSbPromoDone: 'Promoted to Flying King!',
      rvSbGameOver: 'Game over in this trial line.',
      rvSbHint: 'Tap any piece of the side to move to try alternative moves or replies.',
      rvSbOppReply: 'Best reply',
      rvPcBestList: 'Best moves',
      rvPcWorstList: 'Biggest mistakes',
      rvPcNone: 'None',
      htChAll: 'All',
      htChBasics: 'Basics',
      htChCaptures: 'Captures',
      htChKings: 'Kings & End',
      htChModes: 'Modes',
      htStep0: 'Start',
      htStep1: '1. Forward',
      htStep2: '2. Backward',
      htStepReset: 'Reset',
      analyzing: 'Analyzing moves: {done}/{total}', analysisDone: 'Analysis complete ({total} moves)',
      startPos: 'Starting Position', bestWas: 'Best', played: 'Played', movesWord: 'moves',
      oppDisconn: 'Opponent disconnected — 60s to reconnect.',
      wsDisconn: 'Disconnected — reconnecting…', wsReconn: 'Reconnected to server.',
      sessionRevoked: 'Session expired. Please sign in again.',
      inviteReceivedMsg: 'Game invite from {name}',
      friendAcceptedMsg: '{name} accepted your friend request',
      inviteDeclinedMsg: 'Invite declined.',
      roomJoinedMsg: 'Opponent joined — match started!',
      matchFoundMsg: 'Opponent found — match started!',
      inviteSentMsg: 'Invite sent.',
      aboutDesc: '8×8 checkers with flying kings, mandatory capture, forward-first man captures with 4-direction multi-capture chains, six Bot difficulty levels, online & offline play.',
      versionLabel: 'Version', copyrightLabel: '© 2026 Checkers Royale',
      rNames: { Royal: 'Royal', Masterpiece: 'Masterpiece', Excellent: 'Excellent', Solid: 'Solid', Mistake: 'Mistake', Blunder: 'Blunder', Opening: 'Opening' },
      rDescs: {
        Royal: 'A decisive, top-tier tactical or winning move.',
        Masterpiece: 'An outstanding move creating a strong hidden advantage.',
        Excellent: 'A strong move that builds or keeps a clear edge.',
        Solid: 'A sound, logical move that maintains the position.',
        Mistake: 'An inaccurate move giving the opponent a clear chance.',
        Blunder: 'A serious error that loses material or the position.',
        Opening: 'Opening stage label only — never overrides move quality.'
      },
      modeLabels: { ai: 'Bot', pvp: 'Local 2P', ranked: 'Ranked Match', casual_match: 'Casual Match', casual: 'Casual Room', friend: 'Friends' },
      statsW: 'Wins', statsL: 'Losses', statsD: 'Draws', eloLbl: 'ELO', globalRankLbl: 'Global Rank',
      pwUpdated: 'Password updated.',
      changeDisplayNameBtn: 'Change Display Name',
      displayNamePh: 'New display name (1-30 characters)',
      displayNameHint: 'Only your display name changes. Your @username stays permanent.',
      displayNameUpdated: 'Display name updated.',
      errInvalidDisplayName: 'Enter a display name between 1 and 30 valid characters.',
      aboutOverviewTitle: 'Overview',
      aboutFeaturesTitle: 'Features',
      aboutFeatures: [
        '8×8 checkers with flying kings, mandatory capture, men moving forward and starting captures forward before continuing multi-captures in all 4 directions, and immediate promotion.',
        'Online play: Casual Match, Ranked Match with ELO & Global Leaderboard, Casual Rooms, and Play with Friends.',
        'Offline play: 6 Bot difficulty levels and Local 2-Player mode.',
        'Post-game Game Review with checkers-native move ratings and read-only navigation.',
        'Full 10-language support (English, Arabic, Spanish, French, German, Portuguese (Brazil), Russian, Chinese, Japanese, Korean) with Language & Region settings and Security & Privacy Center.'
      ],
      aboutInfoTitle: 'Release Info',
      reqSentToast: 'Friend request sent.',
      colorPrefs: { white: 'White', black: 'Black', random: 'Random' },
      moveRejected: 'Illegal move.', genericErr: 'Request failed. Please try again.',
      placementScreenTitle: 'Experience',
      placementTitle: 'How would you describe your checkers experience?',
      placementDesc: 'Choose the option that best describes your experience with checkers.',
      placementConfirm: 'Continue',
      expOptions: [
        { key: 'complete_beginner', title: 'Complete Beginner', desc: "I've never played checkers before, or I barely know how to play." },
        { key: 'very_beginner', title: 'Very Beginner', desc: "I know the basic rules, but I'm still learning how the game works." },
        { key: 'beginner', title: 'Beginner', desc: "I've played a few games, but I don't have much experience yet." },
        { key: 'beginner_intermediate', title: 'Beginner Intermediate', desc: 'I understand captures, promotions, and basic planning, but I still make many mistakes.' },
        { key: 'intermediate', title: 'Intermediate', desc: "I play regularly and understand basic strategies and how to anticipate my opponent's moves." },
        { key: 'advanced', title: 'Advanced', desc: 'I have good experience, understand different strategies, and can plan several moves ahead.' },
        { key: 'expert', title: 'Expert', desc: 'I have extensive experience and understand advanced tactics, combinations, and strategic play.' }
      ],
      pfSubtitle: 'Invite your friends to play Checkers Royale.',
      addFriendsBtn: 'Add Friends',
      searchSectionTitle: 'Search',
      pymkTitle: 'People You May Know',
      suggestedThrough: 'Suggested through {name}',
      noFriendsYet: "You don't have any friends yet.",
      noSearchResults: 'User not found.',
      invitePending: 'Pending',
      inviteExpiredMsg: 'Invitation expired.',
      mutualFriendToast: 'You are now friends!',
      ariaGame: 'Game',
      ariaBoard: 'Checkers board',
      ariaNav: 'Move navigation',
      ariaReview: 'Review',
      ariaAccount: 'Account',
      ariaMinutes: 'minutes',
      ariaClear: 'Clear',
      accountMgmtTitle: 'Account Management',
      accountMgmtDesc: 'Permanently delete your account and personal data.',
      deleteAccBtn: 'Delete Account',
      deleteAccConfirmTitle: 'Delete Account?',
      deleteAccConfirmBody: 'Are you sure you want to permanently delete your account? This action cannot be undone.',
      accountDeletedMsg: 'Your account has been permanently deleted.',
      deletedUserLabel: 'Deleted User',
      modeFriends: 'Play with Friends',
      secPrivTitle: 'Security & Privacy Center',
      secPrivSub: 'Account privacy, active sessions, recovery code, and protection info',
      accountSettingsTitle: 'Account',
      accountSettingsSub: 'Profile, friends, match history, and sign out',
      languageLabel: 'Language',
      creatorLabel: 'Game Creator',
      creatorRole: 'Game Creator',
      inviteToPlayBtn: 'Invite to Play',
      totalMatchesLbl: 'Matches',
      winRateLbl: 'Win Rate',
      displayNameEditLabel: 'Display Name',
      recoveryCodeTitle: 'Recovery Code',
      regenRecoveryBtn: 'Regenerate Recovery Code',
      recoveryCodeHashedNote: 'Your existing recovery code is stored as a secure hash and cannot be viewed again. You can generate a new code after confirming your current password, which immediately invalidates the old one.',
      regenRecoveryPwPh: 'Enter current password to confirm',
      regenRecoveryConfirm: 'Generate New Code',
      regenRecoveryNewTitle: 'New Recovery Code (shown once only)',
      regenRecoverySavedBtn: 'I saved the new code',
      regenRecoverySuccess: 'New recovery code generated. The previous code is now invalid.',
      errPwRequired: 'Please enter your current password.',
      sessionMgmtTitle: 'Active Sessions',
      revokeConfirmTitle: 'Log out other sessions?',
      revokeConfirmBody: 'All other signed-in sessions on your account will be ended. This device will remain signed in.',
      revokeConfirmBtn: 'Log Out Others',
      accProtectionTitle: 'Account Protection',
      openSessionsBtn: 'Manage Active Sessions',
      secInfoTitle: 'Security Information',
      secInfoBullets: [
        'Passwords and recovery codes are hashed and never stored in plain text.',
        'Changing your password automatically ends all other active sessions.',
        'Login notifications are not available because no email or push alert service is configured.'
      ],
      privacyInfoBullets: [
        'Account data stored: @username, Display Name, hashed login credentials, and account creation date.',
        'Gameplay data: match history, ELO rating, friends & friend requests, and your privacy toggle preferences.',
        'Device preferences: language, time zone, date format, and time format remain on your device only.',
        'Submitted translation feedback is stored for review and is not shared with third parties.'
      ],
      countryTitle: 'Country',
      countrySub: 'Choose your country manually. Only the flag appears beside your name, and it can be changed once every 30 days.',
      countryPickerTitle: 'Select Country',
      countrySearchPh: 'Search country…',
      countryNone: 'No country selected',
      countryUpdated: 'Country updated.',
      countryNoResults: 'No matching countries found.',
      countryStepTitle: 'Choose your country (required)',
      countryStepSub: 'Required manual choice for your account. Country can be changed once every 30 days.',
      regCountryLabel: 'Country (required)',
      regCountryPlaceholder: 'Select your country…',
      errCountryRequired: 'Please select a country to complete registration.',
      errServerCountryFlowOutdated: 'The connected server is running an outdated version that still requires country during signup. Please redeploy the server (Cloudflare Worker) so country selection runs right after experience placement.',
      countryCannotClear: 'Country cannot be left empty.',
      countryUnchanged: 'This is already your current country.',
      countryUpdateFailed: 'Failed to save country change. No cooldown was started.',
      countryCooldownBlocked: 'You can only change your country once every 30 days.',
      countryCooldownTitle: 'Country can be changed every 30 days',
      countryCooldownRemainLbl: 'Time remaining',
      countryCooldownNextLbl: 'Next allowed change',
      countryTimeFmt: '{d}d {h}h {m}m',
      countryConfirmTitle: 'Confirm country change?',
      countryConfirmBody: 'Your country will be changed to {country}. After saving, you will not be able to change it again for 30 full days.',
      countryConfirmBtn: 'Confirm Change',
      selectLanguageBtn: 'Select Language',
      activeSessionsTitle: 'Active Sessions',
      devicePhone: 'Phone',
      deviceTablet: 'Tablet',
      deviceDesktop: 'Desktop',
      disconnectWin: 'Opponent disconnected — you win!',
      disconnectLoss: 'You lost due to disconnection.',
      connGood: 'Good connection',
      connFair: 'Fair connection',
      connWeak: 'Weak connection',
      connOff: 'Disconnected',
      regenCodeBtn: 'New Code',
      regenCodeOk: 'Room code updated.',
      editPwLabel: 'Password',
      editBtn: 'Edit'
    },
    fr: {
      entryTitle: 'Comment préférez-vous jouer ?',
      entrySub: 'Choisissez en ligne ou hors ligne immédiatement.',
      entryOnlineDesc: 'Affrontez de vrais joueurs en amical, classé ou entre amis.',
      entryOfflineDesc: 'Sans compte — contre l’intelligence artificielle ou à 2 joueurs en local.',
      playOnline: 'Jouer en ligne',
      playOffline: 'Jouer hors ligne',
      chooseOfflineMode: 'Choisissez un mode hors ligne',
      chooseOnlineMode: 'Choisissez un mode en ligne',
      switchToOnline: 'Passer en ligne',
      accountBtn: 'Compte & Amis',
      accountScreenTitle: 'Compte & Amis',
      friendsBtn: 'Amis',
      leaderboardBtn: 'Classement mondial',
      leaderboardSub: 'Les 100 meilleurs joueurs selon ELO',
      viewLeaderboard: 'Voir les 100 meilleurs',
      refreshBtn: 'Actualiser',
      lbCountFmt: 'Affichage de {shown} sur {total} joueurs inscrits',
      myRankOutsideTop100: 'Votre rang (hors Top 100)',
      settings: 'Paramètres', how: 'Règles du jeu', about: 'À propos',
      back: 'Retour', close: 'Fermer', startGameBtn: 'Commencer',
      modeAI: 'Contre l’IA', modeAId: 'Six niveaux de difficulté de l’IA',
      modePvP: 'Deux joueurs (local)', modePvPd: 'Jeu local sans compte',
      modeCasualMatch: 'Partie amicale', modeCasualMatchd: 'Matchmaking auto contre un joueur réel',
      modeRanked: 'Partie classée', modeRankedd: 'Compétitif · 10 min · ELO et classement mondial',
      modeCasualRooms: 'Salons amicaux', modeCasualRoomsd: 'Créer un salon public ou rejoindre',
      modeFriend: 'Jouer avec des amis', modeFriendd: 'Inviter un ami directement',
      level: 'Difficulté de l’IA',
      veryeasy: 'Très facile', easy: 'Facile', medium: 'Moyen', hard: 'Difficile', extreme: 'Extrême', impossible: 'Impossible',
      colorLabel: 'Couleur', colorWhite: 'Blanc', colorBlack: 'Noir', colorRandom: 'Aléatoire',
      time: 'Durée', min: 'min', custom: 'Perso',
      hint: 'Minutes entières de 1 à 180', errTime: 'Entrez un entier entre 1 et 180',
      exit: 'Quitter', resign: 'Abandonner', resignConfirmTitle: 'Abandonner cette partie ?', resignConfirmText: 'Si vous abandonnez, votre adversaire remporte la partie.', confirmResign: 'Oui, abandonner', offerDraw: 'Proposer la nulle', drawOfferSent: 'Proposition de nulle envoyée.', drawOfferIncoming: 'Votre adversaire propose la nulle. Acceptez-vous ?', drawOfferAccept: 'Accepter la nulle', drawOfferReject: 'Refuser', drawAccepted: 'Votre adversaire a accepté la nulle.', drawDeclined: 'Votre adversaire a refusé la proposition de nulle.', playerActions: 'Actions du joueur',
      navBack: 'Précédent', navForward: 'Suivant',
      viewPastBanner: 'Lecture seule ({cur}/{total})', returnLive: 'Retour au direct',
      you: 'Vous', computer: 'Ordinateur', player1: 'Joueur 1', player2: 'Joueur 2',
      white: 'Blanc', black: 'Noir',
      thinking: 'L’IA réfléchit…', continueCapture: 'Continuez la rafle',
      yourTurn: 'À vous ({side})', oppTurn: 'Tour adverse ({side})', pvpTurn: 'Aux {side}',
      winTitle: 'Les {side} gagnent !', drawTitle: 'Match nul !',
      guardTitle: 'Erreur d’état du plateau', guardSub: 'La partie a été arrêtée.',
      timeOutMsg: 'Temps écoulé — victoire de l’adversaire au temps',
      drawRep: 'Nulle par triple répétition.', draw80: 'Nulle après 80 demi-coups.',
      winNormal: 'La partie est terminée.', resignSub: 'Abandon.',
      newGame: 'Nouvelle partie', reviewGame: 'Analyser', reviewTitle: 'Analyse', backToMenu: 'Menu',
      xTitle: 'Quitter la partie ?', xText: 'Les pendules sont en pause. Quitter mettra fin à la partie.',
      xLeave: 'Quitter', xStay: 'Continuer',
      language: 'Langue',
      on: 'Activé', off: 'Désactivé',
      createRoom: 'Créer un salon', joinRoom: 'Rejoindre un salon',
      createRoomDesc: 'Choisissez les réglages et attendez un joueur.',
      joinRoomDesc: 'Rejoindre automatiquement un salon public sans code.',
      casualRoomsChoiceSub: 'Choisissez de créer un salon public ou d’en rejoindre un.',
      cancel: 'Annuler', findOpponent: 'Trouver un match classé', cancelSearch: 'Annuler',
      rankedRulesNote: 'Format classé : 10 min par joueur, couleur aléatoire.',
      casualMatchDefaultNote: 'Matchmaking direct avec paramètres par défaut équitables (10 min · couleur aléatoire).',
      connConnected: 'Connecté au serveur',
      connConnecting: 'Connexion au serveur…',
      publicRoomWaitMsg: 'Salon public prêt — en attente d’un joueur.',
      seekingRoomMsg: 'Recherche d’un salon public ouvert…',
      friendWaitMsg: 'Invitation envoyée.',
      searchingMsg: 'Recherche d’un adversaire classé…', searchingCasualMsg: 'Recherche d’un adversaire…',
      loginHeading: 'Connexion', registerHeading: 'Créer un compte', recoverHeading: 'Réinitialiser',
      loginBtn: 'Connexion', registerBtn: 'Créer', resetPwBtn: 'Réinitialiser', guestBtn: 'Continuer en invité',
      noAccountLink: 'Pas de compte ? Créer un compte', forgotPwLink: 'Mot de passe oublié ?',
      haveAccountLink: 'Déjà un compte ? Connexion', backToLoginLink: 'Retour à la connexion',
      usernamePh: 'Nom (3-20 car.)', passwordPh: 'Mot de passe (8 min)',
      confirmPasswordPh: 'Confirmer', newPasswordPh: 'Nouveau mot de passe',
      confirmNewPasswordPh: 'Confirmer', oldPasswordPh: 'Mot de passe actuel',
      recCodePh: 'Code XXXX-XXXX-XXXX-XXXX', errPwMismatch: 'Les mots de passe ne correspondent pas.',
      authHint: 'Sans e-mail. Un code de récupération unique s’affichera une fois.',
      recoverHint: 'Entrez votre nom et code de récupération.',
      saveRecCodeWarning: 'Enregistrez ce code maintenant ! La confirmation révoque les anciennes sessions.',
      savedRecCodeBtn: 'Code enregistré — Continuer',
      changePwBtn: 'Changer mot de passe', logoutBtn: 'Déconnexion', exitGuest: 'Quitter invité', saveBtn: 'Enregistrer',
      historyTitle: 'Parties récentes', rankedHistoryTitle: 'Historique classé',
      noRankedHistory: 'Aucune partie classée.', noMatchesYet: 'Aucune partie.',
      noLeaderboardYet: 'Aucun joueur classé.',
      addFriendBtn: 'Ajouter', searchUserPh: 'Rechercher par @username…', searchBtn: 'Chercher',
      sendFriendReq: 'Ajouter', reqSent: 'Envoyée', alreadyFriends: 'Amis',
      noSearchResults: 'Utilisateur introuvable.',
      invitesTitle: 'Invitations', requestsTitle: 'Demandes', friendsListTitle: 'Mes amis',
      noFriendsYet: "Vous n'avez pas encore d'amis.",
      accept: 'Accepter', reject: 'Refuser', remove: 'Retirer', invite: 'Inviter',
      online: 'En ligne', offline: 'Hors ligne',
      statusRegistered: 'Compte enregistré', statusGuest: 'Invité', statusSignedOut: 'Non connecté',
      needLogin: 'Connectez-vous pour continuer.',
      needAccountFriends: 'Les amis nécessitent un compte enregistré.',
      needAccountRanked: 'Ranked Match exige un compte enregistré.',
      privacyTitle: 'Confidentialité et sécurité',
      privacySummarySub: 'Visibilité en ligne, demandes d’amis et sécurité',
      privAccountHeading: 'Confidentialité du compte',
      privGuestNote: 'Connectez-vous avec un compte inscrit pour gérer la confidentialité et les sessions actives.',
      showOnlineStatusLbl: 'Afficher le statut en ligne',
      showOnlineStatusDesc: 'Désactivé, les autres ne voient pas votre présence en ligne, sans bloquer vos parties.',
      privFriendReqHeading: 'Demandes d’amis',
      allowFriendReqLbl: 'Autoriser les demandes d’amis',
      allowFriendReqDesc: 'Désactivé, vous ne recevrez plus de nouvelles demandes. Vos amis actuels sont conservés.',
      accountSecurityHeading: 'Sécurité du compte',
      activeSessionsDesc: 'Appareils et sessions actuellement connectés à votre compte.',
      currentSessionBadge: 'Cet appareil',
      noOtherSessionsNote: 'Aucune autre session active pour le moment.',
      guestsNoSessionsNote: 'Les comptes invités n’ont pas de sessions enregistrées.',
      signOutOtherDevices: 'Déconnecter les autres appareils',
      otherDevicesSignedOut: 'Toutes les autres sessions ont été fermées.',
      sessionDeviceWeb: 'Session web / application',
      sessionStartedLbl: 'Connecté le',
      privacyInfoHeading: 'Informations de confidentialité',
      privacyInfoText: 'Checkers Royale enregistre uniquement les données nécessaires au fonctionnement du compte et du jeu en ligne. La langue, le fuseau horaire et les formats restent stockés localement sur votre appareil.',
      openingStageLabel: 'Phase d’ouverture',
      rvTabMoves: 'Coups',
      rvTabSummary: 'Résumé',
      rvShowBest: 'Voir meilleur',
      rvHideBest: 'Masquer meilleur',
      rvBestLine: 'Meilleure ligne',
      rvReturnOrig: 'Retour à la partie',
      rvPlay: 'Lecture',
      rvPause: 'Pause',
      rvKeyMoments: 'Moments clés',
      rvNoMoments: 'Aucun tournant majeur enregistré.',
      rvAccuracy: 'Précision',
      rvAvgLoss: 'Perte moy.',
      rvBestMoves: 'Meilleurs coups',
      rvSideWhite: 'Blancs',
      rvSideBlack: 'Noirs',
      rvBestLineLabel: 'Ligne optimale',
      rvEvalGain: 'Écart',
      rvEvalAfter: 'Éval.',
      rvLineStepInfo: 'Aperçu de la ligne optimale ({step}/{total})',
      rvEvalFullMatch: 'Graphique d’évaluation de la partie',
      rvMatchTotals: 'Totaux de la partie',
      rvTryMoves: 'Essayer des coups',
      rvExitTry: 'Quitter l’essai',
      rvSbUndo: 'Annuler',
      rvSbRedo: 'Rétablir',
      rvSbReset: 'Origine',
      rvSbTurnW: 'Trait aux Blancs',
      rvSbTurnB: 'Trait aux Noirs',
      rvSbPlies: '{n} coups d’essai',
      rvSbLegExp: 'Essai',
      rvSbLegBest: 'Meilleur',
      rvSbLegOpp: 'Réponse adv.',
      rvSbLegLine: 'Ligne opt.',
      rvSbVsOrig: 'Orig. : {orig} ({origEval}) vs Essai : {trial} ({trialEval})',
      rvSbThreatInfo: 'Menace : {t}',
      rvSbCapAvail: 'Prises possibles : {n}',
      rvSbPromoReady: 'Promotion possible !',
      rvSbPromoDone: 'Promotion en dame volante !',
      rvSbGameOver: 'Fin de partie dans cette variante.',
      rvSbHint: 'Touchez une pièce du camp au trait pour essayer une variante ou une réponse.',
      rvSbOppReply: 'Meilleure réponse',
      rvPcBestList: 'Meilleurs coups',
      rvPcWorstList: 'Plus grosses erreurs',
      rvPcNone: 'Aucun',
      htChAll: 'Tout',
      htChBasics: 'Bases',
      htChCaptures: 'Prises',
      htChKings: 'Dames & Fin',
      htChModes: 'Modes',
      htStep0: 'Départ',
      htStep1: '1. Avant',
      htStep2: '2. Arrière',
      htStepReset: 'Réinit.',
      analyzing: 'Analyse : {done}/{total}', analysisDone: 'Analyse terminée ({total} coups)',
      startPos: 'Position initiale', bestWas: 'Meilleur', played: 'Joué', movesWord: 'coups',
      oppDisconn: 'Adversaire déconnecté — 60s pour revenir.',
      wsDisconn: 'Déconnecté — reconnexion…', wsReconn: 'Reconnecté au serveur.',
      sessionRevoked: 'Session expirée. Veuillez vous reconnecter.',
      inviteReceivedMsg: 'Invitation de {name}', friendAcceptedMsg: '{name} a accepté votre demande',
      inviteDeclinedMsg: 'Invitation refusée.', roomJoinedMsg: 'Adversaire rejoint — partie lancée !',
      matchFoundMsg: 'Adversaire trouvé — partie lancée !', inviteSentMsg: 'Invitation envoyée.',
      aboutDesc: 'Dames 8×8 avec dames volantes, prise obligatoire, première prise du pion vers l’avant puis rafle dans les 4 diagonales et six niveaux de difficulté de l’IA.',
      versionLabel: 'Version', copyrightLabel: '© 2026 Checkers Royale',
      rNames: { Royal: 'Royale', Masterpiece: 'Chef-d’œuvre', Excellent: 'Excellent', Solid: 'Solide', Mistake: 'Erreur', Blunder: 'Gaffe', Opening: 'Ouverture' },
      rDescs: {
        Royal: 'Coup tactique décisif de très haut niveau.',
        Masterpiece: 'Coup brillant créant un fort avantage.',
        Excellent: 'Très bon coup qui consolide la position.',
        Solid: 'Coup sûr et logique maintenant l’équilibre.',
        Mistake: 'Imprécision donnant une chance à l’adversaire.',
        Blunder: 'Erreur grave coûtant du matériel ou la partie.',
        Opening: 'Phase d’ouverture uniquement — ne remplace pas la qualité du coup.'
      },
      modeLabels: { ai: 'IA', pvp: 'Local 2J', ranked: 'Partie classée', casual_match: 'Partie amicale', casual: 'Salon public', friend: 'Amis' },
      statsW: 'Victoires', statsL: 'Défaites', statsD: 'Nulles', eloLbl: 'ELO', globalRankLbl: 'Rang mondial',
      pwUpdated: 'Mot de passe mis à jour.',
      changeDisplayNameBtn: 'Modifier le nom affiché',
      displayNamePh: 'Nouveau nom affiché (1 à 30 caractères)',
      displayNameHint: 'Seul le nom affiché change. Votre @username reste permanent.',
      displayNameUpdated: 'Nom affiché mis à jour.',
      errInvalidDisplayName: 'Entrez un nom affiché valide de 1 à 30 caractères.',
      aboutOverviewTitle: 'Présentation',
      aboutFeaturesTitle: 'Fonctionnalités',
      aboutFeatures: [
        'Dames 8×8 avec dames volantes, prise obligatoire, pion avançant et entamant sa prise vers l’avant puis poursuivant les rafles dans les 4 diagonales, et promotion immédiate.',
        'En ligne : partie amicale, partie classée (ELO et classement mondial), salons publics et amis.',
        'Hors ligne : 6 niveaux de difficulté du Bot et mode 2 joueurs local.',
        'Analyse après partie avec évaluations propres aux dames et navigation en lecture seule.',
        'Support complet en 10 langues (anglais, arabe, espagnol, français, allemand, portugais (Brésil), russe, chinois, japonais, coréen) avec Langue & Région et Centre de sécurité.'
      ],
      aboutInfoTitle: 'Informations',
      reqSentToast: 'Demande envoyée.',
      colorPrefs: { white: 'Blanc', black: 'Noir', random: 'Aléatoire' },
      moveRejected: 'Coup illégal.', genericErr: 'Échec de la requête.',
      placementScreenTitle: 'Expérience',
      placementTitle: 'Comment décririez-vous votre expérience aux dames ?',
      placementDesc: 'Choisissez l’option qui correspond le mieux à votre expérience.',
      placementConfirm: 'Continuer',
      expOptions: [
        { key: 'complete_beginner', title: 'Grand débutant', desc: 'Je n’ai jamais joué aux dames, ou je connais à peine les règles.' },
        { key: 'very_beginner', title: 'Débutant', desc: 'Je connais les règles de base, mais j’apprends encore.' },
        { key: 'beginner', title: 'Initié', desc: 'J’ai joué quelques parties, mais j’ai encore peu d’expérience.' },
        { key: 'beginner_intermediate', title: 'Débutant intermédiaire', desc: 'Je comprends les prises, les promotions et les plans simples, mais je fais encore beaucoup d’erreurs.' },
        { key: 'intermediate', title: 'Intermédiaire', desc: 'Je joue régulièrement et je comprends les stratégies de base.' },
        { key: 'advanced', title: 'Avancé', desc: 'J’ai une bonne expérience et je peux planifier plusieurs coups à l’avance.' },
        { key: 'expert', title: 'Expert', desc: 'J’ai une grande expérience des tactiques avancées et du jeu stratégique.' }
      ],
      pfSubtitle: 'Invitez vos amis à jouer à Checkers Royale.',
      addFriendsBtn: 'Ajouter des amis',
      searchSectionTitle: 'Rechercher',
      pymkTitle: 'Personnes que vous connaissez peut-être',
      suggestedThrough: 'Suggéré via {name}',
      noFriendsYet: "Vous n'avez pas encore d'amis.",
      noSearchResults: 'Utilisateur introuvable.',
      invitePending: 'En attente',
      inviteExpiredMsg: 'Invitation expirée.',
      mutualFriendToast: 'Vous êtes maintenant amis !',
      ariaGame: 'Partie',
      ariaBoard: 'Damier',
      ariaNav: 'Navigation des coups',
      ariaReview: 'Analyse',
      ariaAccount: 'Compte',
      ariaMinutes: 'minutes',
      ariaClear: 'Effacer',
      accountMgmtTitle: 'Gestion du compte',
      accountMgmtDesc: 'Supprimez définitivement votre compte et vos données personnelles.',
      deleteAccBtn: 'Supprimer le compte',
      deleteAccConfirmTitle: 'Supprimer le compte ?',
      deleteAccConfirmBody: 'Êtes-vous sûr de vouloir supprimer définitivement votre compte ? Cette action est irréversible.',
      accountDeletedMsg: 'Votre compte a été définitivement supprimé.',
      deletedUserLabel: 'Utilisateur supprimé',
      modeFriends: 'Jouer avec des amis',
      secPrivTitle: 'Sécurité et confidentialité',
      secPrivSub: 'Confidentialité, sessions actives, code de récupération et protection',
      accountSettingsTitle: 'Compte',
      accountSettingsSub: 'Profil, amis, historique des parties et déconnexion',
      languageLabel: 'Langue',
      creatorLabel: 'Créateur du jeu',
      creatorRole: 'Créateur du jeu',
      inviteToPlayBtn: 'Inviter à jouer',
      totalMatchesLbl: 'Parties',
      winRateLbl: 'Taux de victoire',
      displayNameEditLabel: 'Nom affiché',
      recoveryCodeTitle: 'Code de récupération',
      regenRecoveryBtn: 'Régénérer le code',
      recoveryCodeHashedNote: 'Votre code actuel est stocké sous forme d’empreinte cryptographique et ne peut pas être consulté. Vous pouvez en générer un nouveau après vérification de votre mot de passe actuel ; l’ancien code sera invalidé.',
      regenRecoveryPwPh: 'Mot de passe actuel pour confirmer',
      regenRecoveryConfirm: 'Générer un nouveau code',
      regenRecoveryNewTitle: 'Nouveau code de récupération (affiché une seule fois)',
      regenRecoverySavedBtn: 'J’ai enregistré le nouveau code',
      regenRecoverySuccess: 'Nouveau code généré. L’ancien code est désactivé.',
      errPwRequired: 'Veuillez saisir votre mot de passe actuel.',
      sessionMgmtTitle: 'Sessions actives',
      revokeConfirmTitle: 'Déconnecter les autres sessions ?',
      revokeConfirmBody: 'Toutes les autres sessions actives seront fermées. Cet appareil restera connecté.',
      revokeConfirmBtn: 'Déconnecter les autres',
      accProtectionTitle: 'Protection du compte',
      openSessionsBtn: 'Gérer les sessions actives',
      secInfoTitle: 'Informations de sécurité',
      secInfoBullets: [
        'Les mots de passe et les codes de récupération sont stockés sous forme d’empreintes cryptographiques, jamais en clair.',
        'Changer votre mot de passe déconnecte automatiquement toutes les autres sessions.',
        'Les alertes de connexion ne sont pas disponibles faute de service e-mail ou push configuré.'
      ],
      privacyInfoBullets: [
        'Données du compte : @username, nom affiché, identifiants stockés sous forme d’empreintes cryptographiques et date de création.',
        'Données de jeu : historique, classement ELO, amis, demandes et préférences de confidentialité.',
        'Préférences locales : langue, fuseau horaire et formats de date/heure stockés uniquement sur votre appareil.',
        'Les retours de traduction sont enregistrés pour amélioration et ne sont pas partagés.'
      ],
      countryTitle: 'Pays',
      countrySub: 'Choisissez votre pays manuellement. Seul le drapeau apparaît à côté de votre nom. Modification possible une fois tous les 30 jours.',
      countryPickerTitle: 'Choisir un pays',
      countrySearchPh: 'Rechercher un pays…',
      countryNone: 'Aucun pays sélectionné',
      countryUpdated: 'Pays mis à jour.',
      countryNoResults: 'Aucun pays trouvé.',
      countryStepTitle: 'Choisissez votre pays (obligatoire)',
      countryStepSub: 'Choix manuel obligatoire pour votre compte. Modification possible une fois tous les 30 jours.',
      regCountryLabel: 'Pays (obligatoire)',
      regCountryPlaceholder: 'Choisissez votre pays…',
      errCountryRequired: 'Veuillez sélectionner un pays pour terminer l’inscription.',
      errServerCountryFlowOutdated: 'Le serveur connecté utilise une ancienne version qui exige encore le pays lors de l’inscription. Veuillez redéployer le serveur (Cloudflare Worker) afin que le choix du pays s’effectue après le niveau d’expérience.',
      countryCannotClear: 'Le pays ne peut pas rester vide.',
      countryUnchanged: 'C’est déjà votre pays actuel.',
      countryUpdateFailed: 'Échec de l’enregistrement du changement de pays. Aucun délai n’a commencé.',
      countryCooldownBlocked: 'Vous ne pouvez changer de pays qu’une fois tous les 30 jours.',
      countryCooldownTitle: 'Changement de pays autorisé tous les 30 jours',
      countryCooldownRemainLbl: 'Temps restant',
      countryCooldownNextLbl: 'Prochain changement possible',
      countryTimeFmt: '{d}j {h}h {m}m',
      countryConfirmTitle: 'Confirmer le changement de pays ?',
      countryConfirmBody: 'Votre pays sera changé en {country}. Après l’enregistrement, vous ne pourrez plus le modifier pendant 30 jours complets.',
      countryConfirmBtn: 'Confirmer le changement',
      selectLanguageBtn: 'Choisir la langue',
      activeSessionsTitle: 'Sessions actives',
      devicePhone: 'Téléphone',
      deviceTablet: 'Tablette',
      deviceDesktop: 'Ordinateur',
      disconnectWin: 'Adversaire déconnecté — victoire !',
      disconnectLoss: 'Défaite par déconnexion.',
      connGood: 'Bonne connexion',
      connFair: 'Connexion moyenne',
      connWeak: 'Connexion faible',
      connOff: 'Déconnecté',
      regenCodeBtn: 'Nouveau code',
      regenCodeOk: 'Code de salon mis à jour.',
      editPwLabel: 'Mot de passe',
      editBtn: 'Modifier'
    }
  };
  if (window.CheckersLocales && window.CheckersLocales.T) {
    Object.assign(T, window.CheckersLocales.T);
  }

  const t = (key, vars = {}) => {
    const pack = T[prefs.lang] || T.ar;
    const raw = (pack[key] !== undefined ? pack[key] : T.en[key]) ?? key;
    return typeof raw === 'string' ? raw.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '') : raw;
  };

  // Translate backend English errors cleanly for Arabic/French UI
  const ERR_MAP_AR = {
    'Invalid credentials.': 'اسم المستخدم أو كلمة المرور غير صحيحة.',
    'Username already taken.': 'اسم المستخدم مستخدم بالفعل.',
    'Unable to create account with that username.': 'تعذر إنشاء الحساب باسم المستخدم هذا.',
    'Username must be 3-20 characters (letters, numbers, underscore).': 'يجب أن يكون اسم المستخدم من 3 إلى 20 حرفاً أو رقماً.',
    'Username must be 3-20 letters, numbers, or underscores.': 'يجب أن يكون اسم المستخدم من 3 إلى 20 حرفاً أو رقماً أو شرطة سفلية.',
    'Password must be at least 8 characters.': 'يجب أن تتكون كلمة المرور من 8 أحرف على الأقل.',
    'Invalid recovery details.': 'بيانات الاستعادة غير صحيحة.',
    'Invalid confirmation token.': 'رمز التأكيد غير صالح.',
    'Recovery confirmation expired or invalid.': 'انتهت صلاحية تأكيد الاستعادة.',
    'Authentication required': 'يرجى تسجيل الدخول للمتابعة.',
    'Authenticate first': 'يرجى تسجيل الدخول أولاً.',
    'Invalid or revoked session': 'الجلسة غير صالحة أو منتهية — يرجى تسجيل الدخول مجدداً.',
    'Session revoked': 'تم إنهاء الجلسة — يرجى تسجيل الدخول مجدداً.',
    'Malformed message': 'رسالة غير صالحة.',
    'Guests cannot change passwords.': 'لا يمكن للضيف تغيير كلمة المرور.',
    'Guests cannot send friend invites.': 'لا يمكن للضيف إرسال دعوات اللعب.',
    'Guests cannot use friends.': 'لا يمكن للضيف استخدام قائمة الأصدقاء.',
    'Guests do not have competitive ratings.': 'لا يملك الضيف تصنيفاً تنافسياً.',
    'Guests cannot change privacy settings.': 'لا يمكن للضيف تعديل إعدادات الخصوصية.',
    'Guests cannot block users.': 'لا يمكن للضيف حظر المستخدمين.',
    'Guests do not have a registered account to delete.': 'لا يملك الضيف حساباً مسجلاً لحذفه.',
    'Account not found.': 'الحساب غير موجود.',
    'Invalid privacy setting.': 'إعداد الخصوصية غير صالح.',
    'Invalid user.': 'مستخدم غير صالح.',
    'Request not found.': 'الطلب غير موجود.',
    'Can only invite accepted friends.': 'يمكن دعوة الأصدقاء المقبولين فقط.',
    'Ranked requires a registered account.': 'المباراة المصنّفة تتطلب حساباً مسجلاً.',
    'Already in an active match.': 'لديك مباراة نشطة بالفعل.',
    'Account already has an active online match.': 'لديك مباراة نشطة بالفعل.',
    'You already have an active match.': 'لديك مباراة نشطة بالفعل.',
    'Too many login attempts. Please try again later.': 'محاولات كثيرة جداً — يرجى الانتظار قليلاً.',
    'Too many recovery attempts. Please wait.': 'محاولات استعادة كثيرة — يرجى الانتظار.',
    'Too many attempts. Please wait a moment.': 'محاولات كثيرة — يرجى الانتظار قليلاً.',
    'Too many requests.': 'طلبات كثيرة جداً — حاول لاحقاً.',
    'Cannot add yourself.': 'لا يمكنك إضافة نفسك.',
    'User not found.': 'المستخدم غير موجود.',
    'Player not found.': 'اللاعب غير موجود.',
    'Friend request already sent.': 'تم إرسال طلب الصداقة بالفعل.',
    'Friend request already exists.': 'يوجد طلب صداقة معلّق بالفعل.',
    'Already friends.': 'أنتما صديقان بالفعل.',
    'Friend is currently offline.': 'هذا الصديق غير متصل حالياً.',
    'An invitation is already pending for this friend.': 'توجد دعوة معلّقة لهذا الصديق بالفعل.',
    'Complete experience selection first.': 'يرجى تحديد مستوى الخبرة أولاً.',
    'Experience level has already been set for this account.': 'تم تحديد مستوى الخبرة لهذا الحساب مسبقاً.',
    'Invalid experience selection.': 'اختيار مستوى الخبرة غير صالح.',
    'Cannot send friend request to this user.': 'لا يمكن إرسال طلب صداقة لهذا المستخدم.',
    'Too many search requests. Please wait a moment.': 'طلبات بحث كثيرة — يرجى الانتظار لحظة.',
    'Invite not found.': 'الدعوة غير موجودة.',
    'Invite not found or expired.': 'الدعوة غير موجودة أو انتهت صلاحيتها.',
    'Invite expired.': 'انتهت صلاحية الدعوة.',
    'Room not found.': 'الغرفة غير موجودة.',
    'Room mode must be casual or friend.': 'نوع الغرفة غير صالح.',
    'Time must be an integer between 1 and 180 minutes.': 'يجب أن تكون المدة عدداً صحيحاً بين 1 و180 دقيقة.',
    'Invalid color preference.': 'تفضيل اللون غير صالح.',
    'Only host can change settings.': 'المنشئ فقط يمكنه تغيير الإعدادات.',
    'Room settings are locked once opponent has joined.': 'تُقفل إعدادات الغرفة بعد انضمام الخصم.',
    'Room is no longer waiting for a player.': 'الغرفة لم تعد بانتظار لاعب.',
    'Cannot join your own room.': 'لا يمكنك الانضمام إلى غرفتك.',
    'Cannot cancel this room.': 'لا يمكن إلغاء هذه الغرفة.',
    'Invalid time.': 'المدة غير صالحة.',
    'Invalid color.': 'اللون غير صالح.',
    'Match not found': 'المباراة غير موجودة.',
    'Match not found.': 'المباراة غير موجودة.',
    'Match is not active': 'المباراة ليست نشطة.',
    'Access denied.': 'الوصول مرفوض.',
    'Time expired': 'انتهى الوقت.',
    'Not a participant in this match': 'لست مشاركاً في هذه المباراة.',
    'Move already processed': 'تمت معالجة النقلة بالفعل.',
    'Move number mismatch': 'تعارض في ترتيب النقلات.',
    'Not your turn': 'ليس دورك الآن.',
    'Invalid board state': 'حالة الرقعة غير صالحة.',
    'Board integrity error': 'خطأ في سلامة الرقعة.',
    'Illegal move': 'نقلة غير مسموحة.',
    'Invalid move.': 'نقلة غير مسموحة.',
    'This player is not accepting friend requests.': 'هذا اللاعب لا يستقبل طلبات صداقة حالياً.',
    'Cross-origin request denied.': 'تم رفض الطلب لأسباب أمنية.',
    'Guests do not have saved sessions.': 'لا توجد جلسات محفوظة لحساب الضيف.',
    'Guests cannot change display name.': 'لا يمكن للضيف تغيير اسم العرض.',
    'Display name must be 1-30 characters without HTML or control characters.': 'يجب أن يكون اسم العرض بين 1 و30 حرفاً دون رموز غير مسموحة.',
    'New passwords do not match.': 'كلمتا المرور الجديدتان غير متطابقتين.',
    'Guests do not have recovery codes.': 'لا يملك الضيف رمز استعادة.',
    'Please enter the text that has a translation issue (1-300 characters).': 'يرجى كتابة النص المعني (1 إلى 300 حرف).',
    'Please describe the translation issue (3-1000 characters).': 'يرجى وصف ملاحظة الترجمة (3 إلى 1000 حرف).',
    'Too many feedback submissions. Please wait a moment.': 'تم إرسال ملاحظات كثيرة — يرجى الانتظار لحظة.',
    'Country is required.': 'يجب اختيار دولة لإكمال إنشاء الحساب.',
    'Country cannot be empty.': 'لا يمكن ترك الدولة فارغة.',
    'Invalid country code.': 'رمز الدولة غير صالح.',
    'This is already your current country.': 'هذه هي دولتك الحالية بالفعل.',
    'Country can only be changed once every 30 days.': 'لا يمكنك تغيير دولتك إلا مرة واحدة كل 30 يوماً.',
    'Failed to update country.': 'تعذّر حفظ تغيير الدولة. لم يتم احتساب أي مهلة.',
    'Guests cannot set a country.': 'لا يمكن للضيف تحديد دولة.'
  };

  const ERR_MAP_FR = {
    'Invalid credentials.': 'Identifiants invalides.',
    'Username already taken.': 'Ce nom d’utilisateur est déjà pris.',
    'Unable to create account with that username.': 'Impossible de créer un compte avec ce nom.',
    'Username must be 3-20 characters (letters, numbers, underscore).': 'Le nom doit contenir 3 à 20 caractères.',
    'Username must be 3-20 letters, numbers, or underscores.': 'Le nom doit contenir 3 à 20 lettres, chiffres ou tirets bas.',
    'Password must be at least 8 characters.': 'Le mot de passe doit contenir au moins 8 caractères.',
    'Invalid recovery details.': 'Informations de récupération invalides.',
    'Invalid confirmation token.': 'Jeton de confirmation invalide.',
    'Recovery confirmation expired or invalid.': 'Confirmation de récupération expirée ou invalide.',
    'Authentication required': 'Connexion requise.',
    'Authenticate first': 'Veuillez vous connecter d’abord.',
    'Invalid or revoked session': 'Session invalide ou révoquée.',
    'Session revoked': 'Session révoquée.',
    'Guests cannot change passwords.': 'Les invités ne peuvent pas changer le mot de passe.',
    'Guests cannot send friend invites.': 'Les invités ne peuvent pas inviter d’amis.',
    'Guests cannot use friends.': 'Les invités n’ont pas accès aux amis.',
    'Guests do not have competitive ratings.': 'Les invités n’ont pas de classement.',
    'Guests cannot change privacy settings.': 'Les invités ne peuvent pas modifier la confidentialité.',
    'Guests cannot block users.': 'Les invités ne peuvent pas bloquer d’utilisateurs.',
    'Guests do not have a registered account to delete.': 'Les invités n’ont pas de compte enregistré à supprimer.',
    'Account not found.': 'Compte introuvable.',
    'Can only invite accepted friends.': 'Vous ne pouvez inviter que des amis acceptés.',
    'Ranked requires a registered account.': 'La partie classée nécessite un compte inscrit.',
    'Already in an active match.': 'Vous avez déjà une partie en cours.',
    'Account already has an active online match.': 'Ce compte a déjà une partie en cours.',
    'You already have an active match.': 'Vous avez déjà une partie en cours.',
    'Too many login attempts. Please try again later.': 'Trop de tentatives. Réessayez plus tard.',
    'Too many recovery attempts. Please wait.': 'Trop de tentatives de récupération. Patientez.',
    'Too many attempts. Please wait a moment.': 'Trop de tentatives. Veuillez patienter.',
    'Too many requests.': 'Trop de requêtes.',
    'Too many search requests. Please wait a moment.': 'Trop de recherches. Veuillez patienter.',
    'Cannot add yourself.': 'Vous ne pouvez pas vous ajouter.',
    'User not found.': 'Utilisateur introuvable.',
    'Player not found.': 'Joueur introuvable.',
    'Friend request already sent.': 'Demande déjà envoyée.',
    'Friend request already exists.': 'Une demande existe déjà.',
    'Already friends.': 'Vous êtes déjà amis.',
    'Friend is currently offline.': 'Cet ami est actuellement hors ligne.',
    'An invitation is already pending for this friend.': 'Une invitation est déjà en attente pour cet ami.',
    'Complete experience selection first.': 'Veuillez d’abord choisir votre expérience.',
    'Experience level has already been set for this account.': 'Le niveau d’expérience est déjà défini.',
    'Invalid experience selection.': 'Sélection d’expérience invalide.',
    'Cannot send friend request to this user.': 'Impossible d’envoyer une demande à cet utilisateur.',
    'Invite not found.': 'Invitation introuvable.',
    'Invite not found or expired.': 'Invitation introuvable ou expirée.',
    'Invite expired.': 'Invitation expirée.',
    'Room not found.': 'Salon introuvable.',
    'Only host can change settings.': 'Seul l’hôte peut modifier les réglages.',
    'Room settings are locked once opponent has joined.': 'Les réglages sont verrouillés après l’arrivée de l’adversaire.',
    'Room is no longer waiting for a player.': 'Le salon n’attend plus de joueur.',
    'Cannot join your own room.': 'Vous ne pouvez pas rejoindre votre propre salon.',
    'Cannot cancel this room.': 'Impossible d’annuler ce salon.',
    'Match not found': 'Partie introuvable.',
    'Match not found.': 'Partie introuvable.',
    'Not your turn': 'Ce n’est pas votre tour.',
    'Illegal move': 'Coup illégal.',
    'Invalid move.': 'Coup illégal.',
    'Time expired': 'Temps écoulé.',
    'Invalid privacy setting.': 'Paramètre de confidentialité invalide.',
    'This player is not accepting friend requests.': 'Ce joueur n’accepte pas les demandes d’amis.',
    'Cross-origin request denied.': 'Requête inter-origine refusée.',
    'Guests do not have saved sessions.': 'Les invités n’ont pas de sessions enregistrées.',
    'Guests cannot change display name.': 'Les invités ne peuvent pas modifier le nom affiché.',
    'Display name must be 1-30 characters without HTML or control characters.': 'Le nom affiché doit contenir 1 à 30 caractères valides.',
    'New passwords do not match.': 'Les nouveaux mots de passe ne correspondent pas.',
    'Guests do not have recovery codes.': 'Les invités n’ont pas de code de récupération.',
    'Please enter the text that has a translation issue (1-300 characters).': 'Veuillez saisir le texte concerné (1 à 300 caractères).',
    'Please describe the translation issue (3-1000 characters).': 'Veuillez décrire le problème (3 à 1000 caractères).',
    'Too many feedback submissions. Please wait a moment.': 'Trop d’envois. Veuillez patienter.',
    'Country is required.': 'Veuillez sélectionner un pays.',
    'Country cannot be empty.': 'Le pays ne peut pas rester vide.',
    'Invalid country code.': 'Code de pays invalide.',
    'This is already your current country.': 'C’est déjà votre pays actuel.',
    'Country can only be changed once every 30 days.': 'Vous ne pouvez changer de pays qu’une fois tous les 30 jours.',
    'Failed to update country.': 'Échec de la mise à jour du pays.',
    'Guests cannot set a country.': 'Les invités ne peuvent pas définir de pays.'
  };

  function trErr(msg) {
    if (!msg) return t('genericErr');
    if (prefs.lang === 'ar' && ERR_MAP_AR[msg]) return ERR_MAP_AR[msg];
    if (prefs.lang === 'fr' && ERR_MAP_FR[msg]) return ERR_MAP_FR[msg];
    const extraErr = window.CheckersLocales && window.CheckersLocales.ERR_MAP && window.CheckersLocales.ERR_MAP[prefs.lang];
    if (extraErr && extraErr[msg]) return extraErr[msg];
    return msg;
  }

  // ---------- Date / Time Formatting (Shared for Match History & Active Sessions) ----------
  function resolvedTimeZone() {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch (_e) { return 'UTC'; }
  }

  function safeDateObj(ts) {
    if (!ts) return null;
    const d = ts instanceof Date ? ts : new Date(ts);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  function formatDate(ts) {
    const d = safeDateObj(ts);
    if (!d) return '';
    try {
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: resolvedTimeZone(),
        year: 'numeric', month: '2-digit', day: '2-digit'
      }).formatToParts(d);
      const get = k => (parts.find(p => p.type === k) || {}).value || '';
      const dd = get('day'), mm = get('month'), yyyy = get('year');
      return `${dd}/${mm}/${yyyy}`;
    } catch (_e) {
      return d.toISOString().slice(0, 10);
    }
  }

  function formatTime(ts) {
    const d = safeDateObj(ts);
    if (!d) return '';
    try {
      return new Intl.DateTimeFormat('en-US', {
        timeZone: resolvedTimeZone(),
        hour: '2-digit', minute: '2-digit',
        hour12: false
      }).format(d);
    } catch (_e) {
      return d.toISOString().slice(11, 16);
    }
  }

  function formatDateTime(ts) {
    const dt = formatDate(ts);
    const tm = formatTime(ts);
    return dt && tm ? `${dt} · ${tm}` : (dt || tm);
  }

  const sideName = s => s === 1 ? t('white') : t('black');
  const validCustom = v => /^\d+$/.test(v) && +v >= 1 && +v <= 180;
  const chosenMinutes = () => prefs.time === 'custom' ? (validCustom(prefs.customMin) ? parseInt(prefs.customMin, 10) : null) : parseInt(prefs.time, 10);

  let toastTimer = null;
  function toast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2900);
  }

  function fmtClock(ms) {
    const s = Math.max(0, Math.ceil(ms / 1000));
    if (s >= 3600) {
      const h = Math.floor(s / 3600);
      const m = Math.floor((s % 3600) / 60);
      const sec = s % 60;
      return h + ':' + String(m).padStart(2, '0') + ':' + String(sec).padStart(2, '0');
    }
    const m = Math.floor(s / 60);
    const sec = s % 60;
    return String(m).padStart(2, '0') + ':' + String(sec).padStart(2, '0');
  }

  // ---------- Game State ----------
  const G = {
    isOnline: false,
    onlineMatchId: null,
    onlineMoveNumber: 0,
    mySide: 1,
    mode: 'ai',
    difficulty: 'impossible',
    matchId: 0,
    aiToken: 0,
    board: E.initialBoard(),
    turn: 1,
    flipped: false,
    selected: null,
    activeMoves: [],
    stepIndex: 0,
    legalMoves: [],
    stepStartBoard: null,
    stepPath: [],
    stepCaps: [],
    captured: { whiteLost: 0, blackLost: 0 },
    capturedByType: { white: { men: 0, kings: 0 }, black: { men: 0, kings: 0 } },
    noProgress: 0,
    repetitions: {},
    history: [],
    lastMove: null,
    gameOver: false,
    winner: 0,
    endReason: '',
    thinking: false,
    halted: false,
    timeUp: false,
    whiteEloBefore: null,
    blackEloBefore: null,
    whiteEloAfter: null,
    blackEloAfter: null,
    whiteEloDelta: 0,
    blackEloDelta: 0,
    whiteName: '',
    blackName: '',
    whiteElo: null,
    blackElo: null,
    whiteUsername: '',
    blackUsername: '',
    whiteCountry: null,
    blackCountry: null,
    whiteDeviceType: 'desktop',
    blackDeviceType: 'desktop',
    whiteConnected: true,
    blackConnected: true,
    invalidSq: null,
    clock: { limit: 600000, rem: [600000, 600000], active: 0, last: 0, paused: false, live: false, timer: null },
    guardLog: [],
    viewIndex: null,
    reviewOpen: false,
    reviewIndex: 0,
    rvShowBest: false,
    rvTab: 'moves',
    rvPlayTimer: null,
    rvLineActive: false,
    rvLineStep: 0,
    analysisToken: 0,
    analyses: [],
    analysisSummary: null,
    analysisDone: false,
    analysisCache: new Map(),
    sb: {
      active: false,
      baseIndex: 0,
      frames: [],
      cursor: 0,
      selected: null,
      activeMoves: [],
      stepIndex: 0,
      stepBoard: null,
      stepStartBoard: null,
      stepPath: [],
      stepCaps: [],
      showBest: true,
      showLine: false,
      lineStep: 0
    },
    exitOpen: false
  };

  function isViewingPast() {
    if (G.reviewOpen) return true;
    return G.viewIndex !== null && G.viewIndex < G.history.length;
  }

  function currentNavIndex() {
    if (G.reviewOpen) return G.reviewIndex;
    if (G.viewIndex === null) return G.history.length;
    return Math.min(G.viewIndex, G.history.length);
  }

  function stopReviewPlayback() {
    if (G.rvPlayTimer) {
      clearInterval(G.rvPlayTimer);
      G.rvPlayTimer = null;
    }
    const pb = $('rvPlayBtn');
    if (pb) {
      pb.textContent = '▶';
      pb.setAttribute('aria-label', t('rvPlay') || 'Play');
      pb.title = t('rvPlay') || 'Play';
    }
  }

  function resetBestLinePreview() {
    G.rvLineActive = false;
    G.rvLineStep = 0;
  }

  function exitSandbox(silent = false) {
    G.sb.active = false;
    G.sb.frames = [];
    G.sb.cursor = 0;
    G.sb.selected = null;
    G.sb.activeMoves = [];
    G.sb.stepIndex = 0;
    G.sb.stepBoard = null;
    G.sb.stepStartBoard = null;
    G.sb.stepPath = [];
    G.sb.stepCaps = [];
    G.sb.showLine = false;
    G.sb.lineStep = 0;
    document.body.classList.remove('sandbox-active');
    if (!silent) {
      renderBoard();
      renderReviewPanel();
    }
  }

  function sbCurrentFrame() {
    if (!G.sb.active || !G.sb.frames.length) return null;
    return G.sb.frames[Math.max(0, Math.min(G.sb.frames.length - 1, G.sb.cursor))] || null;
  }

  function enterSandboxAt(index) {
    stopReviewPlayback();
    resetBestLinePreview();
    const clamped = Math.max(0, Math.min(G.history.length, index));
    G.reviewIndex = clamped;
    let baseBoard;
    let baseTurn;
    if (clamped === 0) {
      baseBoard = E.copyBoard(G.history.length ? G.history[0].boardBefore : E.initialBoard());
      baseTurn = G.history.length ? G.history[0].turn : 1;
    } else {
      const rec = G.history[clamped - 1];
      baseBoard = E.copyBoard(rec.boardAfter);
      baseTurn = -rec.turn;
    }
    const posEval = A.evaluatePosition(baseBoard, baseTurn, { depth: 2, maxMs: 130 });
    G.sb.active = true;
    G.sb.baseIndex = clamped;
    G.sb.frames = [{
      board: baseBoard,
      turn: baseTurn,
      lastMove: null,
      moveRec: null,
      analysis: null,
      posEval
    }];
    G.sb.cursor = 0;
    G.sb.selected = null;
    G.sb.activeMoves = [];
    G.sb.stepIndex = 0;
    G.sb.stepBoard = null;
    G.sb.stepStartBoard = null;
    G.sb.stepPath = [];
    G.sb.stepCaps = [];
    G.sb.showLine = false;
    G.sb.lineStep = 0;
    document.body.classList.add('sandbox-active');
    renderBoard();
    renderReviewPanel();
  }

  function setNavIndex(idx, keepPlay = false) {
    const total = G.history.length;
    const clamped = Math.max(0, Math.min(total, idx));
    if (!keepPlay) stopReviewPlayback();
    if (G.reviewOpen) {
      if (G.sb.active) exitSandbox(true);
      G.reviewIndex = clamped;
      resetBestLinePreview();
      renderBoard();
      renderNavStrip();
      renderReviewPanel();
      return;
    }
    G.viewIndex = clamped >= total ? null : clamped;
    if (G.viewIndex !== null) {
      G.selected = null;
      G.activeMoves = [];
    }
    renderBoard();
    renderNavStrip();
  }

  function renderNavStrip() {
    const total = G.history.length;
    const cur = currentNavIndex();
    $('liveFirst').disabled = cur <= 0;
    $('liveBack').disabled = cur <= 0;
    $('liveFwd').disabled = cur >= total;
    $('liveLast').disabled = cur >= total;

    const showPastBanner = !G.reviewOpen && !G.gameOver && isViewingPast();
    $('viewBanner').classList.toggle('show', showPastBanner);
    if (showPastBanner) {
      $('viewBannerText').textContent = t('viewPastBanner', { cur, total });
    }
  }

  function resolvePlayerColor(pref) {
    if (pref === 'white') return 1;
    if (pref === 'black') return -1;
    return Math.random() < 0.5 ? 1 : -1;
  }

  // ---------- Local Clock ----------
  function cIdx(s) { return s === 1 ? 0 : 1; }

  function clockCharge() {
    if (!G.clock.active || G.clock.paused || G.isOnline) return;
    const now = Date.now();
    const el = Math.max(0, now - G.clock.last);
    G.clock.last = now;
    G.clock.rem[cIdx(G.clock.active)] -= el;
  }

  function clockHalt() {
    clearTimeout(G.clock.timer);
    G.clock.timer = null;
    G.clock.active = 0;
    paintClocks();
  }

  function clockSchedule() {
    clearTimeout(G.clock.timer);
    G.clock.timer = null;
    if (!G.clock.live || !G.clock.active || G.clock.paused || G.gameOver || G.isOnline) return;
    const id = G.matchId;
    const ms = Math.max(0, Math.min(200, G.clock.rem[cIdx(G.clock.active)]));
    G.clock.timer = setTimeout(() => {
      if (id !== G.matchId) return;
      clockTick();
    }, ms);
  }

  function flagTimeLocal(lostSide) {
    if (G.gameOver || G.timeUp) return;
    G.timeUp = true;
    G.endReason = 'time';
    G.gameOver = true;
    G.winner = -lostSide;
    G.aiToken++;
    G.thinking = false;
    G.selected = null;
    G.activeMoves = [];
    G.stepIndex = 0;
    G.viewIndex = null;
    G.clock.rem[cIdx(lostSide)] = 0;
    clockHalt();
    renderGame();
    startPostGameAnalysis();
  }

  function clockTick() {
    if (G.isOnline || !G.clock.live || !G.clock.active || G.clock.paused || G.gameOver) {
      paintClocks();
      return;
    }
    clockCharge();
    if (G.clock.rem[cIdx(G.clock.active)] <= 0) {
      flagTimeLocal(G.clock.active);
      return;
    }
    paintClocks();
    clockSchedule();
  }

  function clockPause() {
    if (G.isOnline || G.clock.paused || !G.clock.live || G.gameOver) return;
    clockCharge();
    G.clock.paused = true;
    clearTimeout(G.clock.timer);
    G.clock.timer = null;
    paintClocks();
  }

  function clockResume() {
    if (G.isOnline || !G.clock.paused || !G.clock.live || G.gameOver) return;
    G.clock.paused = false;
    G.clock.last = Date.now();
    clockSchedule();
    paintClocks();
  }

  function clockSwitch() {
    if (G.isOnline || !G.clock.live) return;
    G.clock.active = G.turn;
    G.clock.last = Date.now();
    clockSchedule();
    paintClocks();
  }

  function clockReset(limitMin) {
    clearTimeout(G.clock.timer);
    G.clock.timer = null;
    G.clock.limit = limitMin * 60_000;
    G.clock.rem = [G.clock.limit, G.clock.limit];
    G.clock.paused = false;
    G.clock.live = true;
    G.clock.active = 1;
    G.clock.last = Date.now();
    clockSchedule();
    paintClocks();
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !G.isOnline && !G.clock.paused) clockTick();
  });

  function getDisplayedClocks() {
    const now = Date.now();
    let w = G.clock.rem[0];
    let b = G.clock.rem[1];
    if (!G.gameOver && G.clock.live && !G.clock.paused && G.clock.active) {
      const el = Math.max(0, now - G.clock.last);
      if (G.clock.active === 1) w -= el;
      else if (G.clock.active === -1) b -= el;
    }
    return { w: Math.max(0, w), b: Math.max(0, b) };
  }

  function paintClocks() {
    const cl = getDisplayedClocks();
    const topSide = G.flipped ? 1 : -1;
    const botSide = G.flipped ? -1 : 1;
    const setOne = (id, sd) => {
      const el = $(id);
      if (!G.clock.live) {
        el.textContent = '--:--';
        el.className = 'clock';
        return;
      }
      const ms = sd === 1 ? cl.w : cl.b;
      el.textContent = fmtClock(ms);
      const isRun = !G.gameOver && !G.clock.paused && G.clock.active === sd;
      el.className = 'clock' + (isRun ? ' run' : '') + (ms < 20_000 ? ' low' : '');
    };
    setOne('topClock', topSide);
    setOne('botClock', botSide);
  }

  // ---------- Local Match ----------
  function startLocalMatch(mode, opts = {}) {
    stopOnlineClientTimers();
    G.isOnline = false;
    G.onlineMatchId = null;
    G.onlineMoveNumber = 0;
    G.mode = mode;
    G.difficulty = opts.difficulty || prefs.level;
    const minutes = opts.minutes || chosenMinutes() || 10;
    G.mySide = resolvePlayerColor(opts.color || prefs.color);

    G.matchId++;
    G.aiToken++;
    G.board = E.initialBoard();
    G.turn = 1;
    G.flipped = (mode === 'ai' && G.mySide === -1);
    G.selected = null;
    G.activeMoves = [];
    G.stepIndex = 0;
    G.stepStartBoard = null;
    G.stepPath = [];
    G.stepCaps = [];
    G.captured = { whiteLost: 0, blackLost: 0 };
    G.noProgress = 0;
    G.repetitions = { [E.posKey(G.board, 1)]: 1 };
    G.history = [];
    G.lastMove = null;
    G.gameOver = false;
    G.winner = 0;
    G.endReason = '';
    G.thinking = false;
    G.halted = false;
    G.timeUp = false;
    G.whiteEloDelta = 0;
    G.blackEloDelta = 0;
    G.guardLog = [];
    G.exitOpen = false;
    G.viewIndex = null;
    closeReview(true);
    G.analyses = [];
    G.analysisSummary = null;
    G.analysisDone = false;
    G.analysisToken++;
    G.legalMoves = E.generateMoves(G.board, 1);

    if (mode === 'ai') {
      G.whiteName = G.mySide === 1 ? t('you') : t('computer');
      G.blackName = G.mySide === -1 ? t('you') : t('computer');
    } else {
      G.whiteName = G.mySide === 1 ? t('player1') : t('player2');
      G.blackName = G.mySide === -1 ? t('player1') : t('player2');
    }
    G.whiteUsername = '';
    G.blackUsername = '';
    G.whiteElo = null;
    G.blackElo = null;
    G.whiteCountry = null;
    G.blackCountry = null;
    G.whiteDeviceType = 'desktop';
    G.blackDeviceType = 'desktop';
    G.whiteConnected = true;
    G.blackConnected = true;
    clearInvalidSq();

    clockReset(minutes);
    matchReturnScreen = 's-offline';
    document.body.dataset.view = 'game';
    document.body.dataset.sticky = '0';
    renderGame();

    if (mode === 'ai' && G.mySide === -1) startAI();
  }

  function pushHistory(boardBefore, turn, moveObj, boardAfter) {
    G.history.push({
      moveNumber: G.history.length + 1,
      turn,
      from: moveObj.from.slice(),
      path: moveObj.path.map(p => p.slice()),
      captures: (moveObj.captures || []).map(p => p.slice()),
      promote: !!moveObj.promote,
      boardBefore: E.copyBoard(boardBefore),
      boardAfter: E.copyBoard(boardAfter),
      notation: E.formatMoveNotation(moveObj)
    });
  }

  function guardHalt(prevBoard, details) {
    G.guardLog.push(details);
    console.error('[ConservationGuard]', details);
    G.board = prevBoard;
    G.selected = null;
    G.activeMoves = [];
    G.stepIndex = 0;
    G.thinking = false;
    G.aiToken++;
    G.gameOver = true;
    G.winner = 0;
    G.halted = true;
    G.endReason = 'guard';
    G.viewIndex = null;
    clockHalt();
    renderGame();
  }

  function clearInvalidSq(skipRender = false) {
    if (invalidSqTimer) {
      clearTimeout(invalidSqTimer);
      invalidSqTimer = null;
    }
    const had = !!G.invalidSq;
    G.invalidSq = null;
    if (had && !skipRender) renderBoard();
  }

  function flashInvalidSq(r, c) {
    clearInvalidSq(true);
    G.invalidSq = { r, c, ts: Date.now() };
    renderBoard();
    invalidSqTimer = setTimeout(() => {
      invalidSqTimer = null;
      G.invalidSq = null;
      if (document.body.dataset.view === 'game') renderBoard();
    }, 500);
  }

  function choosePiece(r, c) {
    if (isViewingPast()) return;
    if (!G.board[r][c] || E.side(G.board[r][c]) !== G.turn) return;
    const options = G.legalMoves.filter(m => m.from[0] === r && m.from[1] === c);
    if (options.length) {
      clearInvalidSq(true);
      G.selected = { r, c };
      G.activeMoves = options;
      G.stepIndex = 0;
      renderBoard();
    } else {
      G.selected = null;
      G.activeMoves = [];
      G.stepIndex = 0;
      flashInvalidSq(r, c);
    }
  }

  function onSandboxCell(r, c) {
    const frame = sbCurrentFrame();
    if (!frame || !frame.board) return;
    const curBoard = G.sb.stepIndex > 0 && G.sb.stepBoard ? G.sb.stepBoard : frame.board;
    const curTurn = frame.turn;
    const legalAll = E.generateMoves(curBoard, curTurn);
    if (!legalAll.length) return;

    const p = curBoard[r][c];
    if (G.sb.selected) {
      const options = G.sb.activeMoves.filter(m => m.path[G.sb.stepIndex] && m.path[G.sb.stepIndex][0] === r && m.path[G.sb.stepIndex][1] === c);
      if (options.length) {
        if (G.sb.stepIndex === 0) {
          G.sb.stepStartBoard = E.copyBoard(frame.board);
          G.sb.stepBoard = E.copyBoard(frame.board);
          G.sb.stepPath = [];
          G.sb.stepCaps = [];
        }
        const sr = G.sb.selected.r;
        const sc = G.sb.selected.c;
        let piece = G.sb.stepBoard[sr][sc];
        const wasMan = Math.abs(piece) === 1;
        G.sb.stepBoard[sr][sc] = 0;
        const victim = options[0].captures[G.sb.stepIndex] || null;
        if (victim && G.sb.stepBoard[victim[0]][victim[1]] !== 0) {
          G.sb.stepBoard[victim[0]][victim[1]] = 0;
        }
        let promoted = false;
        if (wasMan && ((piece === 1 && r === 0) || (piece === -1 && r === 7))) {
          piece *= 2;
          promoted = true;
        }
        G.sb.stepBoard[r][c] = piece;
        G.sb.stepPath.push([r, c]);
        if (victim) G.sb.stepCaps.push(victim.slice());
        G.sb.activeMoves = options;
        G.sb.stepIndex++;
        G.sb.selected = { r, c };

        const chainDone = promoted || G.sb.activeMoves.every(m => m.path.length <= G.sb.stepIndex);
        if (chainDone) {
          const fullMove = {
            from: G.sb.activeMoves[0].from.slice(),
            path: G.sb.stepPath.slice(),
            captures: G.sb.stepCaps.slice(),
            promote: promoted
          };
          fullMove.notation = E.formatMoveNotation(fullMove);
          const beforeBoard = G.sb.stepStartBoard;
          const afterBoard = E.copyBoard(G.sb.stepBoard);
          G.sb.selected = null;
          G.sb.activeMoves = [];
          G.sb.stepIndex = 0;
          G.sb.stepBoard = null;
          G.sb.stepStartBoard = null;
          G.sb.stepPath = [];
          G.sb.stepCaps = [];
          G.sb.showLine = false;
          G.sb.lineStep = 0;

          // Truncate any redo branch, run real Checkers Royale engine analysis, append isolated frame
          const ana = A.analyzeSandboxMove(beforeBoard, curTurn, fullMove, afterBoard, {
            depth: 2,
            maxMs: 140,
            lang: prefs.lang
          });
          G.sb.frames = G.sb.frames.slice(0, G.sb.cursor + 1);
          G.sb.frames.push({
            board: afterBoard,
            turn: -curTurn,
            lastMove: { from: fullMove.from.slice(), to: fullMove.path[fullMove.path.length - 1].slice() },
            moveRec: { ...fullMove, turn: curTurn, boardBefore: beforeBoard, boardAfter: afterBoard },
            analysis: ana,
            posEval: ana.nextPos
          });
          G.sb.cursor = G.sb.frames.length - 1;
        }
        renderBoard();
        renderReviewPanel();
        return;
      }
      if (G.sb.stepIndex > 0) return;
      if (p && E.side(p) === curTurn) {
        const pieceMoves = legalAll.filter(m => m.from[0] === r && m.from[1] === c);
        if (pieceMoves.length) {
          G.sb.selected = { r, c };
          G.sb.activeMoves = pieceMoves;
          G.sb.stepIndex = 0;
        } else {
          G.sb.selected = null;
          G.sb.activeMoves = [];
        }
        renderBoard();
        return;
      }
      G.sb.selected = null;
      G.sb.activeMoves = [];
      renderBoard();
      return;
    }

    if (p && E.side(p) === curTurn) {
      const pieceMoves = legalAll.filter(m => m.from[0] === r && m.from[1] === c);
      if (pieceMoves.length) {
        G.sb.selected = { r, c };
        G.sb.activeMoves = pieceMoves;
        G.sb.stepIndex = 0;
        renderBoard();
      } else {
        flashInvalidSq(r, c);
      }
    }
  }

  function onBoardCell(r, c) {
    if (G.reviewOpen && G.sb.active) {
      onSandboxCell(r, c);
      return;
    }
    if (isViewingPast() || G.reviewOpen || G.exitOpen || G.gameOver || G.thinking) return;
    if (!G.isOnline) clockTick();
    if (G.gameOver) return;

    const canControl = G.mode === 'pvp' || (G.mode === 'ai' && G.turn === G.mySide) || (G.isOnline && G.turn === G.mySide);
    if (!canControl) return;

    const p = G.board[r][c];
    if (G.selected) {
      const options = G.activeMoves.filter(m => m.path[G.stepIndex] && m.path[G.stepIndex][0] === r && m.path[G.stepIndex][1] === c);
      if (options.length) {
        makeHumanStep(r, c, options);
        return;
      }
      if (G.stepIndex > 0) {
        return;
      }
      if (p && E.side(p) === G.turn) {
        choosePiece(r, c);
        return;
      }
      G.selected = null;
      G.activeMoves = [];
      renderBoard();
      return;
    }
    if (p && E.side(p) === G.turn) choosePiece(r, c);
  }

  function makeHumanStep(nr, nc, options) {
    const beforeStep = E.copyBoard(G.board);
    if (G.stepIndex === 0) {
      G.stepStartBoard = E.copyBoard(G.board);
      G.stepPath = [];
      G.stepCaps = [];
    }

    const r = G.selected.r, c = G.selected.c;
    let p = G.board[r][c];
    const wasMan = Math.abs(p) === 1;
    G.board[r][c] = 0;
    const victim = options[0].captures[G.stepIndex] || null;
    let didCapture = false;
    if (victim && G.board[victim[0]][victim[1]] !== 0) {
      G.board[victim[0]][victim[1]] = 0;
      didCapture = true;
      if (G.turn === 1) G.captured.blackLost++;
      else G.captured.whiteLost++;
    }
    let promoted = false;
    if (wasMan && ((p === 1 && nr === 0) || (p === -1 && nr === 7))) {
      p *= 2;
      promoted = true;
    }
    G.board[nr][nc] = p;

    const gCheck = E.guardStep(beforeStep, [r, c], [nr, nc], victim, G.board);
    if (!gCheck.ok) {
      guardHalt(beforeStep, { who: 'human', step: G.stepIndex, gCheck });
      return;
    }

    G.stepPath.push([nr, nc]);
    if (victim) G.stepCaps.push(victim.slice());
    G.lastMove = { from: [r, c], to: [nr, nc] };
    G.activeMoves = options;
    const capStepIdx = G.stepIndex;
    G.stepIndex++;

    const chainDone = promoted || G.activeMoves.every(m => m.path.length <= G.stepIndex);
    if (chainDone) {
      const fullMove = {
        from: G.activeMoves[0].from.slice(),
        path: G.stepPath.slice(),
        captures: G.stepCaps.slice(),
        promote: promoted
      };
      const boardBeforeFull = G.stepStartBoard;
      const didCapAny = G.stepCaps.length > 0;
      G.selected = null;
      G.activeMoves = [];
      G.stepIndex = 0;

      if (G.isOnline) {
        sendOnlineMove(fullMove);
        G.legalMoves = [];
        renderGame();
      } else {
        G.noProgress = (didCapAny || wasMan) ? 0 : (G.noProgress + 1);
        pushHistory(boardBeforeFull, G.turn, fullMove, G.board);
        G.viewIndex = null;
        G.turn = -G.turn;
        afterLocalTurn();
      }
    } else {
      G.selected = { r: nr, c: nc };
      renderGame();
    }
  }

  function afterLocalTurn() {
    if (G.clock.live && !G.clock.paused) {
      clockCharge();
      const mover = -G.turn;
      if (G.clock.rem[cIdx(mover)] <= 0) {
        flagTimeLocal(mover);
        return;
      }
    }
    const key = E.posKey(G.board, G.turn);
    G.repetitions[key] = (G.repetitions[key] || 0) + 1;
    const term = E.checkTerminal(G.board, G.turn, G.repetitions, G.noProgress);
    if (term.gameOver) {
      G.gameOver = true;
      G.winner = term.winner;
      G.endReason = term.reason;
      G.viewIndex = null;
      clockHalt();
      renderGame();
      startPostGameAnalysis();
      return;
    }
    G.legalMoves = term.legalMoves;
    clockSwitch();
    renderGame();
    if (G.mode === 'ai' && G.turn !== G.mySide) startAI();
  }

  function startAI() {
    const aiSide = -G.mySide;
    G.thinking = true;
    renderGame();
    const token = ++G.aiToken;
    const matchTok = G.matchId;

    setTimeout(() => {
      if (token !== G.aiToken || matchTok !== G.matchId || G.gameOver || G.turn !== aiSide || G.mode !== 'ai') return;
      if (G.exitOpen || G.clock.paused) {
        const wait = setInterval(() => {
          if (token !== G.aiToken || matchTok !== G.matchId || G.gameOver) { clearInterval(wait); return; }
          if (!G.exitOpen && !G.clock.paused) { clearInterval(wait); startAI(); }
        }, 120);
        return;
      }
      clockTick();
      if (token !== G.aiToken || G.gameOver) return;

      const aiRem = G.clock.live ? G.clock.rem[cIdx(aiSide)] : Infinity;
      const m = E.chooseAI(G.board, G.legalMoves, aiSide, G.difficulty, aiRem);

      clockTick();
      if (token !== G.aiToken || matchTok !== G.matchId || G.gameOver || G.turn !== aiSide) return;
      if (!m) {
        G.thinking = false;
        G.gameOver = true;
        G.winner = -aiSide;
        G.endReason = 'no_moves';
        G.viewIndex = null;
        clockHalt();
        renderGame();
        startPostGameAnalysis();
        return;
      }

      const before = E.copyBoard(G.board);
      const guardRes = E.guardMove(before, m);
      if (!guardRes.ok) {
        guardHalt(before, { who: 'ai', guardRes });
        return;
      }
      const mover = before[m.from[0]][m.from[1]];
      G.board = E.applyMove(before, m);
      if (m.captures.length) {
        if (aiSide === 1) G.captured.blackLost += m.captures.length;
        else G.captured.whiteLost += m.captures.length;
      }
      G.noProgress = (m.captures.length || Math.abs(mover) === 1) ? 0 : (G.noProgress + 1);
      G.lastMove = { from: m.from.slice(), to: m.path[m.path.length - 1].slice() };
      pushHistory(before, aiSide, m, G.board);
      G.thinking = false;


      G.turn = -aiSide;
      afterLocalTurn();
    }, 60);
  }

  // ---------- Exact Attached Checkers Piece PNGs (no SVG drawing, no cropping/borders) ----------
  function pieceImgHtml(isWhite, isKing) {
    const key = isWhite ? (isKing ? 'wk' : 'w') : (isKing ? 'bk' : 'b');
    return `<img class="piece-img" src="${PIECE_IMG[key]}" alt="" draggable="false">`;
  }

  function renderCoords() {
    const c = $('coords');
    const files = 'abcdefgh';
    const frag = document.createDocumentFragment();
    for (let vr = 0; vr < 8; vr++) {
      for (let vc = 0; vc < 8; vc++) {
        const r = G.flipped ? 7 - vr : vr;
        const k = G.flipped ? 7 - vc : vc;
        const dark = (r + k) % 2 === 1;
        const div = document.createElement('div');
        if (vc === 0) {
          const sp = document.createElement('span');
          sp.className = 'rk ' + (dark ? 'on-d' : 'on-l');
          sp.textContent = 8 - r;
          div.appendChild(sp);
        }
        if (vr === 7) {
          const sp = document.createElement('span');
          sp.className = 'fl ' + (dark ? 'on-d' : 'on-l');
          sp.textContent = files[k];
          div.appendChild(sp);
        }
        frag.appendChild(div);
      }
    }
    c.replaceChildren(frag);
  }

  // Bold, crisp, centered Open Book SVG for the Opening classification (exact gray badge preserved)
  function openingBookSvg(size) {
    const s = size || 24;
    return `<svg class="rv-glyph-svg rv-book-svg" viewBox="0 0 32 32" width="${s}" height="${s}" aria-hidden="true" focusable="false">` +
      `<path d="M4.4 8.2C7.8 6.8 11.8 7.0 15.05 9.1L15.05 24.2C11.8 22.5 7.9 22.4 4.4 23.6Z" fill="currentColor"/>` +
      `<path d="M27.6 8.2C24.2 6.8 20.2 7.0 16.95 9.1L16.95 24.2C20.2 22.5 24.1 22.4 27.6 23.6Z" fill="currentColor"/>` +
      `<path d="M4.0 25.5C8.1 24.2 12.1 24.5 16.0 26.6C19.9 24.5 23.9 24.2 28.0 25.5" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>` +
      `</svg>`;
  }

  // Crafted inline vector SVG glyphs for all 7 Game Review ratings (ZERO plain text/Unicode symbols!)
  function ratingGlyphSvg(ratingKey, size) {
    const s = size || 22;
    const cls = 'class="rv-glyph-svg"';
    if (ratingKey === 'Royal') {
      // Three bold tapered vector exclamation marks (!!!)
      return `<svg ${cls} viewBox="0 0 36 32" width="${s}" height="${s}" aria-hidden="true" focusable="false">` +
        `<path d="M5.4 5.2a2.2 2.2 0 0 1 4.4 0l-.7 13.8a1.5 1.5 0 0 1-3 0z" fill="currentColor"/>` +
        `<circle cx="7.6" cy="24.8" r="2.3" fill="currentColor"/>` +
        `<path d="M15.8 5.2a2.2 2.2 0 0 1 4.4 0l-.7 13.8a1.5 1.5 0 0 1-3 0z" fill="currentColor"/>` +
        `<circle cx="18" cy="24.8" r="2.3" fill="currentColor"/>` +
        `<path d="M26.2 5.2a2.2 2.2 0 0 1 4.4 0l-.7 13.8a1.5 1.5 0 0 1-3 0z" fill="currentColor"/>` +
        `<circle cx="28.4" cy="24.8" r="2.3" fill="currentColor"/>` +
        `</svg>`;
    }
    if (ratingKey === 'Masterpiece') {
      // Two bold Chess.com-style tapered graphic exclamation marks (!!)
      return `<svg ${cls} viewBox="0 0 32 32" width="${s}" height="${s}" aria-hidden="true" focusable="false">` +
        `<path d="M7.6 5.0a2.9 2.9 0 0 1 5.8 0l-1.0 13.8a1.9 1.9 0 0 1-3.8 0z" fill="currentColor"/>` +
        `<circle cx="10.5" cy="24.9" r="2.85" fill="currentColor"/>` +
        `<path d="M18.6 5.0a2.9 2.9 0 0 1 5.8 0l-1.0 13.8a1.9 1.9 0 0 1-3.8 0z" fill="currentColor"/>` +
        `<circle cx="21.5" cy="24.9" r="2.85" fill="currentColor"/>` +
        `</svg>`;
    }
    if (ratingKey === 'Excellent') {
      // Single bold centered tapered exclamation mark (!)
      return `<svg ${cls} viewBox="0 0 32 32" width="${s}" height="${s}" aria-hidden="true" focusable="false">` +
        `<path d="M12.7 4.8a3.3 3.3 0 0 1 6.6 0l-1.15 14.0a2.15 2.15 0 0 1-4.3 0z" fill="currentColor"/>` +
        `<circle cx="16" cy="25.1" r="3.15" fill="currentColor"/>` +
        `</svg>`;
    }
    if (ratingKey === 'Solid') {
      // Bold crisp vector checkmark (✓)
      return `<svg ${cls} viewBox="0 0 32 32" width="${s}" height="${s}" fill="none" stroke="currentColor" stroke-width="4.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">` +
        `<path d="M6.8 16.8 L13.2 23.2 L25.2 9.4"/>` +
        `</svg>`;
    }
    if (ratingKey === 'Mistake') {
      // Bold crisp vector question mark (?)
      return `<svg ${cls} viewBox="0 0 32 32" width="${s}" height="${s}" fill="none" aria-hidden="true" focusable="false">` +
        `<path d="M10.4 11.2 C10.4 6.6 21.6 6.4 21.6 11.6 C21.6 15.3 16.0 15.6 16.0 19.3" stroke="currentColor" stroke-width="4.0" stroke-linecap="round" stroke-linejoin="round"/>` +
        `<circle cx="16.0" cy="25.0" r="2.75" fill="currentColor"/>` +
        `</svg>`;
    }
    if (ratingKey === 'Blunder') {
      // Two bold crisp vector question marks (??)
      return `<svg ${cls} viewBox="0 0 36 32" width="${s}" height="${s}" fill="none" aria-hidden="true" focusable="false">` +
        `<path d="M5.4 11.5 C5.4 7.4 14.4 7.3 14.4 11.7 C14.4 14.9 9.9 15.3 9.9 18.7" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>` +
        `<circle cx="9.9" cy="24.5" r="2.35" fill="currentColor"/>` +
        `<path d="M21.6 11.5 C21.6 7.4 30.6 7.3 30.6 11.7 C30.6 14.9 26.1 15.3 26.1 18.7" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>` +
        `<circle cx="26.1" cy="24.5" r="2.35" fill="currentColor"/>` +
        `</svg>`;
    }
    // Opening — bold centered Open Book SVG (never diamond or text)
    return openingBookSvg(s);
  }

  function makeRatingCircle(ratingKey, sizeClass) {
    const r = A.RATINGS[ratingKey] || A.RATINGS.Solid;
    const el = document.createElement('span');
    el.className = 'rv-circle' + (sizeClass ? ' ' + sizeClass : '') +
      (ratingKey === 'Royal' ? ' is-royal' : '') +
      (ratingKey === 'Masterpiece' ? ' is-masterpiece' : '');
    el.style.background = r.badgeBg;
    el.style.color = r.badgeText;
    el.style.borderColor = r.badgeRing || 'rgba(255,255,255,.35)';
    el.setAttribute('aria-label', (t('rNames') && t('rNames')[ratingKey]) || ratingKey);
    el.innerHTML = ratingGlyphSvg(ratingKey, sizeClass === 'lg' ? 22 : 18);
    return el;
  }

  function makeRatingChip(ratingKey) {
    const r = A.RATINGS[ratingKey] || A.RATINGS.Solid;
    const chip = document.createElement('span');
    chip.className = 'rv-rating-chip' + (ratingKey === 'Royal' ? ' is-royal' : '');
    chip.style.background = r.badgeTint || 'rgba(255,255,255,.08)';
    chip.style.borderColor = r.badgeRing || 'rgba(255,255,255,.22)';
    chip.style.color = ratingKey === 'Masterpiece' ? '#fde047' : (ratingKey === 'Royal' ? '#e9d5ff' : '#f3f4f6');
    const lbl = document.createElement('span');
    lbl.className = 'rv-rating-lbl';
    lbl.textContent = (t('rNames') && t('rNames')[ratingKey]) || ratingKey;
    chip.append(makeRatingCircle(ratingKey, ''), lbl);
    return chip;
  }

  function sqCenterSvg(sq) {
    const r = G.flipped ? 7 - sq[0] : sq[0];
    const c = G.flipped ? 7 - sq[1] : sq[1];
    return [c * 100 + 50, r * 100 + 50];
  }

  function buildArrowPath(fromSq, toSq, color, dashed, headId) {
    const [x1, y1] = sqCenterSvg(fromSq);
    const [x2, y2] = sqCenterSvg(toSq);
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    const sx = x1 + ux * 16;
    const sy = y1 + uy * 16;
    const ex = x2 - ux * 22;
    const ey = y2 - uy * 22;
    const dashAttr = dashed ? ' stroke-dasharray="16 11"' : '';
    return `<line x1="${sx.toFixed(1)}" y1="${sy.toFixed(1)}" x2="${ex.toFixed(1)}" y2="${ey.toFixed(1)}" stroke="${color}" stroke-width="11" stroke-linecap="round"${dashAttr} marker-end="url(#${headId})" opacity="0.88"/>`;
  }

  function makeBadgeCircle(ratingKey, className, svgSize) {
    const r = A.RATINGS[ratingKey] || A.RATINGS.Solid;
    const el = document.createElement('span');
    el.className = className +
      (ratingKey === 'Royal' ? ' is-royal' : '') +
      (ratingKey === 'Masterpiece' ? ' is-masterpiece' : '');
    el.style.background = r.badgeBg;
    el.style.color = r.badgeText;
    if (className === 'rv-circle') {
      el.style.borderColor = r.badgeRing || 'rgba(255,255,255,.35)';
    }
    el.setAttribute('aria-label', (t('rNames') && t('rNames')[ratingKey]) || ratingKey);
    el.innerHTML = ratingGlyphSvg(ratingKey, svgSize || 24);
    return el;
  }

  function renderReviewArrows(reviewRating, linePly) {
    const svg = $('rvArrowSvg');
    if (!svg) return;
    if (!G.reviewOpen) {
      svg.innerHTML = '';
      return;
    }
    const defs =
      '<defs>' +
      '<marker id="rvHeadPlayed" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="3.2" markerHeight="3.2" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#60a5fa"/></marker>' +
      '<marker id="rvHeadExp" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="3.2" markerHeight="3.2" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#38bdf8"/></marker>' +
      '<marker id="rvHeadBest" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="3.2" markerHeight="3.2" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#22c55e"/></marker>' +
      '<marker id="rvHeadOpp" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="3.2" markerHeight="3.2" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#f97316"/></marker>' +
      '<marker id="rvHeadLine" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="3.2" markerHeight="3.2" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#eab308"/></marker>' +
      '</defs>';
    let body = '';

    if (G.sb.active) {
      const frame = sbCurrentFrame();
      if (frame) {
        if (G.sb.showLine && frame.posEval && frame.posEval.bestLine && frame.posEval.bestLine.length) {
          const pl = frame.posEval.bestLine[Math.max(0, Math.min(frame.posEval.bestLine.length - 1, G.sb.lineStep))];
          if (pl && pl.from && pl.to) {
            body += buildArrowPath(pl.from, pl.to, '#eab308', false, 'rvHeadLine');
          }
        } else {
          // 1. Experimental move played (sky blue solid)
          if (frame.lastMove && frame.lastMove.from && frame.lastMove.to) {
            body += buildArrowPath(frame.lastMove.from, frame.lastMove.to, '#38bdf8', false, 'rvHeadExp');
          }
          // 2. Engine best alternative from previous board (emerald green dashed)
          if (G.sb.showBest && frame.analysis && frame.analysis.bestAlternative && frame.analysis.bestAlternative.from && frame.analysis.bestAlternative.to) {
            const alt = frame.analysis.bestAlternative;
            const sameAsPlayed = frame.lastMove &&
              alt.from[0] === frame.lastMove.from[0] && alt.from[1] === frame.lastMove.from[1] &&
              alt.to[0] === frame.lastMove.to[0] && alt.to[1] === frame.lastMove.to[1];
            if (!sameAsPlayed) {
              body += buildArrowPath(alt.from, alt.to, '#22c55e', true, 'rvHeadBest');
            }
          }
          // 3. Best next move / opponent reply (orange solid)
          if (G.sb.showBest && frame.posEval && frame.posEval.bestMove && frame.posEval.bestMove.from && frame.posEval.bestMove.to) {
            const headId = frame.analysis ? 'rvHeadOpp' : 'rvHeadBest';
            const col = frame.analysis ? '#f97316' : '#22c55e';
            const dashed = !frame.analysis;
            body += buildArrowPath(frame.posEval.bestMove.from, frame.posEval.bestMove.to, col, dashed, headId);
          }
        }
      }
      svg.innerHTML = defs + body;
      return;
    }

    if (!reviewRating && !linePly) {
      svg.innerHTML = '';
      return;
    }
    if (linePly && linePly.from && linePly.to) {
      body += buildArrowPath(linePly.from, linePly.to, '#eab308', false, 'rvHeadLine');
    } else if (reviewRating) {
      const showBest = (G.rvShowBest || reviewRating.rating === 'Mistake' || reviewRating.rating === 'Blunder') &&
        reviewRating.bestMove && reviewRating.bestMove.from && reviewRating.bestMove.to && !reviewRating.isBest;
      if (reviewRating.from && reviewRating.dest) {
        body += buildArrowPath(reviewRating.from, reviewRating.dest, '#60a5fa', false, 'rvHeadPlayed');
      }
      if (showBest) {
        body += buildArrowPath(reviewRating.bestMove.from, reviewRating.bestMove.to, '#22c55e', true, 'rvHeadBest');
      }
    }
    svg.innerHTML = defs + body;
  }

  function renderBoard() {
    let displayBoard = G.board;
    let displayLast = G.lastMove;
    let reviewRating = null;
    let activeLinePly = null;
    const sandboxMode = !!(G.reviewOpen && G.sb.active);
    const readOnlyView = sandboxMode ? false : isViewingPast();

    if (sandboxMode) {
      const frame = sbCurrentFrame();
      if (frame) {
        if (G.sb.showLine && frame.posEval && frame.posEval.bestLine && frame.posEval.bestLine.length) {
          const stepIdx = Math.max(0, Math.min(frame.posEval.bestLine.length - 1, G.sb.lineStep));
          activeLinePly = frame.posEval.bestLine[stepIdx];
          displayBoard = activeLinePly.boardAfter;
          displayLast = { from: activeLinePly.from, to: activeLinePly.to };
        } else {
          displayBoard = (G.sb.stepIndex > 0 && G.sb.stepBoard) ? G.sb.stepBoard : frame.board;
          displayLast = frame.lastMove;
        }
      }
    } else if (readOnlyView) {
      const idx = currentNavIndex();
      if (idx === 0) {
        displayBoard = G.history.length ? G.history[0].boardBefore : E.initialBoard();
        displayLast = null;
      } else {
        const rec = G.history[idx - 1];
        const ana = (G.reviewOpen && G.gameOver) ? (G.analyses[idx - 1] || null) : null;
        if (ana && G.rvLineActive && ana.bestLine && ana.bestLine.length) {
          const stepIdx = Math.max(0, Math.min(ana.bestLine.length - 1, G.rvLineStep));
          activeLinePly = ana.bestLine[stepIdx];
          displayBoard = activeLinePly.boardAfter;
          displayLast = { from: activeLinePly.from, to: activeLinePly.to };
        } else {
          displayBoard = rec.boardAfter;
          displayLast = { from: rec.from, to: rec.path[rec.path.length - 1] };
          reviewRating = ana;
        }
      }
    }

    const rows = G.flipped ? [7, 6, 5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5, 6, 7];
    const cols = G.flipped ? [7, 6, 5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5, 6, 7];
    const frag = document.createDocumentFragment();

    for (const r of rows) {
      for (const c of cols) {
        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = 'sq ' + ((r + c) % 2 ? 'dark' : 'light') + (readOnlyView ? ' viewing-past' : '');
        cell.setAttribute('aria-label', E.squareName(r, c));

        const selRef = sandboxMode ? G.sb.selected : G.selected;
        const activeList = sandboxMode ? G.sb.activeMoves : G.activeMoves;
        const activeStep = sandboxMode ? G.sb.stepIndex : G.stepIndex;

        if (!readOnlyView && selRef && selRef.r === r && selRef.c === c) {
          cell.classList.add('selected');
        }
        if (displayLast && ((displayLast.from[0] === r && displayLast.from[1] === c) || (displayLast.to[0] === r && displayLast.to[1] === c))) {
          cell.classList.add('last');
        }
        if (reviewRating && reviewRating.dest[0] === r && reviewRating.dest[1] === c) {
          cell.classList.add('rv-tint');
          cell.style.setProperty('--rv-sq', reviewRating.squareBg);
        }
        if (!readOnlyView && G.invalidSq && G.invalidSq.r === r && G.invalidSq.c === c) {
          cell.classList.add('invalid-flash');
        }

        const p = displayBoard[r][c];
        if (p) {
          const isKing = Math.abs(p) === 2;
          const isDest = !sandboxMode && !readOnlyView && displayLast && displayLast.to[0] === r && displayLast.to[1] === c;
          const piece = document.createElement('span');
          piece.className = 'piece ' + (p > 0 ? 'white' : 'black') + (isKing ? ' king' : '') + (isDest ? (isKing && G.history.length && G.history[G.history.length - 1].promote ? ' anim-promote' : ' anim-move') : '');
          piece.innerHTML = pieceImgHtml(p > 0, isKing);
          cell.appendChild(piece);
        }

        if (!readOnlyView && selRef && activeList.some(m => m.path[activeStep] && m.path[activeStep][0] === r && m.path[activeStep][1] === c)) {
          const isCap = activeList.some(m => m.path[activeStep] && m.path[activeStep][0] === r && m.path[activeStep][1] === c && m.captures.length);
          const hint = document.createElement('span');
          hint.className = 'hint' + (isCap ? ' capture' : '');
          cell.appendChild(hint);
        }

        if (reviewRating && reviewRating.dest[0] === r && reviewRating.dest[1] === c) {
          const badge = document.createElement('span');
          badge.className = 'rv-badge';
          badge.style.background = reviewRating.badgeBg;
          badge.style.color = reviewRating.badgeText;
          if (reviewRating) {
            badge.innerHTML = ratingGlyphSvg(reviewRating.rating, 20);
          }
          badge.title = t('rNames')[reviewRating.rating] || reviewRating.rating;
          badge.addEventListener('click', (ev) => {
            ev.stopPropagation();
            showRatingDetail(reviewRating);
          });
          cell.appendChild(badge);
        }

        cell.addEventListener('click', () => onBoardCell(r, c));
        frag.appendChild(cell);
      }
    }
    $('board').replaceChildren(frag);
    renderCoords();
    renderReviewArrows(reviewRating, activeLinePly);
  }

  function renderGame() {
    const topSide = G.flipped ? 1 : -1;
    const botSide = G.flipped ? -1 : 1;

    $('exitBtn').textContent = t('exit'); $('resignBtn').textContent = t('resign');
    $('exitBtn').hidden = G.isOnline && !G.gameOver; $('resignBtn').hidden = !G.isOnline || G.gameOver;
    $('openReviewBtn').textContent = t('reviewGame');
    $('modeBadge').textContent = (t('modeLabels') && t('modeLabels')[G.mode]) || G.mode;

    $('topAv').className = topSide === 1 ? 'w' : 'b';
    $('botAv').className = botSide === 1 ? 'w' : 'b';
    $('topName').textContent = topSide === 1 ? G.whiteName : G.blackName;
    $('botName').textContent = botSide === 1 ? G.whiteName : G.blackName;
    const topElo = topSide === 1 ? G.whiteElo : G.blackElo;
    const botElo = botSide === 1 ? G.whiteElo : G.blackElo;
    $('topElo').textContent = topElo == null || !Number.isFinite(Number(topElo)) ? '' : `(${Math.round(Number(topElo))})`;
    const showElo = G.isOnline;
    $('topElo').hidden = !showElo || topElo == null || !Number.isFinite(Number(topElo));
    $('botElo').textContent = botElo == null || !Number.isFinite(Number(botElo)) ? '' : `(${Math.round(Number(botElo))})`;
    $('botElo').hidden = !showElo || botElo == null || !Number.isFinite(Number(botElo));
    const topU = topSide === 1 ? G.whiteUsername : G.blackUsername;
    const botU = botSide === 1 ? G.whiteUsername : G.blackUsername;
    const topH = handleText(topU, false);
    const botH = handleText(botU, false);
    $('topHandle').textContent = topH;
    $('topHandle').hidden = !topH;
    $('topHandleRow').hidden = !topH;
    $('botHandle').textContent = botH;
    $('botHandle').hidden = !botH;
    $('botHandleRow').hidden = !botH;

    const topCountry = G.isOnline ? (topSide === 1 ? G.whiteCountry : G.blackCountry) : null;
    const botCountry = G.isOnline ? (botSide === 1 ? G.whiteCountry : G.blackCountry) : null;
    setFlagImg($('topFlag'), topCountry);
    setFlagImg($('botFlag'), botCountry);

    const paintMetaIcons = (devId, connId, sideVal) => {
      const devEl = $(devId);
      const connEl = $(connId);
      if (!devEl || !connEl) return;
      if (!G.isOnline) {
        devEl.hidden = true;
        connEl.hidden = true;
        return;
      }
      const isMe = sideVal === G.mySide;
      const dType = isMe ? detectDeviceType() : (sideVal === 1 ? G.whiteDeviceType : G.blackDeviceType);
      devEl.innerHTML = deviceIconSvg(dType);
      devEl.title = deviceLabel(dType);
      devEl.hidden = false;
      const isOppConn = sideVal === 1 ? G.whiteConnected : G.blackConnected;
      const cLevel = isMe ? wsConnLevel : (isOppConn ? 'good' : 'off');
      connEl.className = 'conn-arcs ' + cLevel;
      connEl.innerHTML = connArcsSvg(cLevel);
      connEl.title = connLabel(cLevel);
      connEl.hidden = false;
    };
    paintMetaIcons('topDev', 'topConn', topSide);
    paintMetaIcons('botDev', 'botConn', botSide);

    $('topPlayer').classList.toggle('active', !G.gameOver && G.turn === topSide);
    $('botPlayer').classList.toggle('active', !G.gameOver && G.turn === botSide);

    const tray = (id, count, cls, king = false) => {
      const e = $(id);
      e.replaceChildren();
      for (let i = 0; i < Math.min(count, 12); i++) {
        const d = document.createElement('i');
        d.className = cls + (king ? ' king' : '');
        e.appendChild(d);
      }
    };
    const capturedTypes = G.isOnline
      ? G.capturedByType
      : { white: { men: 0, kings: 0 }, black: { men: 0, kings: 0 } };
    if (!G.isOnline) for (const h of G.history) {
      if (!h || !Array.isArray(h.boardBefore) || !Array.isArray(h.captures)) continue;
      for (const sq of h.captures) {
        if (!Array.isArray(sq) || !h.boardBefore[sq[0]]) continue;
        const victim = h.boardBefore[sq[0]][sq[1]];
        if (!victim) continue;
        const bucket = victim > 0 ? capturedTypes.white : capturedTypes.black;
        if (Math.abs(victim) === 2) bucket.kings++;
        else bucket.men++;
      }
    }
    const topLost = topSide === 1 ? capturedTypes.black : capturedTypes.white;
    const botLost = botSide === 1 ? capturedTypes.black : capturedTypes.white;
    const topPieceClass = topSide === 1 ? 'b' : 'w';
    const botPieceClass = botSide === 1 ? 'b' : 'w';
    tray('topTray', topLost.men, topPieceClass);
    tray('topKingTray', topLost.kings, topPieceClass, true);
    tray('botTray', botLost.men, botPieceClass);
    tray('botKingTray', botLost.kings, botPieceClass, true);
    const wCap = capturedTypes.white.men + capturedTypes.white.kings;
    const bCap = capturedTypes.black.men + capturedTypes.black.kings;
    const diff = wCap - bCap;
    $('topDiff').textContent = (topSide === 1 && diff > 0) || (topSide === -1 && diff < 0) ? '+' + Math.abs(diff) : '';
    $('botDiff').textContent = (botSide === 1 && diff > 0) || (botSide === -1 && diff < 0) ? '+' + Math.abs(diff) : '';

    let statusText = '';
    if (G.gameOver) statusText = G.winner === 0 ? t('drawTitle') : t('winTitle', { side: sideName(G.winner) });
    else if (G.thinking) statusText = t('thinking');
    else if (G.stepIndex > 0) statusText = t('continueCapture');
    else if (G.mode === 'pvp') statusText = t('pvpTurn', { side: sideName(G.turn) });
    else if (G.turn === G.mySide) statusText = t('yourTurn', { side: sideName(G.turn) });
    else statusText = t('oppTurn', { side: sideName(G.turn) });
    $('gameStatus').textContent = statusText;
    $('topSub').textContent = (!G.gameOver && G.mode === 'ai' && topSide === -G.mySide) ? (G.thinking ? t('thinking') : t(G.difficulty)) : '';
    $('botSub').textContent = (!G.gameOver && G.mode === 'ai' && botSide === -G.mySide) ? (G.thinking ? t('thinking') : t(G.difficulty)) : '';

    $('resignBtn').hidden = !G.isOnline || G.gameOver;
    $('exitBtn').hidden = G.isOnline && !G.gameOver;
    $('openReviewBtn').hidden = true;

    const showOverlay = G.gameOver && !G.reviewOpen;
    $('overlay').classList.toggle('hidden', !showOverlay);
    if (G.gameOver) {
      $('endTitle').textContent = G.endReason === 'guard'
        ? t('guardTitle')
        : (G.winner === 0 ? t('drawTitle') : t('winTitle', { side: sideName(G.winner) }));
      let sub = t('winNormal');
      if (G.endReason === 'guard') sub = t('guardSub');
      else if (G.endReason === 'time') sub = t('timeOutMsg');
      else if (G.endReason === 'repetition') sub = t('drawRep');
      else if (G.endReason === 'no_progress') sub = t('draw80');
      else if (G.endReason === 'resign') sub = t('resignSub');
      else if (G.endReason === 'disconnect') sub = G.winner === G.mySide ? t('disconnectWin') : t('disconnectLoss');
      $('endSub').textContent = sub;

      if (G.mode === 'ranked' && G.isOnline) {
        const myB = G.mySide === 1 ? G.whiteEloBefore : G.blackEloBefore;
        const myA = G.mySide === 1 ? G.whiteEloAfter : G.blackEloAfter;
        const myD = G.mySide === 1 ? G.whiteEloDelta : G.blackEloDelta;
        if (myB != null && myA != null) {
          $('endElo').hidden = false;
          const sign = myD >= 0 ? '+' : '';
          $('endElo').textContent = `${t('eloLbl')}: ${myB} → ${sign}${myD} → ${myA}`;
        } else {
          $('endElo').hidden = true;
        }
      } else {
        $('endElo').hidden = true;
      }
      $('overlayNew').hidden = G.isOnline;
      $('overlayNew').classList.toggle('primary', !G.isOnline);
    }

    $('xTitle').textContent = t('xTitle');
    $('xText').textContent = t('xText');
    $('xLeave').textContent = t('xLeave');
    $('xStay').textContent = t('xStay');

    paintClocks();
    renderNavStrip();
    renderBoard();
    if (GAME_REVIEW_ENABLED && G.reviewOpen) renderReviewPanel();
    scheduleFitGameBoard();
  }

  function scheduleReviewPanelRender() {
    if (!G.reviewOpen || reviewRafId !== null) return;
    reviewRafId = requestAnimationFrame(() => {
      reviewRafId = null;
      if (G.reviewOpen) renderReviewPanel();
    });
  }

  // Fit the board + chrome strictly inside the live viewport so nothing overflows or scrolls during matches
  function fitGameBoard(force = false) {
    if (document.body.dataset.view !== 'game') return;
    const screen = $('screen-game');
    const stage = screen ? screen.querySelector('.stage') : null;
    const col = stage ? stage.querySelector('.col') : null;
    if (!screen || !stage || !col) return;

    const vw = window.innerWidth || document.documentElement.clientWidth || 360;
    const vh = window.innerHeight || document.documentElement.clientHeight || 640;
    const isWideReview = G.reviewOpen && vw >= 960;
    const isNarrowReview = G.reviewOpen && vw < 960;

    // On narrow screens while reviewing post-game, keep natural review-panel scrolling budget
    if (isNarrowReview) {
      col.style.removeProperty('--side');
      lastBoardFitKey = '';
      return;
    }

    const stageStyle = getComputedStyle(stage);
    const padY = (parseFloat(stageStyle.paddingTop) || 0) + (parseFloat(stageStyle.paddingBottom) || 0);
    const padX = (parseFloat(stageStyle.paddingLeft) || 0) + (parseFloat(stageStyle.paddingRight) || 0);
    const stageGap = isWideReview ? (parseFloat(stageStyle.columnGap || stageStyle.gap) || 14) : 0;

    const topbar = screen.querySelector('.topbar');
    const topbarH = topbar ? topbar.getBoundingClientRect().height : 48;

    const colStyle = getComputedStyle(col);
    const colGap = parseFloat(colStyle.rowGap || colStyle.gap) || 5;

    let chromeH = 0;
    let visibleCount = 0;
    const boardWrap = col.querySelector('.board-wrap');
    for (const child of col.children) {
      if (child === boardWrap) continue;
      if (getComputedStyle(child).display === 'none') continue;
      chromeH += child.getBoundingClientRect().height;
      visibleCount++;
    }
    // visibleCount includes non-board items; total gaps = visibleCount (board itself + chrome items - 1)
    chromeH += visibleCount * colGap;

    const availH = Math.max(160, (stage.clientHeight || (vh - topbarH)) - padY - chromeH - 2);
    let reviewW = 0;
    if (isWideReview) {
      const rp = $('reviewPanel');
      reviewW = (rp ? rp.getBoundingClientRect().width : 360) + stageGap;
    }
    const availW = Math.max(160, (stage.clientWidth || vw) - padX - reviewW - 2);
    const maxCap = vw >= 1200 ? (isWideReview ? 680 : 720) : 680;
    const side = Math.floor(Math.max(160, Math.min(availW, availH, maxCap)));
    const key = `${side}|${isWideReview ? 1 : 0}`;
    if (force || key !== lastBoardFitKey) {
      lastBoardFitKey = key;
      col.style.setProperty('--side', `${side}px`);
    }
  }

  let fitBoardRaf = null;
  function scheduleFitGameBoard(force = false) {
    if (fitBoardRaf !== null) cancelAnimationFrame(fitBoardRaf);
    fitBoardRaf = requestAnimationFrame(() => {
      fitBoardRaf = null;
      fitGameBoard(force);
    });
  }

  // ---------- Game Review ----------
  const GAME_REVIEW_ENABLED = false;

  function startPostGameAnalysis() {
    if (!GAME_REVIEW_ENABLED || !G.history.length) return;
    const tok = ++G.analysisToken;
    G.analyses = new Array(G.history.length);
    G.analysisDone = false;
    A.analyzeGameAsync(
      G.history,
      {
        token: tok,
        isCancelled: k => k !== G.analysisToken,
        cache: G.analysisCache,
        depth: 3,
        maxMs: 180,
        lang: prefs.lang
      },
      (idx, entry) => {
        G.analyses[idx] = entry;
        if (G.reviewOpen) scheduleReviewPanelRender();
      },
      (all, summary) => {
        if (tok !== G.analysisToken) return;
        G.analyses = all;
        G.analysisSummary = summary;
        G.analysisDone = true;
        if (G.reviewOpen) {
          if (reviewRafId !== null) { cancelAnimationFrame(reviewRafId); reviewRafId = null; }
          renderReviewPanel();
          renderBoard();
          scheduleFitGameBoard(true);
        }
      }
    );
  }

  function openReview() {
    if (!GAME_REVIEW_ENABLED || !G.gameOver) return;
    stopReviewPlayback();
    resetBestLinePreview();
    exitSandbox(true);
    G.reviewOpen = true;
    // Always open at the initial position (move 0) before the first move!
    G.reviewIndex = 0;
    G.rvTab = 'moves';
    lastRvScrollIdx = null;
    G.viewIndex = null;
    G.selected = null;
    G.activeMoves = [];
    document.body.classList.add('review-open');
    if (!G.analysisDone && !G.analyses.some(Boolean)) startPostGameAnalysis();
    renderGame();
    scheduleFitGameBoard(true);
  }

  function closeReview(silent = false) {
    stopReviewPlayback();
    resetBestLinePreview();
    exitSandbox(true);
    G.reviewOpen = false;
    lastRvScrollIdx = null;
    G.viewIndex = null;
    if (reviewRafId !== null) { cancelAnimationFrame(reviewRafId); reviewRafId = null; }
    document.body.classList.remove('review-open');
    renderReviewArrows(null, null);
    if (!silent) renderGame();
    scheduleFitGameBoard(true);
  }

  function showRatingDetail(a) {
    if (!a) return;
    const isOp = a.rating === 'Opening';
    const titleEl = $('rmTitle');
    titleEl.replaceChildren();
    titleEl.className = 'rv-modal-title';
    const txtSpan = document.createElement('span');
    txtSpan.textContent = (t('rNames')[a.rating] || a.rating);
    titleEl.append(makeBadgeCircle(a.rating, 'rv-modal-badge', 24), txtSpan);
    titleEl.style.color = a.badgeBg === '#b45309' ? '#fde047' : (a.rating === 'Royal' ? '#d8b4fe' : a.badgeBg);
    $('rmReason').textContent = A.reasonText(a.rating, isOp, a.reasonKey || { openingName: a.openingName }, prefs.lang);
    const evStr = Number.isFinite(a.whitePlayedScore) ? `  |  ${t('rvEvalAfter')}: ${A.formatEvalScore(a.whitePlayedScore)}` : '';
    $('rmMeta').textContent = `${t('played')}: ${a.playedNotation}  |  ${t('bestWas')}: ${a.bestNotation}${evStr}`;
    $('ratingModal').classList.add('show');
  }

  function renderEvalGraph(sum) {
    const svg = $('rvEvalGraph');
    if (!svg) return;
    const W = 320;
    const H = 64;
    const mid = H / 2;
    const pts = [{ moveIndex: -1, barPct: 50, rating: null }].concat((sum && sum.evalCurve) || []);
    const total = Math.max(1, G.history.length);
    const xOf = (mi) => ((mi + 1) / total) * (W - 8) + 4;
    const yOf = (pct) => H - 5 - (Math.max(0, Math.min(100, pct)) / 100) * (H - 10);

    let area = `M ${xOf(-1).toFixed(1)} ${mid.toFixed(1)} `;
    let line = '';
    pts.forEach((p, i) => {
      const x = xOf(p.moveIndex).toFixed(1);
      const y = yOf(p.barPct).toFixed(1);
      area += `L ${x} ${y} `;
      line += (i === 0 ? `M ${x} ${y}` : ` L ${x} ${y}`);
    });
    area += `L ${xOf(pts[pts.length - 1].moveIndex).toFixed(1)} ${mid.toFixed(1)} Z`;

    const activeX = xOf(G.reviewIndex - 1).toFixed(1);
    const activePt = pts.find(p => p.moveIndex === G.reviewIndex - 1) || pts[0];
    const activeY = yOf(activePt ? activePt.barPct : 50).toFixed(1);
    let dots = '';
    pts.forEach(p => {
      if (p.rating === 'Royal' || p.rating === 'Masterpiece' || p.rating === 'Blunder' || p.rating === 'Mistake') {
        const col = (A.RATINGS[p.rating] && A.RATINGS[p.rating].badgeBg) || '#81b64c';
        dots += `<circle cx="${xOf(p.moveIndex).toFixed(1)}" cy="${yOf(p.barPct).toFixed(1)}" r="2.7" fill="${col}" stroke="#1f1e1b" stroke-width="0.9"/>`;
      }
    });

    svg.innerHTML =
      `<rect x="0" y="0" width="${W}" height="${H}" fill="#22211e"/>` +
      `<line x1="0" y1="${mid}" x2="${W}" y2="${mid}" stroke="rgba(255,255,255,.16)" stroke-dasharray="4 3" stroke-width="1"/>` +
      `<path d="${area}" fill="rgba(240,235,223,.22)"/>` +
      `<path d="${line}" fill="none" stroke="#f0ebdf" stroke-width="1.8" stroke-linejoin="round"/>` +
      dots +
      `<line x1="${activeX}" y1="0" x2="${activeX}" y2="${H}" stroke="#81b64c" stroke-width="1.5" opacity="0.85"/>` +
      `<circle cx="${activeX}" cy="${activeY}" r="3.6" fill="#81b64c" stroke="#181714" stroke-width="1.2"/>`;
  }

  function renderReviewPanel() {
    const total = G.history.length;
    const done = G.analyses.filter(Boolean).length;
    $('rvProgress').textContent = G.analysisDone
      ? t('analysisDone', { total })
      : t('analyzing', { done, total });

    // Final result & end-state banner always visible inside Game Review
    let endTitle = G.endReason === 'guard'
      ? t('guardTitle')
      : (G.winner === 0 ? t('drawTitle') : t('winTitle', { side: sideName(G.winner) }));
    let endSub = t('winNormal');
    if (G.endReason === 'guard') endSub = t('guardSub');
    else if (G.endReason === 'time') endSub = t('timeOutMsg');
    else if (G.endReason === 'repetition') endSub = t('drawRep');
    else if (G.endReason === 'no_progress') endSub = t('draw80');
    else if (G.endReason === 'resign') endSub = t('resignSub');
    else if (G.endReason === 'disconnect') endSub = G.winner === G.mySide ? t('disconnectWin') : t('disconnectLoss');
    $('rvResultTitle').textContent = endTitle;
    $('rvResultSub').textContent = endSub;

    const curAna = G.reviewIndex > 0 ? G.analyses[G.reviewIndex - 1] : null;
    const sbFrame = G.sb.active ? sbCurrentFrame() : null;
    const evRead = $('rvEvalReadout');
    if (evRead) {
      if (sbFrame && sbFrame.posEval) {
        evRead.textContent = A.formatEvalScore(sbFrame.posEval.whiteEval);
      } else {
        evRead.textContent = curAna ? A.formatEvalScore(curAna.whitePlayedScore) : '0.0';
      }
    }
    const evLbl = $('rvEvalLabel');
    if (evLbl) evLbl.textContent = t('rvEvalFullMatch');

    $('rvFirst').disabled = G.reviewIndex <= 0;
    $('rvBack').disabled = G.reviewIndex <= 0;
    $('rvFwd').disabled = G.reviewIndex >= total;
    $('rvLast').disabled = G.reviewIndex >= total;
    const playBtn = $('rvPlayBtn');
    if (playBtn) {
      playBtn.disabled = total === 0 || G.sb.active;
      playBtn.textContent = G.rvPlayTimer ? '⏸' : '▶';
      playBtn.setAttribute('aria-label', G.rvPlayTimer ? t('rvPause') : t('rvPlay'));
      playBtn.title = G.rvPlayTimer ? t('rvPause') : t('rvPlay');
    }

    const bestBtn = $('rvBestBtn');
    if (bestBtn) {
      bestBtn.textContent = G.rvShowBest ? t('rvHideBest') : t('rvShowBest');
      bestBtn.classList.toggle('active', !!G.rvShowBest);
      bestBtn.disabled = G.sb.active || !curAna || !curAna.bestMove;
    }
    const lineBtn = $('rvLineBtn');
    const hasLine = !!(curAna && curAna.bestLine && curAna.bestLine.length);
    if (lineBtn) {
      lineBtn.textContent = t('rvBestLine') + (G.rvLineActive && hasLine ? ` (${G.rvLineStep + 1}/${curAna.bestLine.length})` : '');
      lineBtn.classList.toggle('active', !!G.rvLineActive);
      lineBtn.disabled = G.sb.active || !hasLine;
    }
    const sbToggle = $('rvSandboxToggle');
    if (sbToggle) {
      sbToggle.textContent = G.sb.active ? t('rvExitTry') : t('rvTryMoves');
      sbToggle.classList.toggle('active', !!G.sb.active);
    }
    const retBtn = $('rvReturnOrigBtn');
    if (retBtn) {
      retBtn.textContent = t('rvReturnOrig');
      retBtn.hidden = !G.rvLineActive;
    }

    // Sandbox control bar
    const sbBar = $('rvSandboxBar');
    if (sbBar) {
      sbBar.hidden = !G.sb.active;
      if (G.sb.active && sbFrame) {
        const turnPill = $('rvSbTurnPill');
        if (turnPill) {
          const isW = sbFrame.turn === 1;
          turnPill.innerHTML = `<span class="tdot ${isW ? 'w' : 'b'}"></span>${escapeHtml(isW ? t('rvSbTurnW') : t('rvSbTurnB'))}`;
        }
        const pliesEl = $('rvSbPlies');
        if (pliesEl) pliesEl.textContent = t('rvSbPlies', { n: G.sb.cursor });
        if ($('rvSbUndo')) {
          $('rvSbUndo').textContent = '↶ ' + t('rvSbUndo');
          $('rvSbUndo').disabled = G.sb.cursor <= 0;
        }
        if ($('rvSbRedo')) {
          $('rvSbRedo').textContent = t('rvSbRedo') + ' ↷';
          $('rvSbRedo').disabled = G.sb.cursor >= G.sb.frames.length - 1;
        }
        if ($('rvSbBestBtn')) {
          $('rvSbBestBtn').textContent = t('rvSbLegBest');
          $('rvSbBestBtn').classList.toggle('active', !!G.sb.showBest);
        }
        if ($('rvSbLineBtn')) {
          const sbHasLine = !!(sbFrame.posEval && sbFrame.posEval.bestLine && sbFrame.posEval.bestLine.length);
          $('rvSbLineBtn').textContent = t('rvSbLegLine') + (G.sb.showLine && sbHasLine ? ` (${G.sb.lineStep + 1}/${sbFrame.posEval.bestLine.length})` : '');
          $('rvSbLineBtn').classList.toggle('active', !!G.sb.showLine);
          $('rvSbLineBtn').disabled = !sbHasLine;
        }
        if ($('rvSbReset')) $('rvSbReset').textContent = t('rvSbReset');
        const leg = $('rvSbLegend');
        if (leg) {
          leg.innerHTML =
            `<span class="rv-sb-leg-item"><i class="rv-sb-swatch exp"></i>${escapeHtml(t('rvSbLegExp'))}</span>` +
            `<span class="rv-sb-leg-item"><i class="rv-sb-swatch best"></i>${escapeHtml(t('rvSbLegBest'))}</span>` +
            `<span class="rv-sb-leg-item"><i class="rv-sb-swatch opp"></i>${escapeHtml(t('rvSbLegOpp'))}</span>` +
            `<span class="rv-sb-leg-item"><i class="rv-sb-swatch line"></i>${escapeHtml(t('rvSbLegLine'))}</span>`;
        }
        const cmp = $('rvSbCompare');
        if (cmp) {
          const origRec = G.sb.baseIndex < G.history.length ? G.history[G.sb.baseIndex] : null;
          const origAna = G.sb.baseIndex < G.analyses.length ? G.analyses[G.sb.baseIndex] : null;
          if (G.sb.cursor >= 1 && origRec && origAna && G.sb.frames[1] && G.sb.frames[1].moveRec) {
            cmp.hidden = false;
            cmp.textContent = t('rvSbVsOrig', {
              orig: origRec.notation,
              origEval: A.formatEvalScore(origAna.whitePlayedScore),
              trial: G.sb.frames[1].moveRec.notation,
              trialEval: A.formatEvalScore(sbFrame.posEval ? sbFrame.posEval.whiteEval : 0)
            });
          } else {
            cmp.hidden = true;
          }
        }
      }
    }

    const sum = G.analysisSummary || A.summarizeAnalyses(G.analyses.filter(Boolean));
    renderEvalGraph(sum);

    // Tabs
    const tabMoves = $('rvTabMoves');
    const tabSum = $('rvTabSummary');
    if (tabMoves && tabSum) {
      tabMoves.textContent = t('rvTabMoves');
      tabSum.textContent = t('rvTabSummary');
      const isSum = G.rvTab === 'summary';
      tabMoves.classList.toggle('active', !isSum);
      tabSum.classList.toggle('active', isSum);
      tabMoves.setAttribute('aria-selected', String(!isSum));
      tabSum.setAttribute('aria-selected', String(isSum));
      const mPane = $('rvMoves');
      const sPane = $('rvSummaryPane');
      if (mPane) mPane.hidden = isSum;
      if (sPane) sPane.hidden = !isSum;
    }

    const p1Name = G.whiteName || t('rvSideWhite');
    const p2Name = G.blackName || t('rvSideBlack');

    // Completely independent Player 1 & Player 2 summary cards (zero mixing!)
    const sideStats = $('rvSideStats');
    if (sideStats) {
      sideStats.replaceChildren();
      [
        { key: 'white', label: p1Name, cls: 'p-white', dot: 'w' },
        { key: 'black', label: p2Name, cls: 'p-black', dot: 'b' }
      ].forEach(s => {
        const pd = (sum.perSide && sum.perSide[s.key]) || {
          counts: (sum.bySide && sum.bySide[s.key]) || {},
          avgLoss: (sum.avgLoss && sum.avgLoss[s.key]) || 0,
          accuracy: sum.accuracy ? sum.accuracy[s.key] : null,
          bestMovesCount: (sum.bestMoves && sum.bestMoves[s.key]) || 0,
          bestMovesList: [],
          worstMovesList: []
        };
        const card = document.createElement('div');
        card.className = `rv-player-card ${s.cls}`;

        const head = document.createElement('div');
        head.className = 'rv-pc-head';
        const idWrap = document.createElement('div');
        idWrap.className = 'rv-pc-id';
        const pdot = document.createElement('span');
        pdot.className = `pdot ${s.dot}`;
        const pnm = document.createElement('span');
        pnm.className = 'rv-pc-name';
        pnm.textContent = s.label;
        idWrap.append(pdot, pnm);
        const acc = document.createElement('strong');
        acc.className = 'rv-pc-acc';
        acc.textContent = pd.accuracy !== null && pd.accuracy !== undefined ? `${pd.accuracy}%` : '—';
        head.append(idWrap, acc);

        const metrics = document.createElement('div');
        metrics.className = 'rv-pc-metrics';
        metrics.textContent = `${t('rvBestMoves')}: ${pd.bestMovesCount || 0}  ·  ${t('rvAvgLoss')}: ${pd.avgLoss || 0}`;

        const rGrid = document.createElement('div');
        rGrid.className = 'rv-pc-ratings';
        A.RATING_ORDER.forEach(k => {
          const rc = document.createElement('div');
          rc.className = 'rv-pc-rchip';
          const rl = document.createElement('span');
          rl.className = 'rl';
          const lbl = document.createElement('span');
          lbl.textContent = t('rNames')[k];
          rl.append(makeRatingCircle(k, ''), lbl);
          const cnt = document.createElement('strong');
          cnt.textContent = (pd.counts && pd.counts[k]) || 0;
          rc.append(rl, cnt);
          rGrid.appendChild(rc);
        });

        card.append(head, metrics, rGrid);

        // Best moves list for THIS player only
        const bListWrap = document.createElement('div');
        bListWrap.className = 'rv-pc-list';
        const bTitle = document.createElement('div');
        bTitle.className = 'rv-pc-list-title';
        bTitle.textContent = t('rvPcBestList');
        bListWrap.appendChild(bTitle);
        if (pd.bestMovesList && pd.bestMovesList.length) {
          pd.bestMovesList.forEach(m => {
            const jb = document.createElement('button');
            jb.type = 'button';
            jb.className = 'rv-pc-jump';
            const jl = document.createElement('span');
            jl.className = 'rv-pc-jump-left';
            const txt = document.createElement('span');
            txt.textContent = `${Math.floor(m.moveIndex / 2) + 1}. ${m.notation}`;
            jl.append(makeRatingCircle(m.rating, ''), txt);
            const rt = document.createElement('span');
            rt.textContent = t('rNames')[m.rating];
            jb.append(jl, rt);
            jb.onclick = () => { G.rvTab = 'moves'; setNavIndex(m.moveIndex + 1); };
            bListWrap.appendChild(jb);
          });
        } else {
          const none = document.createElement('span');
          none.className = 'm-sub';
          none.textContent = t('rvPcNone');
          bListWrap.appendChild(none);
        }
        card.appendChild(bListWrap);

        // Worst mistakes list for THIS player only
        const wListWrap = document.createElement('div');
        wListWrap.className = 'rv-pc-list';
        const wTitle = document.createElement('div');
        wTitle.className = 'rv-pc-list-title';
        wTitle.textContent = t('rvPcWorstList');
        wListWrap.appendChild(wTitle);
        if (pd.worstMovesList && pd.worstMovesList.length) {
          pd.worstMovesList.forEach(m => {
            const jb = document.createElement('button');
            jb.type = 'button';
            jb.className = 'rv-pc-jump';
            const jl = document.createElement('span');
            jl.className = 'rv-pc-jump-left';
            const txt = document.createElement('span');
            txt.textContent = `${Math.floor(m.moveIndex / 2) + 1}. ${m.notation}`;
            jl.append(makeRatingCircle(m.rating, ''), txt);
            const rt = document.createElement('span');
            rt.textContent = `-${m.delta || 0}`;
            jb.append(jl, rt);
            jb.onclick = () => { G.rvTab = 'moves'; setNavIndex(m.moveIndex + 1); };
            wListWrap.appendChild(jb);
          });
        } else {
          const none = document.createElement('span');
          none.className = 'm-sub';
          none.textContent = t('rvPcNone');
          wListWrap.appendChild(none);
        }
        card.appendChild(wListWrap);

        sideStats.appendChild(card);
      });
    }

    // Overall Match Totals (clearly labeled separately below both players)
    if ($('rvMatchTotalLabel')) $('rvMatchTotalLabel').textContent = t('rvMatchTotals');
    const sumBox = $('rvSummary');
    sumBox.replaceChildren();
    A.RATING_ORDER.forEach(k => {
      const item = document.createElement('div');
      item.className = 'rv-sum-item';
      const left = document.createElement('span');
      left.className = 'rv-sum-left';
      const lbl = document.createElement('span');
      lbl.textContent = t('rNames')[k];
      left.append(makeRatingCircle(k, ''), lbl);
      const val = document.createElement('strong');
      val.textContent = sum.total[k] || 0;
      item.append(left, val);
      sumBox.appendChild(item);
    });

    // Key moments
    const kmBox = $('rvKeyMoments');
    if (kmBox) {
      kmBox.replaceChildren();
      const title = document.createElement('div');
      title.className = 'rv-moments-title';
      title.textContent = t('rvKeyMoments');
      kmBox.appendChild(title);
      const moments = (sum && sum.keyMoments) || [];
      if (!moments.length) {
        const empty = document.createElement('div');
        empty.className = 'm-sub';
        empty.textContent = t('rvNoMoments');
        kmBox.appendChild(empty);
      } else {
        moments.forEach(m => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'rv-moment-btn';
          const left = document.createElement('span');
          left.className = 'rv-moment-left';
          const not = document.createElement('span');
          not.className = 'rv-moment-not';
          not.textContent = `${m.moveIndex + 1}. ${m.turn === 1 ? '○' : '●'} ${m.notation}`;
          left.append(makeRatingCircle(m.rating, ''), not);
          const tag = document.createElement('span');
          tag.className = 'rv-mv-lbl';
          tag.textContent = t('rNames')[m.rating] || m.rating;
          btn.append(left, tag);
          btn.onclick = () => {
            G.rvTab = 'moves';
            setNavIndex(m.moveIndex + 1);
          };
          kmBox.appendChild(btn);
        });
      }
    }

    // Move explanation box (handles BOTH Sandbox real-time analysis AND original Game Review)
    const rBox = $('rvReason');
    rBox.replaceChildren();
    if (G.sb.active && sbFrame) {
      if (sbFrame.analysis && sbFrame.analysis.move) {
        const ma = sbFrame.analysis.move;
        const sa = sbFrame.analysis;
        const head = document.createElement('div');
        head.className = 'rv-reason-head';
        const notEl = document.createElement('span');
        notEl.className = 'rv-reason-not';
        notEl.textContent = `${sa.mover === 1 ? '○ ' : '● '}${sbFrame.moveRec.notation}`;
        head.append(notEl, makeRatingChip(ma.rating));
        rBox.appendChild(head);

        const bodyP = document.createElement('p');
        bodyP.className = 'rv-reason-body';
        bodyP.textContent = A.reasonText(ma.rating, false, ma.reasonKey, prefs.lang);
        rBox.appendChild(bodyP);

        const hints = [];
        if (sa.promotionAchieved) hints.push(t('rvSbPromoDone'));
        else if (sa.promotionOpportunity) hints.push(t('rvSbPromoReady'));
        if (sa.oppCapturesAvailable > 0) hints.push(t('rvSbCapAvail', { n: sa.oppCapturesAvailable }));
        if (ma.oppThreatNotation) hints.push(t('rvSbThreatInfo', { t: ma.oppThreatNotation }));
        if (sa.gameOver) hints.push(t('rvSbGameOver'));
        if (hints.length) {
          const hp = document.createElement('div');
          hp.className = 'rv-line-preview';
          hp.textContent = hints.join('  ·  ');
          rBox.appendChild(hp);
        }

        if (sa.bestLine && sa.bestLine.length) {
          const lp = document.createElement('div');
          lp.className = 'rv-line-preview';
          lp.textContent = `${t('rvBestLineLabel')}: ` + sa.bestLine.map((pl, idx) => (G.sb.showLine && idx === G.sb.lineStep ? `[${pl.notation}]` : pl.notation)).join(' → ');
          rBox.appendChild(lp);
        }

        const meta = document.createElement('div');
        meta.className = 'rv-eval-meta';
        const dStr = sa.moverEvalDelta > 0 ? `+${sa.moverEvalDelta}` : `${sa.moverEvalDelta}`;
        const replyStr = sa.bestReply ? `  |  ${t('rvSbOppReply')}: ${sa.bestReply.notation}` : '';
        meta.textContent = `${t('bestWas')}: ${ma.bestNotation}  |  ${t('rvEvalAfter')}: ${A.formatEvalScore(sa.whiteEvalAfter)}  |  ${t('rvEvalGain')}: ${dStr}${replyStr}`;
        rBox.appendChild(meta);
      } else {
        const p = document.createElement('p');
        p.className = 'rv-reason-body';
        p.textContent = t('rvSbHint');
        rBox.appendChild(p);
        if (sbFrame.posEval && sbFrame.posEval.bestNotation) {
          const meta = document.createElement('div');
          meta.className = 'rv-eval-meta';
          meta.textContent = `${t('bestWas')}: ${sbFrame.posEval.bestNotation}  |  ${t('rvEvalAfter')}: ${A.formatEvalScore(sbFrame.posEval.whiteEval)}`;
          rBox.appendChild(meta);
        }
      }
    } else if (G.reviewIndex === 0) {
      const p = document.createElement('p');
      p.className = 'rv-reason-body';
      p.textContent = t('startPos');
      rBox.appendChild(p);
    } else {
      const rec = G.history[G.reviewIndex - 1];
      const a = curAna;
      const head = document.createElement('div');
      head.className = 'rv-reason-head';
      const notEl = document.createElement('span');
      notEl.className = 'rv-reason-not';
      notEl.textContent = `${G.reviewIndex}. ${(rec.turn === 1 ? '○ ' : '● ') + rec.notation}`;
      head.appendChild(notEl);
      if (a) {
        head.appendChild(makeRatingChip(a.rating));
        rBox.appendChild(head);

        const p = document.createElement('p');
        p.className = 'rv-reason-body';
        p.textContent = A.reasonText(a.rating, a.rating === 'Opening', a.reasonKey || { openingName: a.openingName }, prefs.lang);
        rBox.appendChild(p);

        if (G.rvLineActive && a.bestLine && a.bestLine.length) {
          const lp = document.createElement('div');
          lp.className = 'rv-line-preview';
          lp.textContent = `${t('rvLineStepInfo', { step: G.rvLineStep + 1, total: a.bestLine.length })}: ` +
            a.bestLine.map((pl, idx) => (idx === G.rvLineStep ? `[${pl.notation}]` : pl.notation)).join(' → ');
          rBox.appendChild(lp);
        } else if (a.bestLine && a.bestLine.length > 1 && !a.isBest) {
          const lp = document.createElement('div');
          lp.className = 'rv-line-preview';
          lp.textContent = `${t('rvBestLineLabel')}: ` + a.bestLine.map(pl => pl.notation).join(' → ');
          rBox.appendChild(lp);
        }

        const meta = document.createElement('div');
        meta.className = 'rv-eval-meta';
        const dStr = a.delta > 0 ? `-${a.delta}` : (a.evalGain > 0 ? `+${a.evalGain}` : '0');
        meta.textContent = `${t('bestWas')}: ${a.bestNotation}  |  ${t('rvEvalAfter')}: ${A.formatEvalScore(a.whitePlayedScore)}  |  ${t('rvEvalGain')}: ${dStr}`;
        rBox.appendChild(meta);
      } else {
        rBox.appendChild(head);
      }
    }

    // Moves list — SEPARATED Player 1 (White) & Player 2 (Black) columns with LARGE overlapping corner badges!
    const mBox = $('rvMoves');
    mBox.replaceChildren();
    const hdr = document.createElement('div');
    hdr.className = 'rv-moves-head';
    const hNum = document.createElement('span');
    hNum.textContent = '#';
    const hW = document.createElement('span');
    hW.innerHTML = `<i class="hdot w"></i>${escapeHtml(p1Name)}`;
    const hB = document.createElement('span');
    hB.innerHTML = `<i class="hdot b"></i>${escapeHtml(p2Name)}`;
    hdr.append(hNum, hW, hB);
    mBox.appendChild(hdr);

    const makeMoveCell = (rec, i) => {
      if (!rec) {
        const emp = document.createElement('div');
        emp.className = 'rv-mv-empty';
        return emp;
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      const isActive = G.reviewIndex === i + 1;
      btn.className = 'rv-mv-cell' + (isActive ? ' active' : '');
      const not = document.createElement('span');
      not.className = 'not';
      not.textContent = rec.notation;
      btn.appendChild(not);
      const a = G.analyses[i];
      if (a) {
        const rInfo = A.RATINGS[a.rating] || A.RATINGS.Solid;
        const lbl = document.createElement('span');
        lbl.className = 'rv-mv-lbl';
        lbl.style.color = a.rating === 'Masterpiece' ? '#fde047' : (a.rating === 'Royal' ? '#e9d5ff' : (a.rating === 'Opening' ? '#cbd5e1' : rInfo.badgeRing || 'var(--text-dim)'));
        lbl.textContent = (t('rNames') && t('rNames')[a.rating]) || a.rating;
        btn.appendChild(lbl);
        btn.appendChild(makeBadgeCircle(a.rating, 'rv-mv-badge', 24));
      }
      btn.onclick = () => {
        setNavIndex(i + 1);
      };
      return btn;
    };

    let activeBtn = null;
    const rows = [];
    for (let i = 0; i < G.history.length; i++) {
      const rec = G.history[i];
      if (rec.turn === 1) {
        rows.push({ white: { rec, i }, black: null });
      } else if (rows.length && !rows[rows.length - 1].black) {
        rows[rows.length - 1].black = { rec, i };
      } else {
        rows.push({ white: null, black: { rec, i } });
      }
    }
    rows.forEach((pair, rIdx) => {
      const row = document.createElement('div');
      row.className = 'rv-mv-pair';
      const num = document.createElement('span');
      num.className = 'rv-mv-num';
      num.textContent = (rIdx + 1) + '.';
      const wCell = pair.white ? makeMoveCell(pair.white.rec, pair.white.i) : makeMoveCell(null, -1);
      const bCell = pair.black ? makeMoveCell(pair.black.rec, pair.black.i) : makeMoveCell(null, -1);
      if (pair.white && G.reviewIndex === pair.white.i + 1) activeBtn = wCell;
      if (pair.black && G.reviewIndex === pair.black.i + 1) activeBtn = bCell;
      row.append(num, wCell, bCell);
      mBox.appendChild(row);
    });
    if (activeBtn && G.reviewIndex !== lastRvScrollIdx && G.rvTab === 'moves' && typeof activeBtn.scrollIntoView === 'function') {
      lastRvScrollIdx = G.reviewIndex;
      activeBtn.scrollIntoView({ block: 'nearest' });
    }
  }

  // ---------- REST + WebSocket Online Client ----------
  async function api(path, opts = {}) {
    const headers = Object.assign({
      'Content-Type': 'application/json',
      'X-Requested-With': 'CheckersRoyale'
    }, opts.headers || {});
    const tokenOverride = opts.token !== undefined ? opts.token : authToken;
    if (tokenOverride) headers.Authorization = 'Bearer ' + tokenOverride;
    const timeoutMs = Number.isFinite(opts.timeoutMs) ? opts.timeoutMs : 12000;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller && timeoutMs > 0
      ? setTimeout(() => { try { controller.abort(); } catch (_e) {} }, timeoutMs)
      : null;
    let res;
    try {
      res = await fetch(API_BASE + path, {
        method: opts.method || 'GET',
        headers,
        credentials: 'same-origin',
        signal: controller ? controller.signal : undefined,
        body: opts.body ? JSON.stringify(opts.body) : undefined
      });
    } catch (fetchErr) {
      if (timer) clearTimeout(timer);
      const isAbort = fetchErr && (fetchErr.name === 'AbortError' || fetchErr.code === 20);
      const err = new Error(isAbort ? t('wsDisconn') : (fetchErr && fetchErr.message ? fetchErr.message : t('genericErr')));
      err.status = 0;
      err.code = isAbort ? 'TIMEOUT' : 'NETWORK_ERROR';
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && data.code === 'SESSION_REVOKED') {
      saveSecureToken(null);
      currentUser = null;
      paintAccountFab();
      toast(t('sessionRevoked'));
    }
    if (data && data.user && typeof data.user.serverNow === 'number' && Number.isFinite(data.user.serverNow)) {
      countryServerOffsetMs = data.user.serverNow - Date.now();
    } else if (data && typeof data.serverNow === 'number' && Number.isFinite(data.serverNow)) {
      countryServerOffsetMs = data.serverNow - Date.now();
    }
    if (!res.ok) {
      const err = new Error(trErr(data.error) || t('genericErr'));
      err.status = res.status;
      err.code = data.code || '';
      err.rawError = typeof data.error === 'string' ? data.error : '';
      err.data = data;
      throw err;
    }
    return data;
  }

  function wsUrl() {
    if (API_BASE) return API_BASE.replace(/^http/, 'ws') + '/ws';
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${location.host}/ws`;
  }

  function detectDeviceType() {
    try {
      const ua = (navigator.userAgent || '').toLowerCase();
      if (/ipad|tablet|playbook|silk/.test(ua) || (/android/.test(ua) && !/mobile/.test(ua))) return 'tablet';
      if (/iphone|ipod|android.*mobile|windows phone|blackberry|opera mini|iemobile|mobile/.test(ua)) return 'phone';
      if (navigator.maxTouchPoints > 1 && /macintosh/.test(ua)) return 'tablet';
      const minDim = Math.min(window.screen ? window.screen.width : 1024, window.screen ? window.screen.height : 768);
      if (navigator.maxTouchPoints > 1 && minDim >= 600 && minDim <= 1024) return 'tablet';
    } catch (_e) {}
    return 'desktop';
  }

  function deviceLabel(type) {
    if (type === 'phone') return t('devicePhone');
    if (type === 'tablet') return t('deviceTablet');
    return t('deviceDesktop');
  }

  function deviceIconSvg(type) {
    if (type === 'phone') {
      return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="7" y="2" width="10" height="20" rx="2"/><circle cx="12" cy="18" r="1" fill="currentColor"/></svg>';
    }
    if (type === 'tablet') {
      return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="2" width="16" height="20" rx="2"/><circle cx="12" cy="18" r="1" fill="currentColor"/></svg>';
    }
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/></svg>';
  }

  function connLabel(level) {
    if (level === 'good') return t('connGood');
    if (level === 'fair') return t('connFair');
    if (level === 'weak') return t('connWeak');
    return t('connOff');
  }

  function connArcsSvg(level) {
    const dim = 'opacity="0.28"';
    if (level === 'off') {
      return '<svg viewBox="0 0 24 20" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" aria-hidden="true">'
        + '<path d="M2.5 6.5a14 14 0 0 1 19 0" ' + dim + '/>'
        + '<path d="M6.2 10.6a9 9 0 0 1 11.6 0" ' + dim + '/>'
        + '<path d="M9.8 14.5a4 4 0 0 1 4.4 0" ' + dim + '/>'
        + '<path d="M9 11l6 6M15 11l-6 6"/></svg>';
    }
    const a3 = level === 'good' ? '' : dim;
    const a2 = (level === 'good' || level === 'fair') ? '' : dim;
    return '<svg viewBox="0 0 24 20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true">'
      + '<path d="M2.5 6.5a14 14 0 0 1 19 0" ' + a3 + '/>'
      + '<path d="M6.2 10.6a9 9 0 0 1 11.6 0" ' + a2 + '/>'
      + '<path d="M9.8 14.5a4 4 0 0 1 4.4 0"/>'
      + '<circle cx="12" cy="17.8" r="1.2" fill="currentColor" stroke="none"/></svg>';
  }

  function normalizeCountryCode(code) {
    return C && typeof C.normalizeCode === 'function' ? C.normalizeCode(code) : null;
  }

  function setFlagImg(el, code) {
    if (!el) return;
    const norm = normalizeCountryCode(code);
    if (!norm) {
      el.hidden = true;
      el.removeAttribute('src');
      el.alt = '';
      return;
    }
    el.src = `flags/${norm.toLowerCase()}.svg`;
    el.alt = '';
    el.hidden = false;
  }

  function makeFlagImg(code, cls = 'flag-img') {
    const norm = normalizeCountryCode(code);
    if (!norm) return null;
    const img = document.createElement('img');
    img.className = cls;
    img.src = `flags/${norm.toLowerCase()}.svg`;
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    return img;
  }

  function startWsPingLoop() {
    clearInterval(wsPingTimer);
    const sendPing = () => {
      if (ws && ws.readyState === 1 && wsAuthed) {
        try { ws.send(JSON.stringify({ type: 'ping', clientTs: Date.now() })); } catch (_e) {}
      }
    };
    sendPing();
    wsPingTimer = setInterval(sendPing, 5000);
  }

  function stopWsPingLoop() {
    clearInterval(wsPingTimer);
    wsPingTimer = null;
  }

  function paintConnArcsLive() {
    if (document.body.dataset.view !== 'game' || !G.isOnline) return;
    const topSide = G.flipped ? 1 : -1;
    const botSide = G.flipped ? -1 : 1;
    [['topConn', topSide], ['botConn', botSide]].forEach(([id, sideVal]) => {
      const el = $(id);
      if (!el) return;
      const isMe = sideVal === G.mySide;
      const isOppConn = sideVal === 1 ? G.whiteConnected : G.blackConnected;
      const lvl = isMe ? wsConnLevel : (isOppConn ? 'good' : 'off');
      el.className = 'conn-arcs ' + lvl;
      el.innerHTML = connArcsSvg(lvl);
      el.title = connLabel(lvl);
      el.hidden = false;
    });
  }

  function connectWS() {
    if (!currentUser && !authToken) return;
    if (ws && (ws.readyState === 0 || ws.readyState === 1)) return;
    try { ws = new WebSocket(wsUrl()); } catch (_e) { return; }
    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'auth', token: authToken || '', deviceType: detectDeviceType() }));
    };
    ws.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      handleWSMessage(msg);
    };
    ws.onclose = () => {
      ws = null;
      wsAuthed = false;
      wsConnLevel = 'off';
      stopWsPingLoop();
      paintConnBadges();
      paintConnArcsLive();
      if (G.isOnline && !G.gameOver && !wasWsDisconnected) {
        wasWsDisconnected = true;
        toast(t('wsDisconn'));
      }
      if (currentUser || authToken) {
        clearTimeout(wsReconnectTimer);
        wsReconnectTimer = setTimeout(connectWS, 2500);
      }
    };
  }

  function paintConnBadges() {
    const label = wsAuthed ? t('connConnected') : t('connConnecting');
    ['cmConnStatus', 'crJoinConnStatus', 'crHostConnStatus'].forEach(id => {
      const el = $(id);
      if (!el) return;
      el.textContent = label;
      el.className = 'conn-badge' + (wsAuthed ? ' ok' : '');
    });
  }

  function stopOnlineClientTimers() {
    clearInterval(clientClockTimer);
    clientClockTimer = null;
  }

  function handleWSMessage(msg) {
    switch (msg.type) {
      case 'auth:ok':
        wsAuthed = true;
        wsConnLevel = 'good';
        currentUser = msg.user;
        inRankedQueue = !!msg.inQueue;
        inCasualQueue = !!msg.inCasualQueue;
        seekingRoom = !!msg.seekingRoom;
        if (wasWsDisconnected) {
          wasWsDisconnected = false;
          toast(t('wsReconn'));
        }
        startWsPingLoop();
        paintConnBadges();
        paintConnArcsLive();
        paintAccountFab();
        updateOnlineSubScreens();
        if (pendingWsQueueAction === 'casual' && inCasualQueue && ws && ws.readyState === 1) {
          pendingWsQueueAction = null;
          ws.send(JSON.stringify({ type: 'casual_queue:join' }));
        } else if (pendingWsQueueAction === 'ranked' && ws && ws.readyState === 1) {
          pendingWsQueueAction = null;
          ws.send(JSON.stringify({ type: 'queue:join' }));
        }
        if (msg.activeMatch && msg.activeMatch.status === 'active') syncOnlineMatch(msg.activeMatch);
        break;
      case 'pong': {
        const ts = Number(msg.clientTs);
        if (Number.isFinite(ts) && ts > 0) {
          const rtt = Math.max(0, Date.now() - ts);
          const nextLvl = rtt < 180 ? 'good' : (rtt < 450 ? 'fair' : 'weak');
          if (nextLvl !== wsConnLevel) {
            wsConnLevel = nextLvl;
            paintConnArcsLive();
          }
        }
        break;
      }
      case 'session:revoked':
        saveSecureToken(null);
        currentUser = null;
        inRankedQueue = false;
        inCasualQueue = false;
        seekingRoom = false;
        paintAccountFab();
        paintAccountMgmt();
        if (msg.code !== 'ACCOUNT_DELETED') toast(t('sessionRevoked'), true);
        break;
      case 'queue:status':
        inRankedQueue = msg.status === 'queued';
        updateRankedScreenUI();
        break;
      case 'queue:error':
        toast(trErr(msg.error));
        if (msg.match) syncOnlineMatch(msg.match);
        break;
      case 'casual_queue:status':
        inCasualQueue = msg.status === 'queued';
        updateCasualMatchUI();
        break;
      case 'casual_queue:error':
        toast(trErr(msg.error));
        if (msg.match) syncOnlineMatch(msg.match);
        break;
      case 'room:search_status':
        seekingRoom = msg.status === 'searching';
        updateCasualRoomsUI();
        break;
      case 'match:started': {
        const wasWaitingRoom = !!onlineWaitingRoom;
        const wasQueued = inRankedQueue || inCasualQueue || seekingRoom;
        inRankedQueue = false;
        inCasualQueue = false;
        seekingRoom = false;
        onlineWaitingRoom = null;
        onlineWaitingMode = null;
        if (wasWaitingRoom) {
          toast(t('roomJoinedMsg'));
        } else if (wasQueued) {
          toast(t('matchFoundMsg'));
        } else {
        }
        syncOnlineMatch(msg.match);
        break;
      }
      case 'match:sync':
        inRankedQueue = false;
        inCasualQueue = false;
        seekingRoom = false;
        onlineWaitingRoom = null;
        syncOnlineMatch(msg.match);
        break;
      case 'match:move':
        G.viewIndex = null;
        if (G.reviewOpen) closeReview(true);
        if (msg.lastMove && msg.lastMove.move) {
          const lm = msg.lastMove.move;
          const movedPc = msg.match && msg.match.board && msg.match.board[lm.path[lm.path.length - 1][0]] ? msg.match.board[lm.path[lm.path.length - 1][0]][lm.path[lm.path.length - 1][1]] : 1;
        }
        syncOnlineMatch(msg.match);
        break;
      case 'move:rejected':
        toast(t('moveRejected'));
        if (msg.match) syncOnlineMatch(msg.match);
        break;
      case 'match:opponent_disconnected':
        if (G.mySide === 1) G.blackConnected = false;
        else G.whiteConnected = false;
        paintConnArcsLive();
        toast(t('oppDisconn'));
        break;
      case 'match:opponent_reconnected':
        if (G.mySide === 1) G.blackConnected = true;
        else G.whiteConnected = true;
        paintConnArcsLive();
        break;
      case 'match:draw_offer':
        if (G.isOnline && !G.gameOver && msg.matchId === G.onlineMatchId) { $('drawOfferFrom').textContent = msg.fromName || ''; $('drawOfferModal').classList.add('show'); }
        break;
      case 'match:draw_offer_sent': toast(t('drawOfferSent')); break;
      case 'match:draw_response': if (!msg.self) toast(msg.accepted ? t('drawAccepted') : t('drawDeclined')); break;
      case 'match:draw_error': toast(trErr(msg.error || t('genericErr'))); break;
      case 'match:finished':
        $('drawOfferModal').classList.remove('show'); $('playerActionsModal').classList.remove('show');
        G.viewIndex = null;
        syncOnlineMatch(msg.match);
        if (G.gameOver) {
          startPostGameAnalysis();
          refreshMe();
        }
        break;
      case 'friend:presence':
        if (currentScreenId() === 's-account') loadFriends();
        if (currentScreenId() === 's-play-friends') loadPlayFriendsScreen();
        if (currentScreenId() === 's-add-friends') {
          loadSuggestions();
          if ($('friendSearchInput').value.trim().replace(/^@+/, '').length >= 2) runFriendSearch(true);
        }
        break;
      case 'friend:request':
        if (currentScreenId() === 's-account') loadFriends();
        if (currentScreenId() === 's-add-friends') {
          loadSuggestions();
          if ($('friendSearchInput').value.trim().replace(/^@+/, '').length >= 2) runFriendSearch(true);
        }
        break;
      case 'friend:accepted':
        if (msg.user && (msg.user.displayName || msg.user.username)) toast(t('friendAcceptedMsg', { name: displayNameFor(msg.user) }));
        if (currentScreenId() === 's-account') loadFriends();
        if (currentScreenId() === 's-play-friends') loadPlayFriendsScreen();
        if (currentScreenId() === 's-add-friends') {
          loadSuggestions();
          if ($('friendSearchInput').value.trim().replace(/^@+/, '').length >= 2) runFriendSearch(true);
        }
        break;
      case 'friend:declined':
      case 'friends:updated':
        if (currentScreenId() === 's-account') loadFriends();
        if (currentScreenId() === 's-play-friends') loadPlayFriendsScreen();
        if (currentScreenId() === 's-add-friends') {
          loadSuggestions();
          if ($('friendSearchInput').value.trim().replace(/^@+/, '').length >= 2) runFriendSearch(true);
        }
        break;
      case 'invite:received':
        toast(t('inviteReceivedMsg', { name: msg.invite.fromDisplayName || msg.invite.fromUsername }));
        if (currentScreenId() === 's-account') loadFriends();
        if (currentScreenId() === 's-play-friends') loadPlayFriendsScreen();
        break;
      case 'invite:declined':
        toast(t('inviteDeclinedMsg'));
        if (currentScreenId() === 's-play-friends') loadPlayFriendsScreen();
        break;
      case 'invite:expired':
        toast(t('inviteExpiredMsg'));
        if (currentScreenId() === 's-play-friends') loadPlayFriendsScreen();
        if (currentScreenId() === 's-account') loadFriends();
        break;
    }
  }

  function syncOnlineMatch(m) {
    if (!m || !currentUser) return;
    const isWhite = m.whiteId === currentUser.id;
    const isBlack = m.blackId === currentUser.id;
    if (!isWhite && !isBlack) return;

    const previousBoard = G.board;
    const isNewMatch = G.onlineMatchId !== m.id;
    if (isNewMatch) G.capturedByType = { white: { men: 0, kings: 0 }, black: { men: 0, kings: 0 } };
    else if (Array.isArray(previousBoard) && Array.isArray(m.board)) {
      const beforeCounts = E.counts(previousBoard);
      const afterCounts = E.counts(m.board);
      const whiteLost = Math.max(0, beforeCounts.white - afterCounts.white);
      const blackLost = Math.max(0, beforeCounts.black - afterCounts.black);
      const whiteKingsLost = Math.min(whiteLost, Math.max(0, beforeCounts.whiteKings - afterCounts.whiteKings));
      const blackKingsLost = Math.min(blackLost, Math.max(0, beforeCounts.blackKings - afterCounts.blackKings));
      G.capturedByType.white.kings += whiteKingsLost;
      G.capturedByType.white.men += whiteLost - whiteKingsLost;
      G.capturedByType.black.kings += blackKingsLost;
      G.capturedByType.black.men += blackLost - blackKingsLost;
    }
    G.isOnline = true;
    G.onlineMatchId = m.id;
    G.onlineMoveNumber = m.moveNumber;
    if (isNewMatch) {
      G.analysisToken++;
      G.analyses = [];
      G.analysisSummary = null;
      G.analysisDone = false;
    }
    G.mode = m.mode;
    G.mySide = isWhite ? 1 : -1;
    G.flipped = !isWhite;
    G.board = E.copyBoard(m.board);
    G.turn = m.turn;
    G.whiteName = m.whiteDisplayName || m.whiteName || t('white');
    G.blackName = m.blackDisplayName || m.blackName || t('black');
    G.whiteElo = m.whiteElo ?? m.whiteEloBefore ?? m.whiteEloAfter ?? null;
    G.blackElo = m.blackElo ?? m.blackEloBefore ?? m.blackEloAfter ?? null;
    G.whiteUsername = m.whiteUsername || '';
    G.blackUsername = m.blackUsername || '';
    G.whiteCountry = normalizeCountryCode(m.whiteCountry);
    G.blackCountry = normalizeCountryCode(m.blackCountry);
    G.whiteDeviceType = m.whiteDeviceType || 'desktop';
    G.blackDeviceType = m.blackDeviceType || 'desktop';
    G.whiteConnected = m.whiteConnected !== false;
    G.blackConnected = m.blackConnected !== false;
    G.selected = null;
    G.activeMoves = [];
    G.stepIndex = 0;
    G.thinking = false;
    G.gameOver = m.status === 'finished';
    G.winner = m.winner || 0;
    G.endReason = m.endReason || '';
    G.whiteEloBefore = m.whiteEloBefore ?? null;
    G.blackEloBefore = m.blackEloBefore ?? null;
    G.whiteEloAfter = m.whiteEloAfter ?? null;
    G.blackEloAfter = m.blackEloAfter ?? null;
    G.whiteEloDelta = m.whiteEloDelta || 0;
    G.blackEloDelta = m.blackEloDelta || 0;
    G.legalMoves = G.gameOver ? [] : E.generateMoves(G.board, G.turn);
    G.viewIndex = null;

    const cnt = E.counts(G.board);
    G.captured.whiteLost = Math.max(0, 12 - cnt.white);
    G.captured.blackLost = Math.max(0, 12 - cnt.black);

    if (Array.isArray(m.moves) && m.moves.length) {
      G.history = m.moves.map(r => ({
        moveNumber: r.moveNumber,
        turn: r.turn,
        from: r.move.from,
        path: r.move.path,
        captures: r.move.captures || [],
        promote: !!r.move.promote,
        boardBefore: r.boardBefore,
        boardAfter: r.boardAfter,
        notation: r.notation
      }));
      G.capturedByType = { white: { men: 0, kings: 0 }, black: { men: 0, kings: 0 } };
      for (const h of G.history) {
        if (!Array.isArray(h.boardBefore) || !Array.isArray(h.captures)) continue;
        for (const sq of h.captures) {
          const victim = h.boardBefore[sq[0]] && h.boardBefore[sq[0]][sq[1]];
          if (!victim) continue;
          const bucket = victim > 0 ? G.capturedByType.white : G.capturedByType.black;
          if (Math.abs(victim) === 2) bucket.kings++;
          else bucket.men++;
        }
      }
      const last = m.moves[m.moves.length - 1];
      G.lastMove = { from: last.move.from, to: last.move.path[last.move.path.length - 1] };
    } else if (m.moveNumber === 0) {
      G.history = [];
      G.lastMove = null;
    }

    G.clock.limit = m.timeLimitMs;
    G.clock.rem = [m.whiteRemMs, m.blackRemMs];
    G.clock.live = true;
    G.clock.paused = false;
    G.clock.active = G.gameOver ? 0 : m.turn;
    G.clock.last = Date.now();

    stopOnlineClientTimers();
    if (!G.gameOver) clientClockTimer = setInterval(paintClocks, 200);

    matchReturnScreen = 's-online';
    document.body.dataset.view = 'game';
    document.body.dataset.sticky = '0';
    renderGame();
  }

  function sendOnlineMove(fullMove) {
    if (!ws || ws.readyState !== 1) {
      toast(t('wsDisconn'));
      connectWS();
      return;
    }
    const evId = 'ev_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
    ws.send(JSON.stringify({
      type: 'match:move',
      matchId: G.onlineMatchId,
      moveNumber: G.onlineMoveNumber,
      move: fullMove,
      clientEventId: evId
    }));
  }

  // ---------- Navigation Stack & Screen Management ----------
  function currentScreenId() {
    const el = document.querySelector('.m-screen.show');
    return el ? el.id : 's-main';
  }

  function displayNameFor(u) {
    if (!u) return '';
    const dn = typeof u.displayName === 'string' ? u.displayName.trim() : '';
    return dn || u.username || '';
  }

  function handleText(username, isGuest) {
    if (isGuest || !username || username === 'Deleted User') return '';
    return '@' + username;
  }

  function makeIdStack(displayName, username, opts = {}) {
    const wrap = document.createElement('div');
    wrap.className = 'id-stack';
    const dn = document.createElement('span');
    dn.className = (opts.displayClass || 'id-display') + ' id-display-row';
    if (opts.dotClass) {
      const dot = document.createElement('span');
      dot.className = opts.dotClass;
      dn.appendChild(dot);
    }
    if (opts.country) {
      const f = makeFlagImg(opts.country);
      if (f) dn.appendChild(f);
    }
    dn.appendChild(document.createTextNode(displayName || username || ''));
    wrap.appendChild(dn);
    const h = handleText(username, !!opts.isGuest);
    if (h) {
      const uh = document.createElement('span');
      uh.className = 'user-handle';
      uh.textContent = h;
      wrap.appendChild(uh);
    }
    return wrap;
  }

  function paintAccountFab() {
    const fab = $('accountFab');
    const dot = $('accountDot');
    if (!currentUser) {
      dot.hidden = true;
      fab.className = 'account-fab';
      fab.setAttribute('aria-label', t('accountBtn'));
    } else if (currentUser.isGuest) {
      dot.hidden = false;
      dot.className = 'account-dot guest';
      fab.className = 'account-fab guest';
      fab.setAttribute('aria-label', displayNameFor(currentUser));
    } else {
      dot.hidden = false;
      dot.className = 'account-dot';
      fab.className = 'account-fab signed-in';
      fab.setAttribute('aria-label', `${displayNameFor(currentUser)} @${currentUser.username} · ${currentUser.elo}`);
    }
  }

  function showAuthMode(mode) {
    $('authFormLogin').style.display = mode === 'login' ? 'flex' : 'none';
    $('authFormReg').style.display = mode === 'register' ? 'flex' : 'none';
    $('authFormRec').style.display = mode === 'recover' ? 'flex' : 'none';
    $('authMsg').textContent = '';
    $('authMsg').className = 'm-sub';
  }

  function buildLogicalPath(id) {
    if (id === 's-placement') return ['s-placement'];
    const path = [];
    let cur = id;
    const seen = new Set();
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      path.unshift(cur);
      if (cur === 's-add-friends') {
        cur = addFriendsReturnTo || 's-account';
      } else if (cur === 's-account') {
        cur = accountReturnTo || 's-main';
      } else {
        cur = PARENT_SCREEN[cur] ?? null;
      }
    }
    if (path[0] !== 's-main') path.unshift('s-main');
    return path;
  }

  function showScreen(id, opts = {}) {
    const prevScreen = currentScreenId();
    // Enforce mandatory one-time placement screen for newly registered accounts BEFORE entering the app
    if (currentUser && !currentUser.isGuest && currentUser.needsPlacement && !pendingRecovery && id !== 's-placement') {
      id = 's-placement';
      opts = {};
    } else if (
      currentUser &&
      !currentUser.isGuest &&
      !currentUser.needsPlacement &&
      !pendingRecovery &&
      !normalizeCountryCode(currentUser.country) &&
      id !== 's-country'
    ) {
      // Enforce mandatory country selection IMMEDIATELY after experience level placement
      countryPickerMode = 'onboarding';
      id = 's-country';
      opts = {};
    }

    // Require login/guest session before entering Online screens (except Account itself)
    if (['s-online', 's-casual-match', 's-casual-rooms', 's-casual-room-create', 's-casual-room-join', 's-play-friends'].includes(id) && !currentUser) {
      afterAuthGoTo = id;
      id = 's-account';
      opts = Object.assign({}, opts, { forceAuthForm: 'login', returnTo: opts.returnTo || prevScreen || 's-main' });
    }

    if (opts.forceAuthForm) accountForceForm = opts.forceAuthForm;
    else if (id === 's-account') accountForceForm = null;

    if (id === 's-account' && !opts.back) {
      if (opts.returnTo) {
        accountReturnTo = opts.returnTo;
      } else if (prevScreen && !['s-account', 's-add-friends', 's-placement', 's-country'].includes(prevScreen)) {
        accountReturnTo = prevScreen;
      }
    }

    if (id === 's-add-friends' && opts.returnTo) {
      addFriendsReturnTo = opts.returnTo;
    }

    if (id === 's-main' || id === 's-placement' || (id === 's-country' && countryPickerMode === 'onboarding')) {
      navStack = [id];
    } else if (opts.replacePath || !opts.back) {
      // Strictly maintain canonical logical parent hierarchy — never retain stale/abandoned screens!
      navStack = buildLogicalPath(id);
    }

    const prevActive = document.activeElement;
    document.querySelectorAll('.m-screen').forEach(s => s.classList.toggle('show', s.id === id));
    if (prevActive && typeof prevActive.blur === 'function') {
      const ownerScreen = typeof prevActive.closest === 'function' ? prevActive.closest('.m-screen') : null;
      if (ownerScreen && ownerScreen.id !== id) {
        try { prevActive.blur(); } catch (_e) {}
      }
    }
    document.body.dataset.screen = id;
    document.body.dataset.sticky = FIXED_SCREENS.has(id) ? '1' : '0';

    if (id === 's-offline') updateOfflineVisibility();
    else if (id === 's-placement') renderPlacementScreen();
    else if (id === 's-casual-match') {
      paintConnBadges();
      updateCasualMatchUI();
      if (!opts.back) startCasualQueueDirect();
    } else if (id === 's-ranked') loadRankedScreen();
    else if (id === 's-leaderboard') loadLeaderboardScreen();
    else if (id === 's-play-friends') loadPlayFriendsScreen();
    else if (id === 's-add-friends') {
      paintAddFriendsScreen();
    } else if (id === 's-casual-rooms') updateCasualRoomsUI();
    else if (id === 's-casual-room-create') updateCasualRoomsUI();
    else if (id === 's-casual-room-join') {
      paintConnBadges();
      updateCasualRoomsUI();
      if (!opts.back) startAutoJoinRoomDirect();
    } else if (id === 's-account') {
      paintAccountScreen();
    } else if (id === 's-settings') {
      paintSettingsScreen();
    } else if (id === 's-lang-select') {
      paintLangWideList();
    } else if (id === 's-country') {
      paintCountryScreen();
      if (countryPickerMode === 'settings' && currentUser && !currentUser.isGuest) {
        const prevCountry = currentUser.country;
        const prevNext = currentUser.nextCountryChangeAt;
        api('/api/auth/me').then(d => {
          if (d && d.user) {
            currentUser = d.user;
            const changed = d.user.country !== prevCountry || d.user.nextCountryChangeAt !== prevNext;
            if (changed) {
              paintSettingsScreen();
              if (currentScreenId() === 's-country') paintCountryScreen();
            }
          }
        }).catch(() => {});
      }
    } else if (id === 's-privacy') {
      loadPrivacyScreen();
    } else if (id === 's-how') renderHowTo();
    else if (id === 's-about') renderAbout();

    if (prevScreen !== id) {
      const nextEl = $(id);
      if (nextEl) void nextEl.offsetHeight;
      diagReport('ui:screen', `${prevScreen || '-'}->${id}`);
    }
  }

  function goBack() {
    const cur = currentScreenId();
    // Placement and mandatory post-placement country onboarding cannot be bypassed via Back
    if (cur === 's-placement') return true;
    if (cur === 's-country' && countryPickerMode === 'onboarding') return true;
    if (cur === 's-main') return false;
    let target = cur === 's-add-friends'
      ? (addFriendsReturnTo || 's-account')
      : (cur === 's-account'
        ? (accountReturnTo || 's-main')
        : (PARENT_SCREEN[cur] || 's-main'));
    if (['s-online', 's-casual-match', 's-casual-rooms', 's-casual-room-create', 's-casual-room-join', 's-play-friends'].includes(target) && !currentUser) {
      target = 's-main';
    }
    showScreen(target, { back: true, replacePath: true });
    return true;
  }

  function updateOnlineSubScreens() {
    paintConnBadges();
    if (currentScreenId() === 's-casual-match') updateCasualMatchUI();
    if (currentScreenId() === 's-ranked') updateRankedScreenUI();
    if (currentScreenId() === 's-casual-room-create' || currentScreenId() === 's-casual-room-join') updateCasualRoomsUI();
  }

  // ---------- Language & Chip Painters ----------
  function applyLanguage() {
    document.documentElement.lang = prefs.lang;
    document.documentElement.dir = prefs.lang === 'ar' ? 'rtl' : 'ltr';
    document.title = `Checkers Royale ${APP_VERSION}`;
    document.querySelectorAll('[data-m]').forEach(el => {
      const k = el.dataset.m;
      if (T.en[k] !== undefined || (T[prefs.lang] && T[prefs.lang][k] !== undefined)) {
        el.textContent = t(k);
      }
    });
    document.querySelectorAll('[data-ph]').forEach(el => {
      el.setAttribute('placeholder', t(el.dataset.ph));
    });
    const ariaMap = {
      'screen-game': 'ariaGame',
      board: 'ariaBoard',
      navStrip: 'ariaNav',
      reviewPanel: 'ariaReview',
      accountFab: 'ariaAccount',
      offCustomMin: 'ariaMinutes',
      crCustomMin: 'ariaMinutes',
      btnClearFriendSearch: 'ariaClear'
    };
    Object.entries(ariaMap).forEach(([id, key]) => {
      const el = $(id);
      if (el) el.setAttribute('aria-label', t(key));
    });
    $('verBadge').textContent = VERSION_LABEL;
    paintAccountFab();
    paintConnBadges();
    paintLvlChips();
    paintTimeChips('off');
    paintTimeChips('cr');
    paintColorChips();
    paintSettingsScreen();
    paintSecPrivInfoLists();
    if (currentScreenId() === 's-how') renderHowTo();
    if (currentScreenId() === 's-about') renderAbout();
    if (currentScreenId() === 's-account') paintAccountScreen();
    if (currentScreenId() === 's-privacy') loadPrivacyScreen();
    if (currentScreenId() === 's-lang-select') paintLangWideList();
    if (currentScreenId() === 's-country') paintCountryScreen();
    if (currentScreenId() === 's-placement') renderPlacementScreen();
    if (currentScreenId() === 's-play-friends') loadPlayFriendsScreen();
    if (currentScreenId() === 's-add-friends') paintAddFriendsScreen();
    if (currentScreenId() === 's-ranked') updateRankedScreenUI();
    if (currentScreenId() === 's-leaderboard') loadLeaderboardScreen();
    if (document.body.dataset.view === 'game') renderGame();
  }

  function paintLangWideList() {
    const box = $('langWideList');
    if (!box) return;
    if (box.children.length === SUPPORTED_LANGS.length) {
      Array.from(box.children).forEach(btn => {
        const isAct = prefs.lang === btn.dataset.l;
        btn.classList.toggle('active', isAct);
        let chk = btn.querySelector('.lang-check');
        if (isAct && !chk) {
          chk = document.createElement('span');
          chk.className = 'lang-check';
          chk.textContent = '✓';
          btn.appendChild(chk);
        } else if (!isAct && chk) {
          chk.remove();
        }
      });
      return;
    }
    box.replaceChildren();
    SUPPORTED_LANGS.forEach(code => {
      const btn = document.createElement('button');
      btn.type = 'button';
      const isAct = prefs.lang === code;
      btn.className = 'lang-wide-btn' + (isAct ? ' active' : '');
      btn.dataset.l = code;
      const lbl = document.createElement('span');
      lbl.textContent = LANG_NATIVE[code] || code;
      btn.appendChild(lbl);
      if (isAct) {
        const chk = document.createElement('span');
        chk.className = 'lang-check';
        chk.textContent = '✓';
        btn.appendChild(chk);
      }
      btn.onclick = () => {
        if (prefs.lang === code) return;
        prefs.lang = code;
        savePrefs(true);
        applyLanguage();
      };
      box.appendChild(btn);
    });
  }

  function paintSettingsScreen() {
    const langEl = $('settingsCurrentLang');
    if (langEl) langEl.textContent = LANG_NATIVE[prefs.lang] || prefs.lang;
    const countryEl = $('settingsCurrentCountry');
    if (countryEl) {
      const activeCode = (currentUser && !currentUser.isGuest) ? normalizeCountryCode(currentUser.country) : null;
      countryEl.textContent = (activeCode && C) ? C.getName(activeCode, prefs.lang) : t('countryNone');
    }
  }

  function paintSecPrivInfoLists() {
    const fill = (id, key) => {
      const ul = $(id);
      if (!ul || ul.dataset.lang === prefs.lang) return;
      ul.dataset.lang = prefs.lang;
      ul.replaceChildren();
      const arr = t(key);
      (Array.isArray(arr) ? arr : []).forEach(txt => {
        const li = document.createElement('li');
        li.textContent = txt;
        ul.appendChild(li);
      });
    };
    fill('secInfoList', 'secInfoBullets');
    fill('privacyInfoList', 'privacyInfoBullets');
  }

  function paintLvlChips() {
    const box = $('lvlChips');
    if (!box) return;
    if (box.children.length === LEVEL_KEYS.length && box.dataset.lang === prefs.lang) {
      Array.from(box.children).forEach((b, i) => {
        b.classList.toggle('on', prefs.level === LEVEL_KEYS[i]);
      });
      return;
    }
    box.dataset.lang = prefs.lang;
    box.replaceChildren();
    LEVEL_KEYS.forEach(k => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'm-chip' + (prefs.level === k ? ' on' : '');
      b.textContent = t(k);
      b.onclick = () => {
        if (prefs.level === k) return;
        prefs.level = k;
        savePrefs();
        paintLvlChips();
      };
      box.appendChild(b);
    });
  }

  function paintColorChips() {
    document.querySelectorAll('#offColorChips .m-chip, #crColorChips .m-chip').forEach(b => {
      b.classList.toggle('on', b.dataset.c === prefs.color);
    });
  }

  function paintTimeChips(prefix) {
    const map = {
      off: ['offTimeChips', 'offCustomBox', 'offCustomMin', 'offCustomHint'],
      cr: ['crTimeChips', 'crCustomBox', 'crCustomMin', 'crCustomHint']
    };
    const ids = map[prefix];
    if (!ids) return;
    const [boxId, custId, inpId, hintId] = ids;
    const box = $(boxId);
    const customBox = $(custId);
    const customInput = $(inpId);
    const customHint = $(hintId);
    if (box.children.length === TIMES.length && box.dataset.lang === prefs.lang) {
      Array.from(box.children).forEach((b, i) => {
        b.classList.toggle('on', prefs.time === TIMES[i]);
      });
    } else {
      box.dataset.lang = prefs.lang;
      box.replaceChildren();
      TIMES.forEach(v => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'm-chip' + (prefs.time === v ? ' on' : '');
        b.textContent = v === 'custom' ? t('custom') : `${v} ${t('min')}`;
        b.onclick = () => {
          if (prefs.time === v) return;
          prefs.time = v;
          savePrefs();
          paintTimeChips('off');
          paintTimeChips('cr');
        };
        box.appendChild(b);
      });
    }
    customBox.style.display = prefs.time === 'custom' ? '' : 'none';
    if (customInput.value !== prefs.customMin) customInput.value = prefs.customMin;
    const ok = prefs.time !== 'custom' || validCustom(prefs.customMin);
    const bad = prefs.time === 'custom' && prefs.customMin !== '' && !validCustom(prefs.customMin);
    customInput.classList.toggle('bad', bad);
    customHint.textContent = bad ? t('errTime') : t('hint');
    customHint.classList.toggle('err', bad);
    $('mStartOfflineMatch').classList.toggle('dis', !ok);
    $('btnCreateRoom').classList.toggle('dis', !ok);
  }

  function updateOfflineVisibility() {
    document.querySelectorAll('[data-off-mode]').forEach(b => b.classList.toggle('on', b.dataset.offMode === prefs.offMode));
    $('offLvlCard').style.display = prefs.offMode === 'ai' ? '' : 'none';
    paintLvlChips();
    paintColorChips();
    paintTimeChips('off');
  }

  function updateCasualMatchUI() {
    paintConnBadges();
  }

  function updateCasualRoomsUI() {
    const isWaiting = !!onlineWaitingRoom;
    $('crCreateSettingsWrap').style.display = isWaiting ? 'none' : 'flex';
    $('waitingRoomBox').style.display = isWaiting ? 'flex' : 'none';
    $('crCreateActionWrap').style.display = isWaiting ? 'none' : 'flex';
    $('crCancelWaitingWrap').style.display = isWaiting ? 'flex' : 'none';
    $('crCreateScroll').classList.toggle('center-content', isWaiting);
    if (isWaiting) {
      $('roomWaitText').textContent = onlineWaitingMode === 'friend' ? t('friendWaitMsg') : t('publicRoomWaitMsg');
    }
    paintColorChips();
    paintTimeChips('cr');
    paintConnBadges();
  }

  function updateRankedScreenUI() {
    const isReg = !!(currentUser && !currentUser.isGuest);
    $('rankedGuestNotice').style.display = isReg ? 'none' : 'flex';
    $('rankedStatsCard').style.display = isReg ? 'flex' : 'none';
    $('rankedHistoryCard').style.display = isReg ? 'flex' : 'none';
    $('btnFindRanked').style.display = (isReg && !inRankedQueue) ? '' : 'none';
    $('btnCancelQueue').style.display = (isReg && inRankedQueue) ? '' : 'none';
    $('rankedWaitBox').style.display = (isReg && inRankedQueue) ? 'flex' : 'none';

    if (isReg) {
      $('rkElo').textContent = currentUser.elo;
      $('rkRank').textContent = currentUser.rank ? `#${currentUser.rank}` : '#-';
      const wdl = $('rkWdlGrid');
      wdl.replaceChildren();
      [[t('statsW'), currentUser.wins], [t('statsL'), currentUser.losses], [t('statsD'), currentUser.draws]].forEach(([lbl, val]) => {
        const d = document.createElement('div');
        d.className = 'stat-tile';
        const s = document.createElement('strong');
        s.textContent = val;
        const sp = document.createElement('span');
        sp.textContent = lbl;
        d.append(s, sp);
        wdl.appendChild(d);
      });
    }
  }

  async function loadRankedScreen() {
    updateRankedScreenUI();
    if (currentUser && !currentUser.isGuest) {
      await loadRankedHistory();
    }
  }

  async function loadRankedHistory() {
    const list = $('rkHistoryList');
    if (!currentUser || currentUser.isGuest) {
      list.replaceChildren();
      return;
    }
    try {
      const data = await api('/api/history');
      const ranked = (data.matches || []).filter(m => m.mode === 'ranked');
      list.replaceChildren();
      if (!ranked.length) {
        const empty = document.createElement('div');
        empty.className = 'm-sub';
        empty.textContent = t('noRankedHistory');
        list.appendChild(empty);
        return;
      }
      renderMatchRows(list, ranked);
    } catch (_e) {}
  }

  async function openPlayerProfileModal(username) {
    const seq = ++profileLoadSeq;
    try {
      const data = await api(`/api/profile/${encodeURIComponent(username)}`);
      if (seq !== profileLoadSeq) return;
      const p = data.profile;
      if (!p) return;
      const dn = displayNameFor(p);
      $('ppAvatar').textContent = (dn || '?').slice(0, 1).toUpperCase();
      setFlagImg($('ppFlag'), p.country);
      $('ppName').textContent = dn;
      const ph = handleText(p.username, p.isGuest);
      $('ppHandle').textContent = ph;
      $('ppHandle').hidden = !ph;

      const cNameEl = $('ppCountryName');
      if (cNameEl) {
        const cCode = normalizeCountryCode(p.country);
        const cName = (cCode && C) ? C.getName(cCode, prefs.lang) : '';
        cNameEl.textContent = cName;
        cNameEl.hidden = !cName;
      }

      $('ppStatus').textContent = p.online ? t('online') : t('offline');
      $('ppElo').textContent = p.elo;
      $('ppRank').textContent = p.rank ? `#${p.rank}` : '#-';

      const wins = Number(p.wins) || 0;
      const losses = Number(p.losses) || 0;
      const draws = Number(p.draws) || 0;
      const total = typeof p.totalMatches === 'number' ? p.totalMatches : (wins + losses + draws);
      const wr = typeof p.winRate === 'number' ? p.winRate : (total > 0 ? Math.round((wins / total) * 100) : 0);
      if ($('ppMatches')) $('ppMatches').textContent = String(total);
      if ($('ppWinRate')) $('ppWinRate').textContent = `${wr}%`;

      const wdl = $('ppWdlGrid');
      wdl.replaceChildren();
      [[t('statsW'), wins], [t('statsL'), losses], [t('statsD'), draws]].forEach(([lbl, val]) => {
        const d = document.createElement('div');
        d.className = 'stat-tile';
        const s = document.createElement('strong'); s.textContent = val;
        const sp = document.createElement('span'); sp.textContent = lbl;
        d.append(s, sp);
        wdl.appendChild(d);
      });

      const invBtn = $('ppInviteBtn');
      if (invBtn) {
        const canInvite = !!(currentUser && !currentUser.isGuest && p.isFriend && !p.isSelf);
        invBtn.style.display = canInvite ? '' : 'none';
        invBtn.onclick = null;
        if (canInvite) {
          const outPending = (p.pendingInvite && p.pendingInvite.direction === 'out') || pendingOutgoingInviteByFriend.has(p.id);
          if (outPending) {
            invBtn.textContent = t('invitePending');
            invBtn.disabled = true;
          } else if (p.online) {
            invBtn.textContent = t('inviteToPlayBtn');
            invBtn.disabled = false;
            invBtn.onclick = async () => {
              invBtn.disabled = true;
              try {
                const mins = chosenMinutes() || 10;
                const r = await api('/api/invites/send', {
                  method: 'POST',
                  body: { friendId: p.id, timeMinutes: mins, colorPref: prefs.color || 'random' }
                });
                pendingOutgoingInviteByFriend.set(p.id, { id: r.inviteId, to_id: p.id, expires_at: r.expiresAt });
                invBtn.textContent = t('invitePending');
                invBtn.disabled = true;
                toast(t('inviteSentMsg'));
                scheduleInviteExpiryRefresh(Array.from(pendingOutgoingInviteByFriend.values()));
              } catch (e) {
                invBtn.disabled = !p.online;
                toast(e.message);
              }
            };
          } else {
            invBtn.textContent = t('inviteToPlayBtn');
            invBtn.disabled = true;
          }
        }
      }

      $('playerProfileModal').classList.add('show');
    } catch (e) {
      toast(e.message);
    }
  }

  function buildLeaderboardRow(r, isMe) {
    const btn = document.createElement('button');
    btn.type = 'button';
    let cls = 'lb-row';
    if (r.rank === 1) cls += ' top1';
    else if (r.rank === 2) cls += ' top2';
    else if (r.rank === 3) cls += ' top3';
    if (isMe) cls += ' me';
    btn.className = cls;

    const rk = document.createElement('span');
    rk.className = 'lb-rank';
    rk.textContent = `#${r.rank}`;

    const dn = displayNameFor(r);
    const av = document.createElement('span');
    av.className = 'lb-avatar';
    av.textContent = (dn || '?').slice(0, 1).toUpperCase();

    const info = document.createElement('span');
    info.className = 'lb-info';
    const idBlock = makeIdStack(dn, r.username, {
      dotClass: r.online ? 'dot-on' : 'dot-off',
      displayClass: 'id-display lb-name',
      country: r.country
    });
    const sm = document.createElement('span');
    sm.className = 'lb-sub';
    sm.textContent = `${t('statsW')} ${r.wins} · ${t('statsL')} ${r.losses} · ${t('statsD')} ${r.draws}`;
    info.append(idBlock, sm);

    const elo = document.createElement('strong');
    elo.className = 'lb-elo';
    elo.textContent = r.elo;

    btn.append(rk, av, info, elo);
    btn.onclick = () => openPlayerProfileModal(r.username);
    return btn;
  }

  async function loadLeaderboardScreen() {
    const seq = ++leaderboardLoadSeq;
    const list = $('lbTopList');
    const pin = $('lbMyRankPin');
    const pinContent = $('lbMyRankContent');
    const note = $('lbCountNote');
    list.replaceChildren();
    pinContent.replaceChildren();
    pin.style.display = 'none';
    note.textContent = '';

    try {
      const data = await api('/api/leaderboard?limit=100');
      if (seq !== leaderboardLoadSeq) return;
      const rows = data.leaderboard || [];
      const total = data.totalPlayers != null ? data.totalPlayers : rows.length;
      if (!rows.length) {
        const empty = document.createElement('div');
        empty.className = 'empty-box';
        empty.textContent = t('noLeaderboardYet');
        list.appendChild(empty);
        return;
      }
      note.textContent = t('lbCountFmt', { shown: rows.length, total });
      const myId = currentUser && !currentUser.isGuest ? currentUser.id : null;
      rows.forEach(r => {
        list.appendChild(buildLeaderboardRow(r, myId !== null && r.id === myId));
      });
      if (data.myRank && !data.myRank.inTop100) {
        const lbl = document.createElement('div');
        lbl.className = 'm-sub';
        lbl.textContent = t('myRankOutsideTop100');
        pinContent.append(lbl, buildLeaderboardRow(data.myRank, true));
        pin.style.display = 'block';
      }
    } catch (e) {
      toast(e.message);
    }
  }

  function renderMatchRows(container, rows) {
    rows.forEach(m => {
      const row = document.createElement('div');
      row.className = 'list-row';
      const meta = document.createElement('div');
      meta.className = 'meta';

      const players = document.createElement('div');
      players.className = 'match-players';
      const makeSide = (dnRaw, rawName, uname, country) => {
        const line = document.createElement('div');
        line.className = 'match-side';
        const isDel = rawName === 'Deleted User' || dnRaw === 'Deleted User';
        if (!isDel && country) {
          const f = makeFlagImg(country);
          if (f) line.appendChild(f);
        }
        const dEl = document.createElement('span');
        dEl.className = 'id-display';
        dEl.textContent = isDel ? t('deletedUserLabel') : (dnRaw || rawName || '?');
        line.appendChild(dEl);
        const h = isDel ? '' : handleText(uname, false);
        if (h) {
          const uEl = document.createElement('span');
          uEl.className = 'user-handle';
          uEl.textContent = h;
          line.appendChild(uEl);
        }
        return line;
      };
      players.append(
        makeSide(m.white_display_name, m.white_name, m.white_username, m.white_country),
        makeSide(m.black_display_name, m.black_name, m.black_username, m.black_country)
      );

      const sm = document.createElement('div');
      sm.className = 'sm';
      const myD = m.white_id === currentUser.id ? m.white_elo_delta : m.black_elo_delta;
      const modeLbl = (t('modeLabels') && t('modeLabels')[m.mode]) || m.mode;
      const dtStr = m.finished_at ? ` · ${formatDateTime(m.finished_at)}` : '';
      sm.textContent = `${modeLbl} · ${m.move_number} ${t('movesWord')}` + (m.mode === 'ranked' ? ` · ${myD >= 0 ? '+' : ''}${myD}` : '') + dtStr;
      meta.append(players, sm);
      row.append(meta);
      container.appendChild(row);
    });
  }

  // ---------- Privacy & Security (Settings -> #s-privacy) ----------
  function paintPrivacyToggles() {
    const isReg = !!(currentUser && !currentUser.isGuest);
    $('privGuestNotice').style.display = isReg ? 'none' : '';
    const onBtn = $('btnToggleOnlineStatus');
    const frBtn = $('btnToggleAllowFriendReq');
    onBtn.disabled = !isReg;
    frBtn.disabled = !isReg;
    const onlineOn = isReg ? (currentUser.showOnlineStatus !== false) : false;
    const reqOn = isReg ? (currentUser.allowFriendRequests !== false) : false;
    onBtn.textContent = onlineOn ? t('on') : t('off');
    onBtn.classList.toggle('on', onlineOn);
    frBtn.textContent = reqOn ? t('on') : t('off');
    frBtn.classList.toggle('on', reqOn);
  }

  async function loadPrivacyScreen() {
    paintPrivacyToggles();
    paintSecPrivInfoLists();
    const isReg = !!(currentUser && !currentUser.isGuest);
    $('privSecurityCard').style.display = isReg ? 'flex' : 'none';
    if ($('privDisplayNameForm')) $('privDisplayNameForm').style.display = 'none';
    if ($('btnPrivToggleDn')) $('btnPrivToggleDn').style.display = '';
    if ($('privChangePwForm')) $('privChangePwForm').style.display = 'none';
    if ($('btnPrivToggleCp')) $('btnPrivToggleCp').style.display = '';
    if ($('privRegenRecBox')) $('privRegenRecBox').style.display = 'none';
    if ($('btnToggleRegenRec')) $('btnToggleRegenRec').style.display = '';
    await loadSessionsScreen();
  }

  async function loadSessionsScreen() {
    const isReg = !!(currentUser && !currentUser.isGuest);
    const list = $('sessionsList');
    const note = $('privSessionsNote');
    const revokeBtn = $('btnRevokeOtherSessions');
    if (!list || !note || !revokeBtn) return;
    if (!isReg) {
      list.replaceChildren();
      note.textContent = currentUser ? t('guestsNoSessionsNote') : t('privGuestNote');
      revokeBtn.style.display = 'none';
      return;
    }
    note.textContent = t('activeSessionsDesc');
    const seq = ++sessionsLoadSeq;
    try {
      const data = await api('/api/auth/sessions');
      if (seq !== sessionsLoadSeq) return;
      list.replaceChildren();
      const sessions = Array.isArray(data.sessions) ? data.sessions : [];
      const hasOthers = sessions.some(s => !s.isCurrent);
      revokeBtn.style.display = hasOthers ? '' : 'none';
      if (!sessions.length) {
        note.textContent = t('noOtherSessionsNote');
        return;
      }
      sessions.forEach(s => {
        const row = document.createElement('div');
        row.className = 'sess-row';
        const left = document.createElement('div');
        left.className = 'sess-row-left';
        const devType = s.deviceType || 'desktop';
        const badgeIcon = document.createElement('span');
        badgeIcon.className = 'sess-dev-badge';
        badgeIcon.innerHTML = deviceIconSvg(devType);
        badgeIcon.title = deviceLabel(devType);
        const meta = document.createElement('div');
        meta.className = 'sess-meta';
        const title = document.createElement('strong');
        title.textContent = (!s.deviceLabel || s.deviceLabel === 'web') ? deviceLabel(devType) : s.deviceLabel;
        const sub = document.createElement('span');
        const dt = s.createdAt ? formatDateTime(s.createdAt) : '';
        sub.textContent = `${t('sessionStartedLbl')}: ${dt}`;
        meta.append(title, sub);
        left.append(badgeIcon, meta);
        row.appendChild(left);
        if (s.isCurrent) {
          const badge = document.createElement('span');
          badge.className = 'sess-cur';
          badge.textContent = t('currentSessionBadge');
          row.appendChild(badge);
        }
        list.appendChild(row);
      });
      if (!hasOthers) {
        const info = document.createElement('div');
        info.className = 'm-sub';
        info.textContent = t('noOtherSessionsNote');
        list.appendChild(info);
      }
    } catch (e) {
      note.textContent = e.message || t('genericErr');
      revokeBtn.style.display = 'none';
    }
  }

  function getCountryCooldownState(user = currentUser) {
    if (!user || user.isGuest) return { active: false, remainingMs: 0, nextAt: null };
    const nextAt = (typeof user.nextCountryChangeAt === 'number' && Number.isFinite(user.nextCountryChangeAt))
      ? user.nextCountryChangeAt
      : null;
    if (!nextAt) return { active: false, remainingMs: 0, nextAt: null };
    const serverNowEst = Date.now() + countryServerOffsetMs;
    const remainingMs = Math.max(0, nextAt - serverNowEst);
    return { active: remainingMs > 0, remainingMs, nextAt };
  }

  function formatCountryRemaining(ms) {
    const totalMin = Math.max(1, Math.ceil(Math.max(0, ms) / 60000));
    const d = Math.floor(totalMin / (24 * 60));
    const h = Math.floor((totalMin % (24 * 60)) / 60);
    const m = totalMin % 60;
    return String(t('countryTimeFmt'))
      .replace('{d}', String(d))
      .replace('{h}', String(h))
      .replace('{m}', String(m));
  }

  function openCountryConfirmModal(newCode) {
    const code = normalizeCountryCode(newCode);
    if (!code || !C) return;
    const curCode = (currentUser && !currentUser.isGuest) ? normalizeCountryCode(currentUser.country) : null;
    pendingCountryCode = code;
    setFlagImg($('countryConfirmFromFlag'), curCode);
    $('countryConfirmFromName').textContent = curCode ? C.getName(curCode, prefs.lang) : t('countryNone');
    setFlagImg($('countryConfirmToFlag'), code);
    const newName = C.getName(code, prefs.lang);
    $('countryConfirmToName').textContent = newName;
    $('countryConfirmBody').textContent = String(t('countryConfirmBody')).replace('{country}', newName);
    $('btnConfirmCountryChange').disabled = false;
    $('btnCancelCountryChange').disabled = false;
    $('countryConfirmModal').classList.add('show');
  }

  function closeCountryConfirmModal() {
    if (countryChangeBusy) return;
    pendingCountryCode = null;
    $('countryConfirmModal').classList.remove('show');
  }

  function finishCountryOnboarding() {
    countryPickerMode = 'settings';
    if (afterAuthGoTo && afterAuthGoTo !== 's-account' && afterAuthGoTo !== 's-placement' && afterAuthGoTo !== 's-country') {
      const dest = afterAuthGoTo;
      afterAuthGoTo = null;
      showScreen(dest);
    } else {
      showScreen('s-main');
    }
  }

  const countryRowCache = new Map(); // code -> { btn, nm, chk }
  let countryListBuilt = false;
  let countryListLang = null;
  let countryEmptyEl = null;

  function ensureCountryListBuilt(listEl) {
    if (countryListBuilt && countryRowCache.size === C.COUNTRIES.length) return;
    countryListBuilt = true;
    countryListLang = prefs.lang;
    countryRowCache.clear();
    listEl.replaceChildren();
    listEl.addEventListener('click', (ev) => {
      const btn = ev.target && typeof ev.target.closest === 'function' ? ev.target.closest('.country-item') : null;
      if (!btn || !btn.dataset.code) return;
      if (!currentUser || currentUser.isGuest) return;
      const code = btn.dataset.code;
      const curCode = normalizeCountryCode(currentUser.country);
      if (curCode === code) {
        toast(t('countryUnchanged'));
        return;
      }
      const liveCd = getCountryCooldownState(currentUser);
      if (liveCd.active) {
        toast(t('countryCooldownBlocked'));
        return;
      }
      openCountryConfirmModal(code);
    });
    const frag = document.createDocumentFragment();
    C.COUNTRIES.forEach(item => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'country-item';
      btn.dataset.code = item.code;
      const left = document.createElement('span');
      left.className = 'country-item-left';
      const f = makeFlagImg(item.code);
      if (f) left.appendChild(f);
      const nm = document.createElement('span');
      nm.textContent = C.getName(item.code, prefs.lang);
      left.appendChild(nm);
      const chk = document.createElement('span');
      chk.className = 'lang-check';
      chk.textContent = '✓';
      chk.hidden = true;
      btn.append(left, chk);
      countryRowCache.set(item.code, { btn, nm, chk });
      frag.appendChild(btn);
    });
    countryEmptyEl = document.createElement('div');
    countryEmptyEl.className = 'm-sub search-empty';
    countryEmptyEl.textContent = t('countryNoResults');
    countryEmptyEl.hidden = true;
    frag.appendChild(countryEmptyEl);
    listEl.appendChild(frag);
  }

  function renderCountryList(query = '') {
    const listEl = $('countryList');
    if (!listEl || !C) return;
    ensureCountryListBuilt(listEl);
    if (countryListLang !== prefs.lang) {
      countryListLang = prefs.lang;
      countryRowCache.forEach((entry, code) => {
        entry.nm.textContent = C.getName(code, prefs.lang);
      });
      if (countryEmptyEl) countryEmptyEl.textContent = t('countryNoResults');
    }
    const items = C.searchCountries(query, prefs.lang);
    const visibleCodes = new Set(items.map(it => it.code));
    const activeCode = (currentUser && !currentUser.isGuest) ? normalizeCountryCode(currentUser.country) : null;
    const cd = (currentUser && !currentUser.isGuest && activeCode)
      ? getCountryCooldownState(currentUser)
      : { active: false, remainingMs: 0, nextAt: null };
    countryRowCache.forEach(({ btn, chk }, code) => {
      const show = visibleCodes.has(code);
      btn.hidden = !show;
      if (!show) return;
      const isAct = activeCode === code;
      const isLocked = cd.active && !isAct;
      btn.classList.toggle('active', isAct);
      btn.classList.toggle('is-locked', isLocked);
      if (isLocked) btn.setAttribute('aria-disabled', 'true');
      else btn.removeAttribute('aria-disabled');
      chk.hidden = !isAct;
    });
    if (countryEmptyEl) countryEmptyEl.hidden = items.length > 0;
  }

  function paintCountryScreen() {
    const isOnboarding = countryPickerMode === 'onboarding';
    const isReg = !!(currentUser && !currentUser.isGuest);
    const activeCode = isReg ? normalizeCountryCode(currentUser.country) : null;
    $('countryBackBtn').style.visibility = isOnboarding ? 'hidden' : 'visible';
    $('countryScreenTitle').textContent = isOnboarding ? t('countryStepTitle') : t('countryPickerTitle');
    $('countryScreenSub').textContent = isOnboarding ? t('countryStepSub') : t('countrySub');
    $('countryCurrentBar').style.display = isOnboarding && !activeCode ? 'none' : 'flex';
    setFlagImg($('countryCurFlag'), activeCode);
    const curName = (activeCode && C) ? C.getName(activeCode, prefs.lang) : t('countryNone');
    $('countryCurName').textContent = curName;

    const cdBox = $('countryCooldownBox');
    if (cdBox) {
      const cd = (isReg && activeCode) ? getCountryCooldownState(currentUser) : { active: false };
      if (cd.active) {
        cdBox.style.display = 'flex';
        $('countryCooldownRemain').textContent = formatCountryRemaining(cd.remainingMs);
        $('countryCooldownNext').textContent = cd.nextAt ? formatDateTime(cd.nextAt) : '';
      } else {
        cdBox.style.display = 'none';
      }
    }

    const inp = $('countrySearchInput');
    if (inp) {
      $('btnClearCountrySearch').classList.toggle('show', inp.value.length > 0);
      renderCountryList(inp.value);
    } else {
      renderCountryList('');
    }
  }

  function paintAccountMgmt() {
    const card = $('accountMgmtCard');
    if (!card) return;
    card.style.display = (currentUser && !currentUser.isGuest) ? 'flex' : 'none';
  }

  // ---------- How to Play ----------
  let htActiveChapter = 'all';
  let htChainDemoStep = 0;

  function renderHowTo() {
    const box = $('howText');
    if (box && box.dataset.lang === prefs.lang && box.dataset.chapter === htActiveChapter && box.children.length > 0) return;
    if (box) {
      box.dataset.lang = prefs.lang;
      box.dataset.chapter = htActiveChapter;
    }
    const L = prefs.lang;
    const intro = {
      ar: 'دليل تفاعلي كامل خطوة بخطوة لقواعد Checkers Royale الحقيقية (رقعة 8×8، ملك طائر، أسر إجباري، أول أسر للجندي للأمام فقط ثم أسر متعدد في جميع الاتجاهات القطرية الأربعة دون تكرار أسر نفس القطعة).',
      en: 'A complete interactive step-by-step guide to the exact rules in Checkers Royale (8×8 board, flying kings, mandatory capture, forward-first man capture followed by 4-direction multi-capture chains with no duplicate captures).',
      fr: 'Un guide interactif étape par étape des règles exactes de Checkers Royale (damier 8×8, dames volantes, prise obligatoire, première prise du pion vers l’avant puis rafle dans les 4 diagonales sans reprendre deux fois la même pièce).'
    };

    const chapters = [
      { id: 'all', label: t('htChAll') || 'All' },
      { id: 'basics', label: t('htChBasics') || 'Basics' },
      { id: 'captures', label: t('htChCaptures') || 'Captures' },
      { id: 'kings', label: t('htChKings') || 'Kings & End' },
    ];

    const stepCaptions = {
      ar: [
        'البداية: الجندي الأبيض جاهز لبدء سلسلة أسر قانونية للأمام أولاً.',
        'الخطوة 1: ينفّذ الجندي الأسر الأول إلى الأمام قطرياً (الطريقة الوحيدة المسموحة لبدء الأسر).',
        'الخطوة 2: بعد نجاح الأسر الأول، يواصل الأسر للخلف قطرياً ضمن نفس السلسلة!'
      ],
      en: [
        'Start: The White man is ready to begin a legal capture chain forward first.',
        'Step 1: The man performs its first capture diagonally forward (the only allowed start).',
        'Step 2: After the first capture succeeds, it continues capturing diagonally backward in the same chain!'
      ],
      fr: [
        'Départ : le pion blanc est prêt à démarrer une rafle légale vers l’avant.',
        'Étape 1 : le pion effectue sa première prise en diagonale vers l’avant (seul départ autorisé).',
        'Étape 2 : après la première prise, il continue en diagonale vers l’arrière dans la même rafle !'
      ],
es: ["Inicio: la ficha blanca está lista para iniciar una secuencia legal de capturas hacia adelante.","Paso 1: la ficha realiza su primera captura en diagonal hacia adelante (la única forma permitida de comenzar).","Paso 2: después de la primera captura, continúa capturando en diagonal hacia atrás dentro de la misma secuencia."],
de: ["Start: Der weiße Stein kann eine legale Schlagfolge mit einem Schlag nach vorne beginnen.","Schritt 1: Der Stein schlägt zum ersten Mal diagonal nach vorne (nur so darf die Schlagfolge beginnen).","Schritt 2: Nach dem ersten Schlag setzt er dieselbe Schlagfolge diagonal rückwärts fort."],
pt: ["Início: a peça branca está pronta para começar uma sequência legal de capturas para frente.","Etapa 1: a peça faz sua primeira captura na diagonal para frente (a única forma permitida de iniciar).","Etapa 2: depois da primeira captura, continua capturando na diagonal para trás na mesma sequência."],
ru: ["Начало: белая шашка готова начать допустимую цепочку взятий ходом вперёд.","Шаг 1: шашка выполняет первое взятие по диагонали вперёд — это единственный разрешённый способ начать.","Шаг 2: после первого взятия она продолжает ту же цепочку, выполняя взятие по диагонали назад."],
zh: ["开始：白色棋子准备先向前开始合法的连续吃子。","第 1 步：棋子首次沿对角线向前吃子（这是唯一允许的起始方向）。","第 2 步：首次吃子后，棋子在同一连续吃子中继续沿对角线向后吃子。"],
ja: ["開始：白い駒は前方向から合法な連続取りを始める準備ができています。","ステップ1：駒が斜め前方向へ最初の取りを行います（開始時に許される唯一の方向です）。","ステップ2：最初の取りの後、同じ連続取りの中で斜め後ろ方向へ進みます。"],
ko: ["시작: 흰 말이 앞으로 시작하는 합법적인 연속 잡기를 준비합니다.","1단계: 말이 대각선 앞으로 첫 잡기를 합니다(허용되는 유일한 시작 방향).","2단계: 첫 잡기 후 같은 연속 잡기에서 대각선 뒤쪽으로 계속 잡습니다."]
    };

    const cards = [
      {
        ch: 'basics',
        ar: ['1. مقدمة وهدف اللعبة', 'هدفك في Checkers Royale هو أسر جميع قطع الخصم، أو حصره بلا أي نقلة قانونية، أو الفوز عند انتهاء وقته، أو عند استسلامه.'],
        en: ['1. Intro & Goal of the Game', 'Your goal in Checkers Royale is to capture all opponent pieces, leave them with no legal moves, win on time, or force a resignation.'],
        fr: ['1. Introduction et objectif', 'Votre objectif dans Checkers Royale est de capturer toutes les pièces adverses, bloquer tout coup légal, gagner au temps ou provoquer l’abandon.']
      ,
        es: ["1. Introducción y objetivo","El objetivo es capturar todas las piezas rivales, dejar al rival sin movimientos legales, ganar por tiempo o provocar su rendición."],
        de: ["1. Einführung und Spielziel","Ziel ist es, alle gegnerischen Steine zu schlagen, dem Gegner alle legalen Züge zu nehmen, auf Zeit zu gewinnen oder seine Aufgabe zu erreichen."],
        pt: ["1. Introdução e objetivo","O objetivo é capturar todas as peças adversárias, deixar o adversário sem jogadas legais, vencer pelo tempo ou provocar sua desistência."],
        ru: ["1. Введение и цель игры","Цель — взять все шашки соперника, лишить его допустимых ходов, победить по времени или добиться его сдачи."],
        zh: ["1. 游戏简介与目标","目标是吃掉对手的所有棋子、使对手无合法走法、通过超时获胜或迫使对手认输。"],
        ja: ["1. ゲームの概要と目的","相手の駒をすべて取る、相手の合法手をなくす、時間切れで勝つ、または相手の投了によって勝利することが目的です。"],
        ko: ["1. 게임 소개 및 목표","상대의 말을 모두 잡거나, 상대에게 합법적인 수가 없게 하거나, 시간 초과 또는 상대의 기권으로 승리하는 것이 목표입니다."]},
      {
        ch: 'basics',
        ar: ['2. رقعة 8×8 والمربعات الداكنة والوضعية الابتدائية', 'تُقام المباراة على المربعات الداكنة فقط من رقعة 8×8. يبدأ كل لاعب بـ 12 قطعة موزعة على أول 3 صفوف داكنة، والأبيض يبدأ اللعب أولاً.'],
        en: ['2. 8×8 Board, Dark Squares & Starting Setup', 'Play takes place strictly on the dark squares of an 8×8 board. Each side starts with 12 pieces on the first 3 dark rows, and White moves first.'],
        fr: ['2. Damier 8×8, cases foncées et position initiale', 'Le jeu se joue uniquement sur les cases foncées d’un damier 8×8. Chaque joueur démarre avec 12 pièces sur les 3 premières rangées foncées ; les Blancs jouent en premier.'],
        svg: typeof HT.startingBoard === 'function' ? HT.startingBoard() : ''
      ,
        es: ["2. Tablero 8×8, casillas oscuras y posición inicial","La partida se juega únicamente en las casillas oscuras de un tablero de 8×8. Cada jugador comienza con 12 piezas en las tres primeras filas oscuras y las Blancas mueven primero."],
        de: ["2. 8×8-Brett, dunkle Felder und Ausgangsstellung","Gespielt wird nur auf den dunklen Feldern eines 8×8-Bretts. Beide Seiten beginnen mit 12 Steinen auf den ersten drei dunklen Reihen; Weiß zieht zuerst."],
        pt: ["2. Tabuleiro 8×8, casas escuras e posição inicial","A partida ocorre somente nas casas escuras de um tabuleiro 8×8. Cada lado começa com 12 peças nas três primeiras fileiras escuras, e as Brancas jogam primeiro."],
        ru: ["2. Доска 8×8, тёмные клетки и начальная расстановка","Игра проходит только на тёмных клетках доски 8×8. У каждой стороны по 12 шашек на первых трёх тёмных рядах; первыми ходят белые."],
        zh: ["2. 8×8 棋盘、深色格与初始布局","对局只在 8×8 棋盘的深色格上进行。双方各有 12 枚棋子，摆在最初的三排深色格上，白方先行。"],
        ja: ["2. 8×8盤・暗いマス・初期配置","対局は8×8盤の暗いマスだけを使います。双方は最初の3段の暗いマスに12個ずつ駒を置き、白が先手です。"],
        ko: ["2. 8×8 보드, 어두운 칸 및 초기 배치","8×8 보드의 어두운 칸에서만 경기합니다. 양쪽은 처음 세 줄의 어두운 칸에 말 12개씩 배치하며 백이 먼저 둡니다."]},
      {
        ch: 'basics',
        ar: ['3. حركة الجندي العادي', 'يتحرك الجندي العادي مربعاً واحداً قطرياً إلى الأمام نحو مربع فارغ. لا يتحرك للخلف في النقلات العادية دون أسر.'],
        en: ['3. Man Movement', 'A regular man moves one diagonal square forward into an empty dark square. It cannot move backward on a normal non-capture move.'],
        fr: ['3. Déplacement du pion', 'Un pion avance d’une case en diagonale vers une case foncée libre. Il ne recule jamais lors d’un déplacement simple.'],
        svg: HT.manMove()
      ,
        es: ["3. Movimiento de la ficha normal","Una ficha normal avanza una casilla en diagonal hacia adelante hasta una casilla oscura vacía. No puede retroceder en un movimiento normal sin captura."],
        de: ["3. Zug eines normalen Steins","Ein normaler Stein zieht ein Feld diagonal vorwärts auf ein freies dunkles Feld. Bei einem normalen Zug ohne Schlag darf er nicht rückwärts ziehen."],
        pt: ["3. Movimento da peça comum","Uma peça comum avança uma casa na diagonal para uma casa escura vazia. Em um movimento normal sem captura, ela não pode andar para trás."],
        ru: ["3. Ход простой шашки","Простая шашка перемещается на одну клетку по диагонали вперёд на свободное тёмное поле. При обычном ходе без взятия назад ходить нельзя."],
        zh: ["3. 普通棋子的移动","普通棋子沿对角线向前移动一格，落在空的深色格上。普通移动时不能向后走。"],
        ja: ["3. 通常駒の動き","通常駒は斜め前の空いている暗いマスへ1マス進みます。通常移動では後ろに進めません。"],
        ko: ["3. 일반 말의 이동","일반 말은 대각선 앞으로 한 칸 이동해 비어 있는 어두운 칸에 놓습니다. 일반 이동에서는 뒤로 갈 수 없습니다."]},
      {
        ch: 'captures',
        ar: ['4. الأسر العادي (الأول للأمام فقط)', 'للأسر يقفز الجندي فوق قطعة الخصم المجاورة إلى مربع فارغ خلفها. يجب أن يكون الأسر الأول إلى الأمام فقط؛ بدء الأسر للخلف ممنوع.'],
        en: ['4. Capture (Forward-First for Men)', 'To capture, a man jumps diagonally over an adjacent opponent piece into an empty square behind it. A man’s FIRST capture must also be diagonally forward only — starting backward is forbidden.'],
        fr: ['4. Prise simple (avant en premier pour le pion)', 'Pour capturer, un pion saute par-dessus une pièce adverse adjacente vers une case vide derrière. Sa PREMIÈRE prise doit obligatoirement se faire vers l’avant.'],
        svg: HT.capture()
      ,
        es: ["4. Captura (primero hacia adelante)","Para capturar, una ficha salta en diagonal sobre una pieza rival adyacente y cae en una casilla vacía detrás de ella. La PRIMERA captura de una ficha normal debe ser hacia adelante; no se puede iniciar hacia atrás."],
        de: ["4. Schlagen (bei normalen Steinen zuerst vorwärts)","Zum Schlagen springt ein Stein diagonal über einen benachbarten gegnerischen Stein auf ein freies Feld dahinter. Der ERSTE Schlag eines normalen Steins muss vorwärts erfolgen; rückwärts darf er nicht beginnen."],
        pt: ["4. Captura (primeiro para frente)","Para capturar, a peça salta na diagonal sobre uma peça adversária adjacente e cai em uma casa vazia atrás dela. A PRIMEIRA captura de uma peça comum deve ser para frente; não pode começar para trás."],
        ru: ["4. Взятие (первое — только вперёд)","Для взятия шашка перепрыгивает по диагонали через соседнюю шашку соперника на свободную клетку за ней. ПЕРВОЕ взятие простой шашкой разрешено только вперёд; начинать назад нельзя."],
        zh: ["4. 吃子（普通棋子首次只能向前）","吃子时，棋子沿对角线跳过相邻的对方棋子，落在其后方的空格。普通棋子的第一次吃子必须向前，不能从向后吃子开始。"],
        ja: ["4. 駒を取る（通常駒の初回は前方向のみ）","斜め隣の相手駒を飛び越え、その後ろの空きマスに着地すると取れます。通常駒の最初の取りは必ず前方向で、後ろ向きから始めることはできません。"],
        ko: ["4. 잡기 (일반 말의 첫 잡기는 전진만 가능)","대각선으로 인접한 상대 말을 뛰어넘어 그 뒤의 빈칸에 착지하면 잡습니다. 일반 말의 첫 잡기는 반드시 앞으로 해야 하며 뒤로 시작할 수 없습니다."]},
      {
        ch: 'captures',
        ar: ['5. الأسر الإجباري وعدم وجود قاعدة أطول سلسلة', 'إذا توفرت أي فرصة أسر قانونية وجب تنفيذها ولا يُسمح بنقلة عادية. لا توجد قاعدة تُلزمك باختيار أطول سلسلة أسر؛ يمكنك اختيار أي قطعة وأي مسار أسر قانوني.'],
        en: ['5. Mandatory Capture (No Longest-Capture Rule)', 'Whenever a legal capture is available, you must capture. There is no longest-capture rule — you may choose any piece that has a legal capture sequence.'],
        fr: ['5. Prise obligatoire (pas de prise majoritaire)', 'Lorsqu’une prise légale existe, elle est obligatoire. Il n’y a pas de règle de prise majoritaire  : vous pouvez choisir toute pièce disposant d’une prise légale, sans obligation de choisir la plus longue rafle.'],
        svg: HT.multiCapture()
      ,
        es: ["5. Captura obligatoria (sin regla de captura máxima)","Si existe una captura legal, debes realizarla. No hay una regla que obligue a elegir la secuencia más larga: puedes elegir cualquier pieza que tenga una captura legal."],
        de: ["5. Schlagzwang (keine Pflicht zur längsten Schlagfolge)","Wenn ein legaler Schlag möglich ist, musst du schlagen. Es gibt keine Pflicht, die längste Schlagfolge zu wählen; du darfst jeden Stein mit einer legalen Schlagmöglichkeit auswählen."],
        pt: ["5. Captura obrigatória (sem regra da maior captura)","Se houver uma captura legal, ela deve ser feita. Não é obrigatório escolher a sequência mais longa: você pode escolher qualquer peça que tenha uma captura legal."],
        ru: ["5. Обязательное взятие (без правила максимального взятия)","Если доступно допустимое взятие, его необходимо выполнить. Выбирать самую длинную цепочку не требуется: можно выбрать любую шашку с допустимым взятием."],
        zh: ["5. 强制吃子（没有最长吃子规则）","只要存在合法吃子，就必须吃子。没有必须选择最长吃子路线的规则；可以选择任何能够合法吃子的棋子。"],
        ja: ["5. 強制取り（最多取りの規則なし）","合法な取りがあれば必ず実行します。最も多く取れる手を選ぶ義務はなく、合法な取りができる駒を自由に選べます。"],
        ko: ["5. 강제 잡기 (최대 잡기 규칙 없음)","합법적인 잡기가 가능하면 반드시 잡아야 합니다. 가장 많이 잡는 연속 잡기를 선택할 의무는 없으며, 잡을 수 있는 말 중 하나를 선택하면 됩니다."]},
      {
        ch: 'captures',
        ar: ['6. الأسر المتعدد وتغيير الاتجاه (تجربة تفاعلية)', 'بعد الأسر الأول للأمام، تواصل القطعة نفسها الأسر في أي من الاتجاهات القطرية الأربعة (للأمام أو للخلف) وتغيّر اتجاهها بحرية ما دامت هناك فرصة أسر أخرى. جرّب الخطوات أدناه:'],
        en: ['6. Multi-Capture Chains (Interactive)', 'After the first forward capture, the same piece must continue jumping in any of the 4 diagonal directions (forward or backward, changing direction freely) as long as another legal jump exists. Step through below:'],
        fr: ['6. Rafle et changement de direction (Interactif)', 'Après la première prise vers l’avant, la même pièce poursuit dans les 4 diagonales (avant ou arrière) tant qu’une autre prise légale existe. Testez les étapes ci-dessous :'],
        interactiveChain: true
      ,
        es: ["6. Capturas múltiples y cambio de dirección (interactivo)","Después de la primera captura hacia adelante, la misma pieza debe seguir capturando en cualquiera de las cuatro diagonales, hacia adelante o atrás, y puede cambiar de dirección mientras exista otra captura legal. Prueba los pasos siguientes:"],
        de: ["6. Mehrfachschläge und Richtungswechsel (interaktiv)","Nach dem ersten Schlag vorwärts muss derselbe Stein weiter in einer der vier Diagonalen schlagen, vorwärts oder rückwärts. Er darf die Richtung wechseln, solange ein weiterer legaler Schlag möglich ist. Probiere die Schritte aus:"],
        pt: ["6. Capturas múltiplas e mudança de direção (interativo)","Após a primeira captura para frente, a mesma peça deve continuar capturando em qualquer uma das quatro diagonais, para frente ou para trás, podendo mudar de direção enquanto houver outra captura legal. Experimente as etapas:"],
        ru: ["6. Серия взятий и смена направления (интерактивно)","После первого взятия вперёд та же шашка должна продолжать брать по любой из четырёх диагоналей — вперёд или назад — и может менять направление, пока доступно следующее допустимое взятие. Попробуйте шаги ниже:"],
        zh: ["6. 连续吃子与改变方向（互动演示）","首次向前吃子后，同一棋子必须继续沿四个对角方向之一吃子，可以向前或向后，并可在仍有合法吃子时改变方向。请尝试下面的步骤："],
        ja: ["6. 連続取りと方向転換（操作デモ）","最初に前方向へ取った後、同じ駒は合法な取りが残っている限り、前後を含む4方向の斜めへ連続して取ります。途中で方向を変えることもできます。下の手順を試してください："],
        ko: ["6. 연속 잡기 및 방향 전환 (대화형)","첫 번째 전진 잡기 후 같은 말은 합법적인 잡기가 남아 있는 동안 앞뒤 네 대각선 방향으로 계속 잡아야 하며, 진행 중 방향을 바꿀 수 있습니다. 아래 단계를 확인해 보세요:"]},
      {
        ch: 'captures',
        ar: ['7. منع أسر نفس القطعة مرتين في السلسلة', 'لا يُسمح للقطعة بالقفز فوق نفس قطعة الخصم أكثر من مرة خلال سلسلة أسر واحدة. تُزال القطع المأسورة فوراً، ولا ينتقل الدور والساعة إلا بعد انتهاء السلسلة كاملة.'],
        en: ['7. No Capturing the Same Piece Twice', 'You may never jump over the same opponent piece twice inside a single multi-capture chain. Captured pieces are removed immediately, and the turn/clock switches only when the full chain finishes.'],
        fr: ['7. Interdiction de reprendre la même pièce', 'Une pièce ne peut jamais sauter deux fois par-dessus la même pièce adverse durant une rafle. Les pièces prises sont retirées immédiatement et le tour change à la fin de la chaîne.'],
        svg: typeof HT.noRepeatCapture === 'function' ? HT.noRepeatCapture() : ''
      ,
        es: ["7. No capturar la misma pieza dos veces","No puedes saltar sobre la misma pieza rival más de una vez durante una cadena de capturas. Las piezas capturadas se retiran de inmediato y el turno y el reloj solo cambian cuando termina toda la cadena."],
        de: ["7. Keine Figur zweimal schlagen","Du darfst innerhalb einer Schlagfolge nicht zweimal über denselben gegnerischen Stein springen. Geschlagene Steine werden sofort entfernt; Zug und Uhr wechseln erst, wenn die gesamte Schlagfolge beendet ist."],
        pt: ["7. Não capturar a mesma peça duas vezes","Você não pode saltar sobre a mesma peça adversária mais de uma vez na mesma sequência. As peças capturadas são removidas imediatamente, e a vez e o relógio só mudam quando toda a sequência termina."],
        ru: ["7. Нельзя брать одну и ту же шашку дважды","В одной цепочке взятий нельзя перепрыгивать через одну и ту же шашку соперника более одного раза. Взятые шашки удаляются сразу, а ход и часы переключаются только после завершения всей цепочки."],
        zh: ["7. 不得重复吃同一枚棋子","在同一连续吃子过程中，不能重复跳过同一枚对方棋子。被吃的棋子会立即移除，只有整条连续吃子结束后才换手并切换棋钟。"],
        ja: ["7. 同じ駒を二度取らない","一連の連続取りの中で、同じ相手駒を二度飛び越えて取ることはできません。取られた駒はすぐに取り除かれ、連続取り全体が終わってから手番と時計が切り替わります。"],
        ko: ["7. 같은 말을 두 번 잡지 않기","하나의 연속 잡기에서 같은 상대 말을 두 번 뛰어넘어 잡을 수 없습니다. 잡힌 말은 즉시 제거되며, 전체 연속 잡기가 끝난 뒤에만 차례와 시계가 바뀝니다."]},
      {
        ch: 'kings',
        ar: ['8. الترقية إلى الملك الطائر', 'عندما يصل الجندي إلى آخر صف في جهة الخصم يترقّى فوراً إلى ملك طائر وتنتهي النقلـة فوراً ، حتى لو كانت هناك فرصة أسر إضافية بعد الترقية.'],
        en: ['8. Promotion to Flying King', 'When a man reaches the opponent’s back row, it promotes into a flying king and the turn ends immediately — even if another jump would have been available.'],
        fr: ['8. Promotion en dame volante', 'Lorsqu’un pion atteint la dernière rangée adverse, il devient une dame volante et le tour s’arrête immédiatement même si une autre prise était possible.'],
        svg: HT.promotion()
      ,
        es: ["8. Promoción a dama voladora","Cuando una ficha llega a la última fila del rival, se convierte inmediatamente en dama voladora y el turno termina al instante, aunque hubiera otra captura disponible."],
        de: ["8. Umwandlung zur fliegenden Dame","Erreicht ein Stein die letzte Reihe des Gegners, wird er sofort zur fliegenden Dame und der Zug endet unmittelbar, auch wenn ein weiterer Schlag möglich wäre."],
        pt: ["8. Promoção a dama voadora","Quando uma peça alcança a última fileira do adversário, ela se transforma imediatamente em dama voadora e a vez termina na mesma hora, mesmo que houvesse outra captura possível."],
        ru: ["8. Превращение в летающую дамку","Когда шашка достигает последнего ряда соперника, она сразу становится летающей дамкой, а ход немедленно заканчивается, даже если было возможно ещё одно взятие."],
        zh: ["8. 升变为飞王","普通棋子到达对方底线时会立即升变为飞王，并马上结束本回合，即使当时还存在其他吃子机会。"],
        ja: ["8. フライングキングへの昇格","駒が相手側の最終段に到達すると、すぐにフライングキングへ昇格し、その時点で手番が終了します。追加の取りが可能でも続けません。"],
        ko: ["8. 플라잉 킹으로 승급","말이 상대편 마지막 줄에 도달하면 즉시 플라잉 킹으로 승급하고 차례가 끝납니다. 추가로 잡을 수 있는 말이 있어도 계속하지 않습니다."]},
      {
        ch: 'kings',
        ar: ['9. حركة الملك الطائر والأسر عن بُعد', 'يتحرك الملك الطائر قطرياً لأي عدد من المربعات الفارغة للأمام أو للخلف، كما يأسر عن بُعد في جميع الاتجاهات القطرية الأربعة ويهبط على أي مربع فارغ خلف القطعة المأسورة.'],
        en: ['9. Flying King Movement & Long-Range Capture', 'A flying king glides any number of empty diagonal squares forward or backward, and captures from a distance in all 4 diagonal directions, landing on any empty square behind the captured piece.'],
        fr: ['9. Dame volante : déplacement et prise à distance', 'La dame volante glisse librement sur toute diagonale avant ou arrière et capture à distance dans les 4 directions en s’arrêtant sur n’importe quelle case vide derrière la pièce prise.'],
        svg: HT.flyingCapture()
      ,
        es: ["9. Movimiento de la dama voladora y captura a distancia","La dama voladora se desplaza cualquier número de casillas diagonales vacías hacia adelante o atrás y captura a distancia en las cuatro diagonales. Puede aterrizar en cualquier casilla vacía detrás de la pieza capturada."],
        de: ["9. Zug der fliegenden Dame und Schlagen aus der Distanz","Die fliegende Dame zieht beliebig weit diagonal vorwärts oder rückwärts und schlägt aus der Distanz in allen vier Diagonalen. Sie darf auf jedem freien Feld hinter dem geschlagenen Stein landen."],
        pt: ["9. Movimento da dama voadora e captura à distância","A dama voadora percorre qualquer quantidade de casas diagonais vazias para frente ou para trás e captura à distância nas quatro diagonais. Ela pode parar em qualquer casa vazia atrás da peça capturada."],
        ru: ["9. Ход летающей дамки и взятие на расстоянии","Летающая дамка перемещается на любое число свободных клеток по диагонали вперёд или назад и берёт на расстоянии во всех четырёх диагоналях. После взятия она может остановиться на любой свободной клетке за снятой шашкой."],
        zh: ["9. 飞王移动与远距离吃子","飞王可以沿任意对角线向前或向后移动任意数量的空格，也可以沿四个对角方向远距离吃子，并落在被吃棋子后方的任意空格。"],
        ja: ["9. フライングキングの移動と遠距離取り","フライングキングは前後どの斜め方向にも空きマスを好きな数だけ進めます。4方向すべてで遠距離から取り、取った駒の後ろにある任意の空きマスへ着地できます。"],
        ko: ["9. 플라잉 킹 이동 및 원거리 잡기","플라잉 킹은 앞뒤 대각선 방향으로 빈칸을 원하는 만큼 이동하며 네 대각선 방향 모두에서 원거리 잡기를 할 수 있습니다. 잡은 말 뒤쪽의 빈칸 어디에나 착지할 수 있습니다."]},
      {
        ch: 'kings',
        ar: ['10. حركة الملك الطائر الحرة على القطر', 'تُستخدم سرعة الملك الطائر في الهجوم والسيطرة على الأقطار الرئيسية ومنع خصمك من الوصول إلى صف الترقية.'],
        en: ['10. Diagonal Control with Flying Kings', 'Flying kings control long diagonals across the entire board, defending your back row and cutting off opponent promotions.'],
        fr: ['10. Contrôle des diagonales avec la dame', 'La dame volante contrôle les grandes diagonales pour défendre votre camp et bloquer les promotions adverses.'],
        svg: HT.kingMove()
      ,
        es: ["10. Control de las diagonales con damas voladoras","Las damas voladoras dominan las diagonales largas de todo el tablero, protegen tu última fila y pueden impedir que el rival alcance la fila de promoción."],
        de: ["10. Diagonalen mit fliegenden Damen kontrollieren","Fliegende Damen beherrschen lange Diagonalen über das ganze Brett, schützen die eigene Grundreihe und können gegnerische Umwandlungen verhindern."],
        pt: ["10. Controle das diagonais com damas voadoras","As damas voadoras controlam as diagonais longas do tabuleiro, defendem sua última fileira e podem impedir que o adversário alcance a fileira de promoção."],
        ru: ["10. Контроль диагоналей летающими дамками","Летающие дамки контролируют длинные диагонали всей доски, защищают последний ряд и мешают сопернику добраться до ряда превращения."],
        zh: ["10. 利用飞王控制对角线","飞王可以控制棋盘上的长对角线，保护己方底线，并阻止对手到达升变底线。"],
        ja: ["10. フライングキングで斜めのラインを支配する","フライングキングは盤全体の長い斜めのラインを制圧し、自陣の最終段を守り、相手の昇格を阻止できます。"],
        ko: ["10. 플라잉 킹으로 대각선 통제","플라잉 킹은 보드 전체의 긴 대각선을 장악하고 자기 진영의 마지막 줄을 지키며 상대의 승급을 막을 수 있습니다."]},
      {
        ch: 'kings',
        ar: ['11. شروط الفوز والتعادل', ''],
        en: ['11. Winning & Draw Conditions', ''],
        fr: ['11. Conditions de victoire et de nulle', ''],
        bullets: {
          ar: [
            'الفوز: أسر جميع قطع الخصم، أو عدم وجود نقلة قانونية له، أو نفاد وقته، أو استسلامه، أو عدم عودته بعد انقطاع الاتصال.',
            'التعادل: تكرار نفس الوضعية والدور ثلاث مرات، أو مرور 80 نصف نقلة دون أسر أو تحريك جندي خلال 80 نصف نقلة.'
          ],
          en: [
            'Win: Capture all opponent pieces, leave them with no legal moves, win on time, opponent resignation, or disconnect forfeit.',
            'Draw: Same position and turn repeated three times (threefold repetition), or 80 half-moves without a capture or man move.'
          ],
          fr: [
            'Victoire : capturer toutes les pièces adverses, bloquer tout coup légal, victoire au temps, abandon ou déconnexion.',
            'Nulle : triple répétition de la même position et du même trait, ou 80 demi-coups sans prise ni déplacement d’un pion pendant 80 demi-coups.'
          ]
        ,
          es: ["Victoria: capturar todas las piezas rivales, dejar al rival sin movimientos legales, ganar por tiempo, por abandono o por desconexión.","Tablas: repetir tres veces la misma posición y el mismo turno, o completar 80 medios movimientos sin captura ni movimiento de una ficha normal."],
          de: ["Sieg: alle gegnerischen Steine schlagen, dem Gegner alle legalen Züge nehmen, auf Zeit gewinnen oder durch Aufgabe bzw. Verbindungsabbruch gewinnen.","Remis: dieselbe Stellung mit demselben Zugrecht dreimal wiederholen oder 80 Halbzüge ohne Schlag und ohne Zug eines normalen Steins."],
          pt: ["Vitória: capturar todas as peças adversárias, deixar o adversário sem jogadas legais, vencer pelo tempo, por desistência ou por desconexão.","Empate: repetir três vezes a mesma posição e o mesmo lado a jogar, ou completar 80 meios-lances sem captura nem movimento de peça comum."],
          ru: ["Победа: взять все шашки соперника, лишить его допустимых ходов, победить по времени, сдаче или отключению соперника.","Ничья: трижды повторить одну и ту же позицию и очередь хода либо выполнить 80 полуходов без взятия и хода простой шашкой."],
          zh: ["获胜：吃掉对手所有棋子、使对手无合法走法、因对手超时、认输或断线而获胜。","和棋：相同局面和行棋方重复三次，或连续完成 80 个半回合且没有吃子或普通棋子移动。"],
          ja: ["勝利：相手の駒をすべて取る、相手の合法手をなくす、時間切れ・投了・接続切断によって勝つ。","引き分け：同じ局面と手番が3回繰り返されるか、駒取りも通常駒の移動もないまま80半手が経過する。"],
          ko: ["승리: 상대의 말을 모두 잡거나, 상대에게 합법적인 수가 없게 하거나, 시간 초과·기권·연결 끊김으로 승리합니다.","무승부: 같은 국면과 차례가 세 번 반복되거나, 잡기와 일반 말 이동 없이 80개의 반수가 진행되면 무승부입니다."]}
      ,
        es: ["11. Condiciones de victoria y tablas",""],
        de: ["11. Sieg- und Remisbedingungen",""],
        pt: ["11. Condições de vitória e empate",""],
        ru: ["11. Условия победы и ничьей",""],
        zh: ["11. 获胜与和棋条件",""],
        ja: ["11. 勝利と引き分けの条件",""],
        ko: ["11. 승리 및 무승부 조건",""]},
      {
        ch: 'kings',
        ar: ['12. الساعات وانتهاء الوقت', 'لكل لاعب ساعة مستقلة تتوقف عند انتهاء دوره (وبعد انتهاء سلسلة الأسر المتعدد كاملة). إذا وصل وقت لاعب إلى الصفر يخسر المباراة بالوقت.'],
        en: ['12. Clocks & Timeout', 'Each player has an independent match clock that switches only after a full move or multi-capture chain finishes. Running out of time loses the game immediately.'],
        fr: ['12. Pendules et dépassement de temps', 'Chaque joueur dispose d’une pendule indépendante qui bascule uniquement à la fin du coup ou de la rafle complète. Le joueur à 0 perd au temps.']
      ,
        es: ["12. Relojes y tiempo agotado","Cada jugador tiene su propio reloj, que solo cambia al terminar un movimiento completo o una cadena de capturas. Si el tiempo llega a cero, ese jugador pierde inmediatamente."],
        de: ["12. Uhren und Zeitüberschreitung","Jeder Spieler hat eine eigene Uhr. Sie wechselt erst nach einem vollständigen Zug oder einer ganzen Schlagfolge. Erreicht die Zeit null, verliert dieser Spieler sofort."],
        pt: ["12. Relógios e fim do tempo","Cada jogador tem seu próprio relógio, que só muda ao terminar um lance completo ou uma sequência de capturas. Quando o tempo chega a zero, esse jogador perde imediatamente."],
        ru: ["12. Часы и окончание времени","У каждого игрока свои часы; они переключаются только после полного хода или завершения всей цепочки взятий. Когда время заканчивается, игрок немедленно проигрывает."],
        zh: ["12. 棋钟与超时","每位玩家都有独立的棋钟，只有在完整一步或连续吃子结束后才会切换。时间归零的玩家立即判负。"],
        ja: ["12. 対局時計と時間切れ","各プレイヤーには個別の時計があり、通常の一手または連続取り全体が終わった時点で切り替わります。時間がゼロになると、そのプレイヤーの負けです。"],
        ko: ["12. 경기 시계와 시간 초과","각 플레이어에게 별도의 시계가 있으며 한 수 또는 연속 잡기 전체가 끝난 뒤에만 전환됩니다. 시간이 0이 되면 해당 플레이어가 즉시 패배합니다。"]}
    ];

    box.replaceChildren();

    const extraHow = window.CheckersLocales && window.CheckersLocales.HOWTO && window.CheckersLocales.HOWTO[L];
    const introDiv = document.createElement('div');
    introDiv.className = 'ht-intro';
    introDiv.textContent = (extraHow && extraHow.intro) || intro[L] || intro.en;
    box.appendChild(introDiv);

    // Chapter filter strip
    const chBar = document.createElement('div');
    chBar.className = 'ht-chapters';
    chBar.id = 'htChapters';
    chapters.forEach(ch => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ht-ch-btn' + (htActiveChapter === ch.id ? ' active' : '');
      btn.textContent = ch.label;
      btn.onclick = () => {
        htActiveChapter = ch.id;
        box.dataset.chapter = '';
        renderHowTo();
      };
      chBar.appendChild(btn);
    });
    box.appendChild(chBar);

    const visibleCards = htActiveChapter === 'all' ? cards : cards.filter(c => c.ch === htActiveChapter);
    visibleCards.forEach((c) => {
      const card = document.createElement('div');
      card.className = 'ht-card';
      const data = c[L] || c.en;
      const h = document.createElement('h4');
      h.textContent = data[0];
      card.appendChild(h);
      if (data[1]) {
        const p = document.createElement('p');
        p.textContent = data[1];
        card.appendChild(p);
      }
      if (c.bullets) {
        const ul = document.createElement('ul');
        ul.className = 'ht-bullets';
        const bList = c.bullets[L] || c.bullets.en;
        bList.forEach(txt => {
          const li = document.createElement('li');
          li.textContent = txt;
          ul.appendChild(li);
        });
        card.appendChild(ul);
      }
      if (c.interactiveChain && typeof HT.chainStep === 'function') {
        const wrap = document.createElement('div');
        wrap.className = 'ht-diag';
        const svgSlot = document.createElement('div');
        svgSlot.innerHTML = HT.chainStep(htChainDemoStep);
        const cap = document.createElement('div');
        cap.className = 'ht-step-caption';
        const caps = stepCaptions[L] || stepCaptions.en;
        cap.textContent = caps[htChainDemoStep] || caps[0];
        const bar = document.createElement('div');
        bar.className = 'ht-step-bar';
        [
          { step: 0, label: t('htStep0') || 'Start' },
          { step: 1, label: t('htStep1') || '1. Forward' },
          { step: 2, label: t('htStep2') || '2. Backward' }
        ].forEach(opt => {
          const sb = document.createElement('button');
          sb.type = 'button';
          sb.className = 'mini-btn' + (htChainDemoStep === opt.step ? ' pri' : '');
          sb.textContent = opt.label;
          sb.onclick = () => {
            htChainDemoStep = opt.step;
            svgSlot.innerHTML = HT.chainStep(htChainDemoStep);
            cap.textContent = caps[htChainDemoStep] || caps[0];
            Array.from(bar.children).forEach((el, i) => {
              el.classList.toggle('pri', i === htChainDemoStep);
            });
          };
          bar.appendChild(sb);
        });
        wrap.append(svgSlot, cap, bar);
        card.appendChild(wrap);
      } else if (c.svg) {
        const d = document.createElement('div');
        d.className = 'ht-diag';
        d.innerHTML = c.svg; // Static trusted SVG from CheckersHowToSVG
        card.appendChild(d);
      }
      if (c.ratings) {
        const list = document.createElement('div');
        list.className = 'ht-rating-list';
        const descs = t('rDescs') || {};
        A.RATING_ORDER.forEach(k => {
          const row = document.createElement('div');
          row.className = 'ht-rrow';
          const dot = makeRatingCircle(k, 'lg');
          const tx = document.createElement('div');
          tx.className = 'ht-rtext';
          const nm = document.createElement('strong');
          nm.textContent = t('rNames')[k];
          const ds = document.createElement('span');
          ds.textContent = descs[k] || '';
          tx.append(nm, ds);
          row.append(dot, tx);
          list.appendChild(row);
        });
        card.appendChild(list);
      }
      box.appendChild(card);
    });
  }

  function renderAbout() {
    const box = $('aboutText');
    if (box && box.dataset.lang === prefs.lang && box.children.length > 0) return;
    if (box) box.dataset.lang = prefs.lang;
    box.replaceChildren();

    const hero = document.createElement('div');
    hero.className = 'about-hero-card';
    const logo = document.createElement('img');
    logo.className = 'm-logo';
    logo.src = 'logo.png';
    logo.alt = 'Checkers Royale';
    logo.style.width = '92px';
    const title = document.createElement('h3');
    title.className = 'about-title';
    title.textContent = 'Checkers Royale';
    const ver = document.createElement('span');
    ver.className = 'about-ver-pill';
    ver.textContent = `${t('versionLabel')} ${APP_VERSION}`;
    const lead = document.createElement('p');
    lead.className = 'about-lead';
    lead.textContent = t('aboutDesc');
    hero.append(logo, title, ver, lead);

    const featCard = document.createElement('div');
    featCard.className = 'about-card';
    const fh = document.createElement('h4');
    fh.textContent = t('aboutFeaturesTitle');
    const ul = document.createElement('ul');
    ul.className = 'about-feat-list';
    const feats = t('aboutFeatures');
    (Array.isArray(feats) ? feats.filter((_, index) => index !== 3) : []).forEach(txt => {
      const li = document.createElement('li');
      li.textContent = txt;
      ul.appendChild(li);
    });
    featCard.append(fh, ul);

    const infoCard = document.createElement('div');
    infoCard.className = 'about-card';
    const ih = document.createElement('h4');
    ih.textContent = t('aboutInfoTitle');
    [[t('versionLabel'), APP_VERSION]].forEach(([k, v]) => {
      const row = document.createElement('div');
      row.className = 'about-meta-row';
      const s = document.createElement('span');
      s.textContent = k;
      const st = document.createElement('strong');
      st.textContent = v;
      row.append(s, st);
      infoCard.appendChild(row);
    });
    const copy = document.createElement('div');
    copy.className = 'm-sub';
    copy.style.textAlign = 'center';
    copy.style.marginTop = '4px';
    copy.textContent = t('copyrightLabel');
    infoCard.prepend(ih);
    infoCard.appendChild(copy);

    const creatorCard = document.createElement('div');
    creatorCard.className = 'about-card about-creator-card';
    const ch = document.createElement('h4');
    ch.textContent = t('creatorLabel');
    const cRow = document.createElement('div');
    cRow.className = 'about-creator-row';
    const cMeta = document.createElement('div');
    cMeta.className = 'about-creator-meta';
    const cName = document.createElement('strong');
    cName.textContent = 'omari2022rna';
    const cRole = document.createElement('span');
    cRole.textContent = t('creatorRole');
    cMeta.append(cName, cRole);
    cRow.appendChild(cMeta);
    creatorCard.append(ch, cRow);

    box.append(hero, featCard, creatorCard, infoCard);
  }

  // ---------- Dedicated Account, Profile & Friends Screen ----------
  function paintAccountScreen() {
    $('authScreenHeading').textContent = t('accountScreenTitle');
    $('recoveryShowCard').style.display = pendingRecovery ? 'flex' : 'none';
    if (pendingRecovery) {
      $('accountSummaryCard').style.display = 'none';
      $('authLoggedOut').style.display = 'none';
      $('friendsSectionCard').style.display = 'none';
      $('accountHistoryCard').style.display = 'none';
      return;
    }

    const hasUser = !!currentUser;
    const isGuest = !!(currentUser && currentUser.isGuest);
    const showAuthForm = !hasUser || !!accountForceForm;

    $('accountSummaryCard').style.display = hasUser ? 'flex' : 'none';
    $('authLoggedOut').style.display = showAuthForm ? 'flex' : 'none';
    $('friendsSectionCard').style.display = hasUser ? 'flex' : 'none';
    $('accountHistoryCard').style.display = (hasUser && !isGuest) ? 'flex' : 'none';
    // Center account screen when showing only the sparse login/register/recover form
    const accScroll = $('accountScroll');
    if (accScroll) accScroll.classList.toggle('center-content', !hasUser && showAuthForm);

    if (showAuthForm) showAuthMode(accountForceForm || 'login');

    if (hasUser) {
      const dn = displayNameFor(currentUser);
      setFlagImg($('profFlag'), isGuest ? null : currentUser.country);
      $('profName').textContent = dn;
      const ph = handleText(currentUser.username, isGuest);
      $('profHandle').textContent = ph;
      $('profHandle').hidden = !ph;
      const av = $('profAvatar');
      av.textContent = (dn || '?').slice(0, 1).toUpperCase();
      av.className = 'profile-avatar' + (isGuest ? ' guest' : '');
      $('profStatusLine').textContent = isGuest
        ? t('statusGuest')
        : `${t('statusRegistered')} · ${t('eloLbl')} ${currentUser.elo}${currentUser.rank ? ` · #${currentUser.rank}` : ''}`;

      const stats = $('profStats');
      stats.replaceChildren();
      stats.style.display = isGuest ? 'none' : 'grid';
      if (!isGuest) {
        [[t('statsW'), currentUser.wins], [t('statsL'), currentUser.losses], [t('statsD'), currentUser.draws]].forEach(([lbl, val]) => {
          const d = document.createElement('div');
          d.className = 'stat-tile';
          const s = document.createElement('strong');
          s.textContent = val;
          const sp = document.createElement('span');
          sp.textContent = lbl;
          d.append(s, sp);
          stats.appendChild(d);
        });
      }
      $('guestUpgradeRow').style.display = isGuest ? 'flex' : 'none';
      $('regAccountActions').style.display = isGuest ? 'none' : 'flex';
    }

    if (hasUser && !isGuest) {
      $('friendsGuestNote').style.display = 'none';
      $('friendsControls').style.display = 'flex';
      $('btnOpenAddFriend').style.display = '';
      loadFriends();
      loadMyHistory();
    } else {
      $('friendsGuestNote').style.display = '';
      $('friendsControls').style.display = 'none';
      $('btnOpenAddFriend').style.display = 'none';
    }
    paintAccountMgmt();
  }

  async function refreshMe() {
    try {
      const data = await api('/api/auth/me');
      currentUser = data.user;
      paintAccountFab();
      if (currentUser && !currentUser.isGuest && currentUser.needsPlacement) {
        showScreen('s-placement');
      } else if (currentUser && !currentUser.isGuest && !normalizeCountryCode(currentUser.country)) {
        countryPickerMode = 'onboarding';
        showScreen('s-country');
      } else {
        if (currentScreenId() === 's-account') paintAccountScreen();
        if (currentScreenId() === 's-privacy') loadPrivacyScreen();
        if (currentScreenId() === 's-ranked') updateRankedScreenUI();
        if (currentScreenId() === 's-play-friends') loadPlayFriendsScreen();
      }
      connectWS();
      return true;
    } catch (e) {
      // Clear saved session ONLY on explicit 401 unauthorized; preserve on offline/network errors
      if (e && e.status === 401) {
        saveSecureToken(null);
        currentUser = null;
        paintAccountFab();
      }
      return false;
    }
  }

  async function loadMyHistory() {
    const seq = ++historyLoadSeq;
    const list = $('profHistory');
    if (!currentUser || currentUser.isGuest) {
      list.replaceChildren();
      return;
    }
    try {
      const data = await api('/api/history');
      if (seq !== historyLoadSeq) return;
      list.replaceChildren();
      if (!data.matches.length) {
        const empty = document.createElement('div');
        empty.className = 'm-sub';
        empty.textContent = t('noMatchesYet');
        list.appendChild(empty);
        return;
      }
      renderMatchRows(list, data.matches);
    } catch (_e) {}
  }

  // ---------- One-Time Experience Placement Screen (NO ELO numbers shown!) ----------
  function renderPlacementScreen() {
    const list = $('placementList');
    if (!list) return;
    list.replaceChildren();
    $('placementErr').textContent = '';
    const opts = t('expOptions') || [];
    opts.forEach(opt => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'exp-card' + (selectedPlacement === opt.key ? ' selected' : '');
      btn.setAttribute('role', 'radio');
      btn.setAttribute('aria-checked', selectedPlacement === opt.key ? 'true' : 'false');
      const ttl = document.createElement('span');
      ttl.className = 'exp-card-title';
      ttl.textContent = opt.title;
      const dsc = document.createElement('span');
      dsc.className = 'exp-card-desc';
      dsc.textContent = opt.desc;
      btn.append(ttl, dsc);
      btn.onclick = () => {
        selectedPlacement = opt.key;
        list.querySelectorAll('.exp-card').forEach(c => {
          const on = c === btn;
          c.classList.toggle('selected', on);
          c.setAttribute('aria-checked', on ? 'true' : 'false');
        });
        $('btnConfirmPlacement').disabled = false;
      };
      list.appendChild(btn);
    });
    $('btnConfirmPlacement').disabled = !selectedPlacement;
  }

  function makeFriendAvatar(username, isOnline) {
    const av = document.createElement('div');
    av.className = 'friend-av' + (isOnline ? ' is-online' : '');
    av.textContent = (username || '?').slice(0, 1).toUpperCase();
    const dot = document.createElement('span');
    dot.className = 'av-dot';
    av.appendChild(dot);
    return av;
  }

  function scheduleInviteExpiryRefresh(outgoingInvites) {
    clearTimeout(inviteExpireTimer);
    if (!Array.isArray(outgoingInvites) || !outgoingInvites.length) return;
    const soonest = Math.min(...outgoingInvites.map(i => i.expires_at || (Date.now() + 60_000)));
    const waitMs = Math.max(500, Math.min(125_000, soonest - Date.now() + 250));
    inviteExpireTimer = setTimeout(() => {
      if (currentScreenId() === 's-play-friends') loadPlayFriendsScreen();
    }, waitMs);
  }

  // Helper to deduplicate user/invite arrays by stable numeric ID
  function dedupeById(arr) {
    if (!Array.isArray(arr)) return [];
    const seen = new Set();
    const out = [];
    for (const item of arr) {
      if (!item || item.id == null) continue;
      const key = String(item.id);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(item);
    }
    return out;
  }

  // ---------- Standalone Play with Friends Screen ----------
  async function loadPlayFriendsScreen() {
    const seq = ++playFriendsLoadSeq;
    const list = $('pfFriendsList');
    const invCard = $('pfInvitesCard');
    const invList = $('pfIncomingInvites');
    const emptyBox = $('pfEmptyBox');
    const guestBox = $('pfGuestBox');
    const scroll = $('pfScroll');

    if (!currentUser || currentUser.isGuest) {
      list.replaceChildren();
      invList.replaceChildren();
      invCard.hidden = true;
      emptyBox.hidden = true;
      guestBox.hidden = false;
      if (scroll) scroll.classList.add('center-content');
      return;
    }

    try {
      const fr = await api('/api/friends');
      // Ignore stale overlapping responses so rows are never rendered twice
      if (seq !== playFriendsLoadSeq) return;

      list.replaceChildren();
      invList.replaceChildren();
      invCard.hidden = true;
      emptyBox.hidden = true;
      guestBox.hidden = true;
      if (scroll) scroll.classList.remove('center-content');

      const outgoingInvites = dedupeById(fr.outgoingInvites);
      const incomingInvites = dedupeById(fr.incomingInvites);
      const friends = dedupeById(fr.friends);

      pendingOutgoingInviteByFriend = new Map();
      outgoingInvites.forEach(inv => {
        pendingOutgoingInviteByFriend.set(inv.to_id, inv);
      });
      scheduleInviteExpiryRefresh(outgoingInvites);

      if (incomingInvites.length) {
        invCard.hidden = false;
        incomingInvites.forEach(inv => {
          const invDn = inv.from_display_name || inv.from_username;
          const row = document.createElement('div');
          row.className = 'friend-row';
          const meta = document.createElement('div');
          meta.className = 'friend-meta';
          const sm = document.createElement('div'); sm.className = 'sm';
          const colLbl = (t('colorPrefs') && t('colorPrefs')[inv.color_pref]) || inv.color_pref;
          sm.textContent = `${inv.time_minutes} ${t('min')} · ${colLbl}`;
          meta.append(makeIdStack(invDn, inv.from_username, { displayClass: 'id-display nm', country: inv.from_country }), sm);
          const acts = document.createElement('div'); acts.className = 'friend-actions';
          const acc = document.createElement('button'); acc.className = 'mini-btn pri'; acc.textContent = t('accept');
          const dec = document.createElement('button'); dec.className = 'mini-btn'; dec.textContent = t('reject');
          acc.onclick = async () => {
            acc.disabled = true; dec.disabled = true;
            try {
              const r = await api('/api/invites/respond', { method: 'POST', body: { inviteId: inv.id, accept: true } });
              if (r && r.match) syncOnlineMatch(r.match);
              else { acc.disabled = false; dec.disabled = false; loadPlayFriendsScreen(); }
            } catch (e) { acc.disabled = false; dec.disabled = false; toast(e.message); loadPlayFriendsScreen(); }
          };
          dec.onclick = async () => {
            acc.disabled = true; dec.disabled = true;
            try {
              await api('/api/invites/respond', { method: 'POST', body: { inviteId: inv.id, accept: false } });
              loadPlayFriendsScreen();
            } catch (e) { acc.disabled = false; dec.disabled = false; toast(e.message); }
          };
          acts.append(acc, dec);
          row.append(makeFriendAvatar(invDn, true), meta, acts);
          invList.appendChild(row);
        });
      }

      if (!friends.length) {
        emptyBox.hidden = false;
        if (!incomingInvites.length) {
          if (scroll) scroll.classList.add('center-content');
        }
        return;
      }

      friends.forEach(u => {
        const uDn = displayNameFor(u);
        const row = document.createElement('div');
        row.className = 'friend-row clickable';
        row.dataset.userId = String(u.id);
        row.setAttribute('role', 'button');
        row.tabIndex = 0;
        row.onclick = () => { if (u.username) openPlayerProfileModal(u.username); };
        row.onkeydown = (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            if (u.username) openPlayerProfileModal(u.username);
          }
        };
        const meta = document.createElement('div'); meta.className = 'friend-meta';
        const sm = document.createElement('div'); sm.className = 'sm' + (u.online ? ' online-txt' : '');
        sm.textContent = u.online ? t('online') : t('offline');
        meta.append(makeIdStack(uDn, u.username, { isGuest: u.isGuest, displayClass: 'id-display nm', country: u.country }), sm);

        const acts = document.createElement('div'); acts.className = 'friend-actions';
        const pendingInv = pendingOutgoingInviteByFriend.get(u.id);
        const invBtn = document.createElement('button');
        invBtn.type = 'button';
        if (pendingInv) {
          invBtn.className = 'mini-btn';
          invBtn.textContent = t('invitePending');
          invBtn.disabled = true;
        } else if (u.online) {
          invBtn.className = 'mini-btn pri';
          invBtn.textContent = t('invite');
          invBtn.onclick = async (ev) => {
            ev.stopPropagation();
            invBtn.disabled = true;
            try {
              const mins = chosenMinutes() || 10;
              const r = await api('/api/invites/send', {
                method: 'POST',
                body: { friendId: u.id, timeMinutes: mins, colorPref: prefs.color || 'random' }
              });
              pendingOutgoingInviteByFriend.set(u.id, { id: r.inviteId, to_id: u.id, expires_at: r.expiresAt });
              invBtn.className = 'mini-btn';
              invBtn.textContent = t('invitePending');
              invBtn.disabled = true;
              toast(t('inviteSentMsg'));
              scheduleInviteExpiryRefresh(Array.from(pendingOutgoingInviteByFriend.values()));
            } catch (e) {
              invBtn.disabled = !u.online;
              toast(e.message);
              loadPlayFriendsScreen();
            }
          };
        } else {
          invBtn.className = 'mini-btn';
          invBtn.textContent = t('invite');
          invBtn.disabled = true;
        }
        acts.appendChild(invBtn);
        row.append(makeFriendAvatar(uDn, u.online), meta, acts);
        list.appendChild(row);
      });
    } catch (e) {
      if (seq === playFriendsLoadSeq) toast(e.message);
    }
  }

  // ---------- Account -> Friends (Current Accepted Friends + Requests ONLY — zero search/suggestions!) ----------
  async function loadFriends() {
    const seq = ++friendsLoadSeq;
    const fList = $('friendsList');
    const rList = $('friendReqList');
    const iList = $('invitesList');

    if (!currentUser || currentUser.isGuest) {
      fList.replaceChildren();
      rList.replaceChildren();
      iList.replaceChildren();
      $('friendReqSubBox').style.display = 'none';
      $('invitesSubBox').style.display = 'none';
      return;
    }

    try {
      const fr = await api('/api/friends');
      // Ignore stale overlapping responses (e.g. WS friends:updated racing with HTTP respond)
      if (seq !== friendsLoadSeq) return;

      // Clear DOM containers immediately BEFORE rendering the fresh authoritative snapshot
      fList.replaceChildren();
      rList.replaceChildren();
      iList.replaceChildren();
      $('friendReqSubBox').style.display = 'none';
      $('invitesSubBox').style.display = 'none';

      const incomingInv = dedupeById(fr.incomingInvites);
      const incoming = dedupeById(fr.incoming);
      const friends = dedupeById(fr.friends);

      if (incomingInv.length) {
        $('invitesSubBox').style.display = 'flex';
        incomingInv.forEach(inv => {
          const invDn = inv.from_display_name || inv.from_username;
          const row = document.createElement('div');
          row.className = 'friend-row';
          const meta = document.createElement('div'); meta.className = 'friend-meta';
          const sm = document.createElement('div'); sm.className = 'sm';
          const colLbl = (t('colorPrefs') && t('colorPrefs')[inv.color_pref]) || inv.color_pref;
          sm.textContent = `${inv.time_minutes} ${t('min')} · ${colLbl}`;
          meta.append(makeIdStack(invDn, inv.from_username, { displayClass: 'id-display nm', country: inv.from_country }), sm);
          const acts = document.createElement('div'); acts.className = 'friend-actions';
          const acc = document.createElement('button'); acc.className = 'mini-btn pri'; acc.textContent = t('accept');
          const dec = document.createElement('button'); dec.className = 'mini-btn'; dec.textContent = t('reject');
          acc.onclick = async () => {
            acc.disabled = true; dec.disabled = true;
            try {
              const r = await api('/api/invites/respond', { method: 'POST', body: { inviteId: inv.id, accept: true } });
              if (r && r.match) syncOnlineMatch(r.match);
              else { acc.disabled = false; dec.disabled = false; loadFriends(); }
            } catch (e) { acc.disabled = false; dec.disabled = false; toast(e.message); }
          };
          dec.onclick = async () => {
            acc.disabled = true; dec.disabled = true;
            try {
              await api('/api/invites/respond', { method: 'POST', body: { inviteId: inv.id, accept: false } });
              loadFriends();
            } catch (e) { acc.disabled = false; dec.disabled = false; toast(e.message); }
          };
          acts.append(acc, dec);
          row.append(makeFriendAvatar(invDn, true), meta, acts);
          iList.appendChild(row);
        });
      }

      if (incoming.length) {
        $('friendReqSubBox').style.display = 'flex';
        incoming.forEach(u => {
          const uDn = displayNameFor(u);
          const row = document.createElement('div');
          row.className = 'friend-row';
          row.dataset.requestUserId = String(u.id);
          const meta = document.createElement('div'); meta.className = 'friend-meta';
          meta.append(makeIdStack(uDn, u.username, { displayClass: 'id-display nm', country: u.country }));
          const acts = document.createElement('div'); acts.className = 'friend-actions';
          const acc = document.createElement('button'); acc.className = 'mini-btn pri'; acc.textContent = t('accept');
          const dec = document.createElement('button'); dec.className = 'mini-btn'; dec.textContent = t('reject');
          acc.onclick = async () => {
            acc.disabled = true; dec.disabled = true;
            try {
              await api('/api/friends/respond', { method: 'POST', body: { fromUserId: u.id, accept: true } });
              await loadFriends();
            } catch (e) {
              acc.disabled = false; dec.disabled = false;
              toast(e.message);
            }
          };
          dec.onclick = async () => {
            acc.disabled = true; dec.disabled = true;
            try {
              await api('/api/friends/respond', { method: 'POST', body: { fromUserId: u.id, accept: false } });
              await loadFriends();
            } catch (e) {
              acc.disabled = false; dec.disabled = false;
              toast(e.message);
            }
          };
          acts.append(acc, dec);
          row.append(makeFriendAvatar(uDn, false), meta, acts);
          rList.appendChild(row);
        });
      }

      if (!friends.length) {
        const empty = document.createElement('div');
        empty.className = 'empty-box';
        const txt = document.createElement('div');
        txt.textContent = t('noFriendsYet');
        empty.append(txt);
        fList.appendChild(empty);
      } else {
        friends.forEach(u => {
          const uDn = displayNameFor(u);
          const row = document.createElement('div');
          row.className = 'friend-row clickable';
          row.dataset.userId = String(u.id);
          row.setAttribute('role', 'button');
          row.tabIndex = 0;
          row.onclick = () => { if (u.username) openPlayerProfileModal(u.username); };
          row.onkeydown = (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              if (u.username) openPlayerProfileModal(u.username);
            }
          };
          const meta = document.createElement('div'); meta.className = 'friend-meta';
          const sm = document.createElement('div'); sm.className = 'sm' + (u.online ? ' online-txt' : '');
          sm.textContent = u.online ? t('online') : t('offline');
          meta.append(makeIdStack(uDn, u.username, { isGuest: u.isGuest, displayClass: 'id-display nm', country: u.country }), sm);
          const acts = document.createElement('div'); acts.className = 'friend-actions';
          const rm = document.createElement('button'); rm.className = 'mini-btn'; rm.textContent = t('remove');
          rm.onclick = async (ev) => {
            ev.stopPropagation();
            rm.disabled = true;
            try {
              await api('/api/friends/remove', { method: 'POST', body: { friendId: u.id } });
              await loadFriends();
            } catch (e) { rm.disabled = false; toast(e.message); }
          };
          acts.appendChild(rm);
          row.append(makeFriendAvatar(uDn, u.online), meta, acts);
          fList.appendChild(row);
        });
      }
    } catch (e) {
      if (seq === friendsLoadSeq) toast(e.message);
    }
  }

  // ---------- Standalone Add Friends Screen (Search + Completely Collapsible People You May Know) ----------
  function paintAddFriendsScreen() {
    const inp = $('friendSearchInput');
    if (lastFriendSearchQuery && !inp.value) inp.value = lastFriendSearchQuery;
    $('btnClearFriendSearch').classList.toggle('show', inp.value.length > 0);
    if (inp.value.trim().length >= 2) runFriendSearch(true);
    else $('friendSearchResults').replaceChildren();
    loadSuggestions();
  }

  async function loadSuggestions() {
    const sec = $('pymkSection');
    if (!sec) return;
    // Strict zero-footprint reset first
    sec.replaceChildren();
    sec.hidden = true;

    if (!currentUser || currentUser.isGuest) return;
    try {
      const data = await api('/api/friends/suggestions');
      const items = Array.isArray(data.suggestions) ? data.suggestions : [];
      if (!items.length) {
        sec.replaceChildren();
        sec.hidden = true;
        return;
      }

      const heading = document.createElement('h3');
      heading.className = 'section-title';
      heading.textContent = t('pymkTitle');
      const list = document.createElement('div');
      list.className = 'list';

      items.forEach(u => {
        const uDn = displayNameFor(u);
        const row = document.createElement('div');
        row.className = 'friend-row';
        const meta = document.createElement('div');
        meta.className = 'friend-meta';
        const sm = document.createElement('div'); sm.className = 'sm';
        sm.textContent = t('suggestedThrough', { name: u.mutualFriendName || '' });
        meta.append(makeIdStack(uDn, u.username, { displayClass: 'id-display nm', country: u.country }), sm);

        const acts = document.createElement('div'); acts.className = 'friend-actions';
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'mini-btn pri';
        btn.textContent = t('sendFriendReq');
        btn.onclick = async () => {
          btn.disabled = true;
          try {
            const res = await api('/api/friends/request', { method: 'POST', body: { username: u.username } });
            if (res.status === 'accepted') {
              toast(t('mutualFriendToast'));
            } else {
              btn.textContent = t('reqSent');
              btn.className = 'mini-btn';
              toast(t('reqSentToast'));
            }
            loadSuggestions();
            if ($('friendSearchInput').value.trim().replace(/^@+/, '').length >= 2) runFriendSearch(true);
          } catch (e) {
            btn.disabled = false;
            toast(e.message);
          }
        };
        acts.appendChild(btn);
        row.append(makeFriendAvatar(uDn, u.online), meta, acts);
        list.appendChild(row);
      });

      sec.append(heading, list);
      sec.hidden = false;
    } catch (_e) {
      sec.replaceChildren();
      sec.hidden = true;
    }
  }

  async function runFriendSearch(silent = false) {
    const inp = $('friendSearchInput');
    const q = inp.value.trim();
    lastFriendSearchQuery = q;
    $('btnClearFriendSearch').classList.toggle('show', inp.value.length > 0);
    const resBox = $('friendSearchResults');
    const mySeq = ++friendSearchSeq;
    if (!currentUser || currentUser.isGuest) {
      if (!silent) toast(t('needAccountFriends'));
      return;
    }
    const cleanQ = q.replace(/^@+/, '');
    if (cleanQ.length < 2) {
      resBox.replaceChildren();
      return;
    }
    try {
      const data = await api(`/api/friends/search?q=${encodeURIComponent(q)}`);
      if (mySeq !== friendSearchSeq) return; // Discard stale response!
      resBox.replaceChildren();
      if (!data.users.length) {
        const em = document.createElement('div');
        em.className = 'm-sub search-empty';
        em.textContent = t('noSearchResults');
        resBox.appendChild(em);
        return;
      }
      data.users.forEach(u => {
        const uDn = displayNameFor(u);
        const row = document.createElement('div');
        row.className = 'friend-row clickable';
        row.setAttribute('role', 'button');
        row.tabIndex = 0;
        const openProf = () => { if (u.username) openPlayerProfileModal(u.username); };
        row.onclick = openProf;
        row.onkeydown = (ev) => {
          if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); openProf(); }
        };
        const meta = document.createElement('div');
        meta.className = 'friend-meta';
        const sm = document.createElement('div'); sm.className = 'sm' + (u.online ? ' online-txt' : '');
        sm.textContent = u.online ? t('online') : t('offline');
        meta.append(makeIdStack(uDn, u.username, { displayClass: 'id-display nm', country: u.country }), sm);

        const acts = document.createElement('div'); acts.className = 'friend-actions';
        acts.onclick = (ev) => ev.stopPropagation();
        if (u.relation === 'friends') {
          const tag = document.createElement('span');
          tag.className = 'm-sub';
          tag.style.fontWeight = '800';
          tag.textContent = t('alreadyFriends');
          acts.appendChild(tag);
        } else if (u.relation === 'pending_out') {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'mini-btn';
          btn.textContent = t('reqSent');
          btn.disabled = true;
          acts.appendChild(btn);
        } else if (u.relation === 'pending_in') {
          const acc = document.createElement('button');
          acc.type = 'button'; acc.className = 'mini-btn pri'; acc.textContent = t('accept');
          const dec = document.createElement('button');
          dec.type = 'button'; dec.className = 'mini-btn'; dec.textContent = t('reject');
          acc.onclick = async () => {
            acc.disabled = true; dec.disabled = true;
            try {
              await api('/api/friends/respond', { method: 'POST', body: { fromUserId: u.id, accept: true } });
              runFriendSearch(true);
              loadSuggestions();
            } catch (e) { acc.disabled = false; dec.disabled = false; toast(e.message); }
          };
          dec.onclick = async () => {
            acc.disabled = true; dec.disabled = true;
            try {
              await api('/api/friends/respond', { method: 'POST', body: { fromUserId: u.id, accept: false } });
              runFriendSearch(true);
              loadSuggestions();
            } catch (e) { acc.disabled = false; dec.disabled = false; toast(e.message); }
          };
          acts.append(acc, dec);
        } else {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'mini-btn pri';
          btn.textContent = t('sendFriendReq');
          btn.onclick = async () => {
            btn.disabled = true;
            try {
              const res = await api('/api/friends/request', { method: 'POST', body: { username: u.username } });
              if (res.status === 'accepted') {
                toast(t('mutualFriendToast'));
                runFriendSearch(true);
              } else {
                btn.textContent = t('reqSent');
                btn.className = 'mini-btn';
                btn.disabled = true;
                toast(t('reqSentToast'));
              }
              loadSuggestions();
            } catch (e) {
              btn.disabled = false;
              toast(e.message);
            }
          };
          acts.appendChild(btn);
        }
        row.append(makeFriendAvatar(uDn, u.online), meta, acts);
        resBox.appendChild(row);
      });
    } catch (e) {
      if (mySeq === friendSearchSeq && !silent) toast(e.message);
    }
  }

  // ---------- Exit Dialog ----------
  function openExitModal() {
    if (document.body.dataset.view !== 'game' || G.exitOpen) return;
    if (G.gameOver) { leaveMatchToMenu(); return; }
    G.exitOpen = true; clockPause();
    $('xTitle').textContent = t('xTitle'); $('xText').textContent = t('xText');
    $('xLeave').textContent = t('xLeave'); $('xStay').textContent = t('xStay');
    $('xLeave').onclick = leaveMatchToMenu; $('xStay').onclick = closeExitModal;
    $('exitModal').classList.add('show');
  }
  function openResignConfirm() {
    if (!G.isOnline || G.gameOver || G.exitOpen || document.body.dataset.view !== 'game') return;
    G.exitOpen = true; clockPause();
    $('xTitle').textContent = t('resignConfirmTitle'); $('xText').textContent = t('resignConfirmText');
    $('xLeave').textContent = t('confirmResign'); $('xStay').textContent = t('cancel');
    $('xLeave').onclick = confirmOnlineResign; $('xStay').onclick = closeExitModal;
    $('exitModal').classList.add('show');
  }
  function confirmOnlineResign() {
    if (!G.isOnline || G.gameOver) return closeExitModal();
    if (!ws || ws.readyState !== 1) { toast(t('wsDisconn')); return; }
    closeExitModal(); ws.send(JSON.stringify({ type: 'match:resign', matchId: G.onlineMatchId }));
  }
  function closeExitModal() { G.exitOpen = false; $('exitModal').classList.remove('show'); clockResume(); }
  let selectedOpponentUsername = '';
  function openOpponentActions(side) {
    if (!G.isOnline || G.gameOver || side === G.mySide || G.exitOpen) return;
    const username = side === 1 ? G.whiteUsername : G.blackUsername;
    selectedOpponentUsername = username || '';
    $('playerActionsName').textContent = side === 1 ? G.whiteName : G.blackName;
    $('playerActionsHandle').textContent = username ? '@' + username : '';
    $('playerActionsAddFriend').textContent = t('addFriendBtn'); $('playerActionsOfferDraw').textContent = t('offerDraw');
    $('playerActionsAddFriend').hidden = !username || !currentUser || !!currentUser.isGuest;
    $('playerActionsModal').classList.add('show');
  }
  async function sendOpponentFriendRequest() {
    const username = selectedOpponentUsername;
    if (!username || !currentUser || currentUser.isGuest) return;
    await runButtonAction($('playerActionsAddFriend'), async () => {
      try {
        const result = await api('/api/friends/request', { method: 'POST', body: { username } });
        $('playerActionsModal').classList.remove('show');
        toast(result.status === 'accepted' ? t('alreadyFriends') : t('reqSent'));
      } catch (e) {
        const message = String(e.message || '');
        toast(/already friends/i.test(message) ? t('alreadyFriends') : (/request already exists/i.test(message) ? t('reqSent') : trErr(message)));
      }
    });
  }
  function sendDrawOffer() {
    if (!G.isOnline || G.gameOver || !G.onlineMatchId) return;
    if (!ws || ws.readyState !== 1) { toast(t('wsDisconn')); return; }
    $('playerActionsModal').classList.remove('show');
    ws.send(JSON.stringify({ type: 'match:draw_offer', matchId: G.onlineMatchId }));
  }
  function respondDrawOffer(accept) {
    if (!G.isOnline || G.gameOver || !G.onlineMatchId || !ws || ws.readyState !== 1) { $('drawOfferModal').classList.remove('show'); return; }
    ws.send(JSON.stringify({ type: 'match:draw_respond', matchId: G.onlineMatchId, accept: !!accept }));
    $('drawOfferModal').classList.remove('show');
  }

  function leaveMatchToMenu() {
    G.exitOpen = false;
    $('exitModal').classList.remove('show');
    G.matchId++;
    G.aiToken++;
    G.analysisToken++;
    G.thinking = false;
    G.viewIndex = null;
    clearInvalidSq(true);
    clockHalt();
    stopOnlineClientTimers();
    closeReview(true);
    if (G.isOnline && !G.gameOver && ws && ws.readyState === 1) {
      ws.send(JSON.stringify({ type: 'match:resign', matchId: G.onlineMatchId }));
    }
    G.isOnline = false;
    document.body.dataset.view = 'menu';
    const target = matchReturnScreen || 's-main';
    showScreen(target, { replacePath: true });
  }

  window.__crBack = () => {
    // Always close the topmost open modal first
    if ($('countryConfirmModal').classList.contains('show')) {
      closeCountryConfirmModal();
      return true;
    }
    if ($('revokeSessionsModal').classList.contains('show')) {
      $('revokeSessionsModal').classList.remove('show');
      return true;
    }
    if ($('deleteAccountModal').classList.contains('show')) {
      if (!deleteAccountBusy) $('deleteAccountModal').classList.remove('show');
      return true;
    }
    if ($('playerProfileModal').classList.contains('show')) {
      $('playerProfileModal').classList.remove('show');
      return true;
    }
    if ($('ratingModal').classList.contains('show')) {
      $('ratingModal').classList.remove('show');
      return true;
    }
    if ($('entryChoiceModal').classList.contains('show')) {
      markOnboardingDone();
      $('entryChoiceModal').classList.remove('show');
      return true;
    }
    if (G.exitOpen) {
      closeExitModal();
      return true;
    }
    if (document.body.dataset.view === 'game') {
      if (G.reviewOpen) {
        closeReview();
        return true;
      }
      openExitModal();
      return true;
    }
    return goBack();
  };

  // ---------- Wire Events ----------
  $('entryOnlineBtn').onclick = () => {
    markOnboardingDone();
    $('entryChoiceModal').classList.remove('show');
    showScreen('s-online');
  };
  $('entryOfflineBtn').onclick = () => {
    markOnboardingDone();
    $('entryChoiceModal').classList.remove('show');
    showScreen('s-offline');
  };

  // Main menu
  $('mPlayOnline').onclick = () => { markOnboardingDone(); showScreen('s-online'); };
  $('mPlayOffline').onclick = () => { markOnboardingDone(); showScreen('s-offline'); };
  $('mSettings').onclick = () => showScreen('s-settings');
  $('mHow').onclick = () => showScreen('s-how');

  // Top-right circular Account button -> OPENS FULL DEDICATED SCREEN (#s-account)
  $('accountFab').onclick = () => showScreen('s-account', { returnTo: 's-main' });

  // Online Hub (strict 4-mode hierarchy)
  $('openCasualMatchBtn').onclick = () => showScreen('s-casual-match');
  $('openRankedMatchBtn').onclick = () => showScreen('s-ranked');
  $('openCasualRoomsBtn').onclick = () => showScreen('s-casual-rooms');
  $('openPlayFriendsBtn').onclick = () => showScreen('s-play-friends');

  $('offlineSwitchOnline').onclick = () => showScreen('s-online');
  $('rankedGoLoginBtn').onclick = () => {
    afterAuthGoTo = 's-ranked';
    showScreen('s-account', { forceAuthForm: 'login', returnTo: 's-ranked' });
  };
  $('guestShowLoginBtn').onclick = () => {
    afterAuthGoTo = 's-account';
    accountForceForm = 'login';
    paintAccountScreen();
  };
  $('guestShowRegBtn').onclick = () => {
    afterAuthGoTo = 's-account';
    accountForceForm = 'register';
    paintAccountScreen();
  };

  document.querySelectorAll('[data-back]').forEach(b => {
    b.onclick = () => goBack();
  });

  // Dedicated Leaderboard navigation & refresh (Top 100 real players)
  $('btnOpenLeaderboard').onclick = () => {
    showScreen('s-leaderboard');
  };
  $('lbBackBtn').onclick = () => {
    showScreen('s-ranked', { back: true });
  };
  $('btnRefreshLeaderboard').onclick = () => runButtonAction($('btnRefreshLeaderboard'), () => loadLeaderboardScreen());
  $('ppClose').onclick = () => {
    $('playerProfileModal').classList.remove('show');
  };

  // Casual Rooms separate choice buttons (Create vs Auto-Join!)
  $('openCreateRoomBtn').onclick = () => {
    onlineWaitingRoom = null;
    onlineWaitingMode = null;
    showScreen('s-casual-room-create');
  };
  $('openJoinRoomBtn').onclick = () => {
    showScreen('s-casual-room-join');
  };

  // Offline options
  document.querySelectorAll('[data-off-mode]').forEach(b => {
    b.onclick = () => {
      prefs.offMode = b.dataset.offMode;
      savePrefs();
      updateOfflineVisibility();
    };
  });

  document.querySelectorAll('#offColorChips .m-chip, #crColorChips .m-chip').forEach(b => {
    b.onclick = () => {
      prefs.color = b.dataset.c;
      savePrefs();
      paintColorChips();
    };
  });

  const onCustomInput = (e) => {
    prefs.customMin = e.target.value;
    savePrefs();
    paintTimeChips('off');
    paintTimeChips('cr');
  };
  $('offCustomMin').addEventListener('input', onCustomInput);
  $('crCustomMin').addEventListener('input', onCustomInput);

  $('mStartOfflineMatch').onclick = () => {
    const mins = chosenMinutes();
    if (!mins) return toast(t('errTime'));
    savePrefs(true);
    startLocalMatch(prefs.offMode, { minutes: mins, color: prefs.color, difficulty: prefs.level });
  };

  // Casual Match: direct instant matchmaking (NO settings screen!)
  function startCasualQueueDirect() {
    if (!currentUser) {
      afterAuthGoTo = 's-casual-match';
      showScreen('s-account', { forceAuthForm: 'login' });
      return toast(t('needLogin'));
    }
    inCasualQueue = true;
    connectWS();
    paintConnBadges();
    if (ws && ws.readyState === 1 && wsAuthed) {
      pendingWsQueueAction = null;
      ws.send(JSON.stringify({ type: 'casual_queue:join' }));
    } else {
      pendingWsQueueAction = 'casual';
    }
  }

  function cancelCasualAndExit() {
    pendingWsQueueAction = null;
    if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: 'casual_queue:leave' }));
    inCasualQueue = false;
    showScreen('s-online', { back: true });
  }
  $('btnCancelCasualQueue').onclick = cancelCasualAndExit;
  $('cmBackBtn').onclick = cancelCasualAndExit;

  // Ranked Match queue (Gold sticky bottom button)
  $('btnFindRanked').onclick = () => {
    if (!currentUser || currentUser.isGuest) {
      afterAuthGoTo = 's-ranked';
      showScreen('s-account', { forceAuthForm: 'login' });
      return toast(t('needAccountRanked'));
    }
    connectWS();
    if (ws && ws.readyState === 1 && wsAuthed) {
      pendingWsQueueAction = null;
      ws.send(JSON.stringify({ type: 'queue:join' }));
    } else {
      pendingWsQueueAction = 'ranked';
    }
  };

  $('btnCancelQueue').onclick = () => {
    pendingWsQueueAction = null;
    if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: 'queue:leave' }));
    inRankedQueue = false;
    updateRankedScreenUI();
  };

  // Casual Rooms — Create Flow (NO room codes, sticky bottom bar!)
  $('btnCreateRoom').onclick = () => runButtonAction($('btnCreateRoom'), async () => {
    if (!currentUser) {
      afterAuthGoTo = 's-casual-room-create';
      showScreen('s-account', { forceAuthForm: 'login' });
      return toast(t('needLogin'));
    }
    const mins = chosenMinutes();
    if (!mins) return toast(t('errTime'));
    try {
      const r = await api('/api/rooms/create', {
        method: 'POST',
        body: { mode: 'casual', timeMinutes: mins, colorPref: prefs.color }
      });
      if (r.match.status === 'active') {
        syncOnlineMatch(r.match);
        return;
      }
      onlineWaitingRoom = r.match;
      onlineWaitingMode = 'casual';
      seekingRoom = false;
      updateCasualRoomsUI();
    } catch (e) { toast(e.message); }
  });

  function cancelWaitingRoomAndExit(backToChoice) {
    const roomToCancel = onlineWaitingRoom;
    const tokSnapshot = authToken;
    // Update UI & navigate IMMEDIATELY without stalling on network latency
    onlineWaitingRoom = null;
    onlineWaitingMode = null;
    updateCasualRoomsUI();
    if (backToChoice) showScreen('s-casual-rooms', { back: true });
    if (roomToCancel && roomToCancel.roomCode) {
      api(`/api/rooms/${encodeURIComponent(roomToCancel.roomCode)}/cancel`, {
        method: 'POST',
        token: tokSnapshot,
        timeoutMs: 6000
      }).catch(() => {});
    }
  }
  $('btnCancelRoom').onclick = () => { cancelWaitingRoomAndExit(false); };
  $('crCreateBackBtn').onclick = () => { cancelWaitingRoomAndExit(true); };

  // Casual Rooms — Auto-Join Flow (starts immediately on entering #s-casual-room-join!)
  async function startAutoJoinRoomDirect() {
    if (!currentUser) {
      afterAuthGoTo = 's-casual-room-join';
      showScreen('s-account', { forceAuthForm: 'login' });
      return toast(t('needLogin'));
    }
    seekingRoom = true;
    connectWS();
    paintConnBadges();
    try {
      const r = await api('/api/rooms/auto-join', { method: 'POST', body: {} });
      if (!seekingRoom) return; // User already cancelled/backed out while waiting
      if (r.status === 'matched' && r.match) {
        seekingRoom = false;
        onlineWaitingRoom = null;
        syncOnlineMatch(r.match);
      } else {
        seekingRoom = true;
        onlineWaitingRoom = null;
        updateCasualRoomsUI();
      }
    } catch (e) {
      if (!seekingRoom) return;
      seekingRoom = false;
      toast(e.message);
      showScreen('s-casual-rooms', { back: true });
    }
  }

  function cancelSeekingRoomAndExit() {
    const tokSnapshot = authToken;
    seekingRoom = false;
    if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: 'room:seek_cancel' }));
    showScreen('s-casual-rooms', { back: true });
    api('/api/rooms/auto-join/cancel', { method: 'POST', body: {}, token: tokSnapshot, timeoutMs: 6000 }).catch(() => {});
  }
  $('btnCancelSeekRoom').onclick = cancelSeekingRoomAndExit;
  $('crJoinBackBtn').onclick = cancelSeekingRoomAndExit;

  // Auth links & actions
  $('linkToRegister').onclick = () => { showAuthMode('register'); };
  $('linkToRecover').onclick = () => { showAuthMode('recover'); };
  $('linkRegToLogin').onclick = () => { showAuthMode('login'); };
  $('linkRecToLogin').onclick = () => { showAuthMode('login'); };

  $('btnLogin').onclick = () => runButtonAction($('btnLogin'), async () => {
    try {
      const data = await api('/api/auth/login', {
        method: 'POST',
        body: { username: $('loginUser').value.trim(), password: $('loginPass').value, deviceType: detectDeviceType() }
      });
      saveSecureToken(data.token);
      currentUser = data.user;
      accountForceForm = null;
      $('loginPass').value = '';
      connectWS();
      paintAccountFab();
      if (data.activeMatch && data.activeMatch.status === 'active') syncOnlineMatch(data.activeMatch);
      else if (currentUser && !currentUser.isGuest && currentUser.needsPlacement) {
        showScreen('s-placement');
      } else if (currentUser && !currentUser.isGuest && !normalizeCountryCode(currentUser.country)) {
        countryPickerMode = 'onboarding';
        showScreen('s-country');
      } else if (afterAuthGoTo && afterAuthGoTo !== 's-account') {
        const dest = afterAuthGoTo;
        afterAuthGoTo = null;
        showScreen(dest);
      } else {
        paintAccountScreen();
      }
    } catch (e) {
      $('authMsg').textContent = e.message;
      $('authMsg').className = 'm-sub err';
    }
  });

  $('btnRegister').onclick = () => runButtonAction($('btnRegister'), async () => {
    const pw = $('regPass').value;
    if (pw !== $('regPassConfirm').value) {
      $('authMsg').textContent = t('errPwMismatch');
      $('authMsg').className = 'm-sub err';
      return;
    }
    try {
      const data = await api('/api/auth/register', {
        method: 'POST',
        body: {
          username: $('regUser').value.trim(),
          password: pw,
          deviceType: detectDeviceType()
        }
      });
      saveSecureToken(data.token);
      currentUser = data.user;
      accountForceForm = null;
      $('regPass').value = '';
      $('regPassConfirm').value = '';
      pendingRecovery = { username: data.user.username, confirmToken: null };
      $('recCodeDisplay').textContent = data.recoveryCode;
      connectWS();
      paintAccountFab();
      paintAccountScreen();
    } catch (e) {
      const rawMsg = (e && typeof e.rawError === 'string') ? e.rawError : '';
      const isLegacyCountryErr = (e && e.code === 'COUNTRY_REQUIRED') || /country is required|country cannot be empty/i.test(rawMsg);
      $('authMsg').textContent = isLegacyCountryErr ? t('errServerCountryFlowOutdated') : e.message;
      $('authMsg').className = 'm-sub err';
    }
  });

  $('btnRecover').onclick = () => runButtonAction($('btnRecover'), async () => {
    const pw = $('recNewPass').value;
    if (pw !== $('recNewPassConfirm').value) {
      $('authMsg').textContent = t('errPwMismatch');
      $('authMsg').className = 'm-sub err';
      return;
    }
    try {
      const username = $('recUser').value.trim();
      const data = await api('/api/auth/recover', {
        method: 'POST',
        body: { username, recoveryCode: $('recCode').value.trim(), newPassword: pw }
      });
      pendingRecovery = { username, confirmToken: data.confirmToken };
      $('recCodeDisplay').textContent = data.newRecoveryCode;
      $('recNewPass').value = '';
      $('recNewPassConfirm').value = '';
      paintAccountScreen();
    } catch (e) {
      $('authMsg').textContent = e.message;
      $('authMsg').className = 'm-sub err';
    }
  });

  $('btnConfirmRecSaved').onclick = () => runButtonAction($('btnConfirmRecSaved'), async () => {
    if (pendingRecovery && pendingRecovery.confirmToken) {
      try {
        const data = await api('/api/auth/recover/confirm', {
          method: 'POST',
          body: { username: pendingRecovery.username, confirmToken: pendingRecovery.confirmToken, deviceType: detectDeviceType() }
        });
        saveSecureToken(data.token);
        currentUser = data.user;
        connectWS();
      } catch (e) { toast(e.message); }
    }
    pendingRecovery = null;
    accountForceForm = null;
    $('recCodeDisplay').textContent = '';
    paintAccountFab();
    if (currentUser && !currentUser.isGuest && currentUser.needsPlacement) {
      showScreen('s-placement');
    } else if (currentUser && !currentUser.isGuest && !normalizeCountryCode(currentUser.country)) {
      countryPickerMode = 'onboarding';
      showScreen('s-country');
    } else if (afterAuthGoTo && afterAuthGoTo !== 's-account') {
      const dest = afterAuthGoTo;
      afterAuthGoTo = null;
      showScreen(dest);
    } else {
      paintAccountScreen();
    }
  });

  $('btnGuest').onclick = () => runButtonAction($('btnGuest'), async () => {
    try {
      const data = await api('/api/auth/guest', { method: 'POST', body: { deviceType: detectDeviceType() } });
      saveSecureToken(data.token);
      currentUser = data.user;
      accountForceForm = null;
      connectWS();
      paintAccountFab();
      if (afterAuthGoTo && afterAuthGoTo !== 's-account') {
        const dest = afterAuthGoTo;
        afterAuthGoTo = null;
        showScreen(dest);
      } else {
        paintAccountScreen();
      }
    } catch (e) { toast(e.message); }
  });

  function doLogout() {
    const tokSnapshot = authToken;
    pendingWsQueueAction = null;
    saveSecureToken(null);
    currentUser = null;
    accountForceForm = null;
    afterAuthGoTo = null;
    if (ws) { try { ws.close(); } catch (_e) {} ws = null; }
    wsAuthed = false;
    inRankedQueue = false;
    inCasualQueue = false;
    seekingRoom = false;
    onlineWaitingRoom = null;
    onlineWaitingMode = null;
    navStack = ['s-main'];
    paintAccountFab();
    showScreen('s-main');
    if (tokSnapshot) {
      api('/api/auth/logout', { method: 'POST', token: tokSnapshot, timeoutMs: 6000 }).catch(() => {});
    }
  }
  $('btnLogout').onclick = doLogout;
  $('btnExitGuest').onclick = doLogout;

  // Account Management -> Permanent Delete Account (with confirmation modal & double-submit guard)
  let deleteAccountBusy = false;
  $('btnOpenDeleteAccount').onclick = () => {
    if (!currentUser || currentUser.isGuest) return;
    $('delAccErr').textContent = '';
    $('btnConfirmDeleteAcc').disabled = false;
    $('deleteAccountModal').classList.add('show');
  };
  $('btnCancelDeleteAcc').onclick = () => {
    if (deleteAccountBusy) return;
    $('deleteAccountModal').classList.remove('show');
  };
  $('btnConfirmDeleteAcc').onclick = async () => {
    if (deleteAccountBusy || !currentUser || currentUser.isGuest) return;
    deleteAccountBusy = true;
    $('btnConfirmDeleteAcc').disabled = true;
    $('delAccErr').textContent = '';
    try {
      await api('/api/auth/account', { method: 'DELETE' });
      saveSecureToken(null);
      currentUser = null;
      accountForceForm = null;
      afterAuthGoTo = null;
      pendingRecovery = null;
      if (ws) { ws.close(); ws = null; }
      inRankedQueue = false;
      inCasualQueue = false;
      seekingRoom = false;
      onlineWaitingRoom = null;
      onlineWaitingMode = null;
      $('deleteAccountModal').classList.remove('show');
      navStack = ['s-main'];
      paintAccountFab();
      paintAccountMgmt();
      showScreen('s-main');
      toast(t('accountDeletedMsg'));
    } catch (e) {
      $('delAccErr').textContent = e.message || t('genericErr');
      $('btnConfirmDeleteAcc').disabled = false;
    } finally {
      deleteAccountBusy = false;
    }
  };

  // Display Name and Password forms live inside Privacy & Security (#s-privacy) — wired below.

  // Placement confirm handler (sends ONLY experienceLevel — server maps rating internally!)
  // Then proceeds to optional manual country selection step (no auto-detection).
  $('btnConfirmPlacement').onclick = () => {
    if (!selectedPlacement) return;
    runButtonAction($('btnConfirmPlacement'), async () => {
      $('placementErr').textContent = '';
      try {
        const data = await api('/api/auth/placement', {
          method: 'POST',
          body: { experienceLevel: selectedPlacement }
        });
        currentUser = data.user;
        selectedPlacement = null;
        paintAccountFab();
        if (!normalizeCountryCode(currentUser && currentUser.country)) {
          countryPickerMode = 'onboarding';
          showScreen('s-country');
        } else {
          finishCountryOnboarding();
        }
      } catch (e) {
        $('placementErr').textContent = e.message;
      }
    });
  };

  // Play with Friends screen handlers
  $('pfAddFriendsBtn').onclick = () => showScreen('s-add-friends', { returnTo: 's-play-friends' });
  $('pfGoLoginBtn').onclick = () => {
    afterAuthGoTo = 's-play-friends';
    showScreen('s-account', { forceAuthForm: 'login', returnTo: 's-play-friends' });
  };

  // Friends & Add Friends actions
  $('btnOpenAddFriend').onclick = () => showScreen('s-add-friends', { returnTo: 's-account' });
  $('afBackBtn').onclick = () => showScreen(addFriendsReturnTo || 's-account', { back: true });
  $('btnFriendSearch').onclick = () => { runFriendSearch(false); };
  $('btnClearFriendSearch').onclick = () => {
    $('friendSearchInput').value = '';
    lastFriendSearchQuery = '';
    friendSearchSeq++;
    $('btnClearFriendSearch').classList.remove('show');
    $('friendSearchResults').replaceChildren();
    $('friendSearchInput').focus();
  };
  $('friendSearchInput').addEventListener('input', () => {
    const val = $('friendSearchInput').value;
    $('btnClearFriendSearch').classList.toggle('show', val.length > 0);
    clearTimeout(friendSearchTimer);
    if (val.trim().replace(/^@+/, '').length < 2) {
      lastFriendSearchQuery = '';
      friendSearchSeq++;
      $('friendSearchResults').replaceChildren();
      return;
    }
    friendSearchTimer = setTimeout(() => runFriendSearch(true), 300);
  });
  $('friendSearchInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      clearTimeout(friendSearchTimer);
      runFriendSearch(false);
    }
  });

  // Settings Hub (Account, Language, Country, Privacy & Security, About)
  $('btnOpenAccountFromSettings').onclick = () => showScreen('s-account');
  $('btnOpenLangSelectFromSettings').onclick = () => showScreen('s-lang-select');
  $('btnOpenCountryFromSettings').onclick = () => {
    countryPickerMode = 'settings';
    showScreen('s-country');
  };
  $('btnOpenPrivacy').onclick = () => showScreen('s-privacy');
  $('btnOpenAboutFromSettings').onclick = () => showScreen('s-about');
  $('btnCancelCountryChange').onclick = () => closeCountryConfirmModal();
  $('btnConfirmCountryChange').onclick = async () => {
    if (countryChangeBusy || !pendingCountryCode || !currentUser || currentUser.isGuest) return;
    const chosenCode = pendingCountryCode;
    countryChangeBusy = true;
    $('btnConfirmCountryChange').disabled = true;
    $('btnCancelCountryChange').disabled = true;
    try {
      const data = await api('/api/auth/country', {
        method: 'PATCH',
        body: { country: chosenCode }
      });
      currentUser = data.user;
      pendingCountryCode = null;
      $('countryConfirmModal').classList.remove('show');
      paintSettingsScreen();
      paintAccountFab();
      toast(t('countryUpdated'));
      if (countryPickerMode === 'onboarding') {
        finishCountryOnboarding();
      } else {
        paintCountryScreen();
      }
    } catch (e) {
      pendingCountryCode = null;
      $('countryConfirmModal').classList.remove('show');
      if (e && e.code === 'COUNTRY_COOLDOWN' && e.data && typeof e.data.nextCountryChangeAt === 'number') {
        currentUser.nextCountryChangeAt = e.data.nextCountryChangeAt;
        currentUser.countryChangeRemainingMs = e.data.remainingMs || 0;
        currentUser.canChangeCountry = false;
        paintCountryScreen();
        toast(t('countryCooldownBlocked'));
      } else if (e && e.code === 'COUNTRY_UNCHANGED') {
        toast(t('countryUnchanged'));
      } else {
        toast(e && e.message ? e.message : t('countryUpdateFailed'));
      }
    } finally {
      countryChangeBusy = false;
      $('btnConfirmCountryChange').disabled = false;
      $('btnCancelCountryChange').disabled = false;
    }
  };
  $('countrySearchInput').addEventListener('input', () => {
    const val = $('countrySearchInput').value;
    $('btnClearCountrySearch').classList.toggle('show', val.length > 0);
    if (countrySearchTimer) clearTimeout(countrySearchTimer);
    countrySearchTimer = setTimeout(() => {
      countrySearchTimer = null;
      renderCountryList(val);
    }, 90);
  });
  $('btnClearCountrySearch').onclick = () => {
    if (countrySearchTimer) { clearTimeout(countrySearchTimer); countrySearchTimer = null; }
    $('countrySearchInput').value = '';
    $('btnClearCountrySearch').classList.remove('show');
    renderCountryList('');
    $('countrySearchInput').focus();
  };

  // Security & Privacy Center controls
  $('btnToggleOnlineStatus').onclick = () => runButtonAction($('btnToggleOnlineStatus'), async () => {
    if (!currentUser || currentUser.isGuest) return;
    const next = currentUser.showOnlineStatus === false;
    try {
      const r = await api('/api/auth/privacy', { method: 'PATCH', body: { showOnlineStatus: next } });
      currentUser = r.user;
      paintPrivacyToggles();
    } catch (e) { toast(e.message); }
  });
  $('btnToggleAllowFriendReq').onclick = () => runButtonAction($('btnToggleAllowFriendReq'), async () => {
    if (!currentUser || currentUser.isGuest) return;
    const next = currentUser.allowFriendRequests === false;
    try {
      const r = await api('/api/auth/privacy', { method: 'PATCH', body: { allowFriendRequests: next } });
      currentUser = r.user;
      paintPrivacyToggles();
    } catch (e) { toast(e.message); }
  });

  $('btnPrivToggleDn').onclick = () => {
    const form = $('privDisplayNameForm');
    const willOpen = form.style.display === 'none';
    form.style.display = willOpen ? 'flex' : 'none';
    $('btnPrivToggleDn').style.display = willOpen ? 'none' : '';
    if (willOpen && currentUser) {
      $('privChangePwForm').style.display = 'none';
      $('btnPrivToggleCp').style.display = '';
      $('privCpOld').value = '';
      $('privCpNew').value = '';
      $('privCpConfirm').value = '';
      $('privDnNew').value = displayNameFor(currentUser);
      $('privDnNew').focus();
    } else {
      $('privDnNew').value = '';
    }
  };
  $('btnPrivDnCancel').onclick = () => {
    $('privDnNew').value = '';
    $('privDisplayNameForm').style.display = 'none';
    $('btnPrivToggleDn').style.display = '';
  };
  $('btnPrivDnSave').onclick = async () => {
    if (!currentUser || currentUser.isGuest) return;
    const raw = $('privDnNew').value.replace(/\s+/g, ' ').trim();
    if (raw.length < 1 || raw.length > 30 || /[\x00-\x1F\x7F<>]/.test(raw)) {
      return toast(t('errInvalidDisplayName'));
    }
    const btn = $('btnPrivDnSave');
    btn.disabled = true;
    try {
      const data = await api('/api/auth/display-name', {
        method: 'PATCH',
        body: { displayName: raw }
      });
      currentUser = data.user;
      $('privDnNew').value = '';
      $('privDisplayNameForm').style.display = 'none';
      $('btnPrivToggleDn').style.display = '';
      paintAccountFab();
      paintSettingsScreen();
      toast(t('displayNameUpdated'));
    } catch (e) {
      toast(e.message || t('genericErr'));
    } finally {
      btn.disabled = false;
    }
  };

  $('btnPrivToggleCp').onclick = () => {
    const form = $('privChangePwForm');
    const willOpen = form.style.display === 'none';
    form.style.display = willOpen ? 'flex' : 'none';
    $('btnPrivToggleCp').style.display = willOpen ? 'none' : '';
    if (willOpen) {
      $('privDisplayNameForm').style.display = 'none';
      $('btnPrivToggleDn').style.display = '';
      $('privDnNew').value = '';
      $('privCpOld').value = '';
      $('privCpNew').value = '';
      $('privCpConfirm').value = '';
      $('privCpOld').focus();
    }
  };
  $('btnPrivCpCancel').onclick = () => {
    $('privCpOld').value = '';
    $('privCpNew').value = '';
    $('privCpConfirm').value = '';
    $('privChangePwForm').style.display = 'none';
    $('btnPrivToggleCp').style.display = '';
  };
  $('btnPrivCpSave').onclick = async () => {
    if (!currentUser || currentUser.isGuest) return;
    const curPw = $('privCpOld').value;
    const newPw = $('privCpNew').value;
    const confirmPw = $('privCpConfirm').value;
    if (!curPw) return toast(t('errPwRequired'));
    if (newPw !== confirmPw) return toast(t('errPwMismatch'));
    const btn = $('btnPrivCpSave');
    btn.disabled = true;
    try {
      const data = await api('/api/auth/change-password', {
        method: 'POST',
        body: { currentPassword: curPw, newPassword: newPw, confirmPassword: confirmPw, deviceType: detectDeviceType() }
      });
      saveSecureToken(data.token);
      $('privCpOld').value = '';
      $('privCpNew').value = '';
      $('privCpConfirm').value = '';
      $('privChangePwForm').style.display = 'none';
      $('btnPrivToggleCp').style.display = '';
      toast(t('pwUpdated'));
      await loadPrivacyScreen();
    } catch (e) {
      toast(e.message || t('genericErr'));
    } finally {
      btn.disabled = false;
    }
  };

  $('btnToggleRegenRec').onclick = () => {
    const box = $('privRegenRecBox');
    const willOpen = box.style.display === 'none';
    box.style.display = willOpen ? 'flex' : 'none';
    $('btnToggleRegenRec').style.display = willOpen ? 'none' : '';
    $('privNewRecCodeBox').style.display = 'none';
    $('privNewRecCodeVal').textContent = '';
    if (willOpen) {
      $('privRegenPw').value = '';
      $('privRegenPw').focus();
    }
  };
  $('btnRegenRecCancel').onclick = () => {
    $('privRegenPw').value = '';
    $('privRegenRecBox').style.display = 'none';
    $('btnToggleRegenRec').style.display = '';
  };
  $('btnRegenRecSubmit').onclick = async () => {
    if (!currentUser || currentUser.isGuest) return;
    const pw = $('privRegenPw').value;
    if (!pw) return toast(t('errPwRequired'));
    const btn = $('btnRegenRecSubmit');
    btn.disabled = true;
    try {
      const data = await api('/api/auth/recovery/regenerate', {
        method: 'POST',
        body: { currentPassword: pw }
      });
      $('privRegenPw').value = '';
      $('privRegenRecBox').style.display = 'none';
      $('btnToggleRegenRec').style.display = '';
      $('privNewRecCodeVal').textContent = data.recoveryCode || '';
      $('privNewRecCodeBox').style.display = 'flex';
      toast(t('regenRecoverySuccess'));
    } catch (e) {
      toast(e.message || t('genericErr'));
    } finally {
      btn.disabled = false;
    }
  };
  $('btnPrivNewRecSaved').onclick = () => {
    $('privNewRecCodeVal').textContent = '';
    $('privNewRecCodeBox').style.display = 'none';
  };

  $('btnRevokeOtherSessions').onclick = () => {
    if (!currentUser || currentUser.isGuest) return;
    $('revokeSessionsModal').classList.add('show');
  };
  $('btnCancelRevokeSessions').onclick = () => $('revokeSessionsModal').classList.remove('show');
  $('btnConfirmRevokeSessions').onclick = async () => {
    if (!currentUser || currentUser.isGuest) return;
    const btn = $('btnConfirmRevokeSessions');
    btn.disabled = true;
    try {
      await api('/api/auth/sessions/revoke-others', { method: 'POST', body: {} });
      $('revokeSessionsModal').classList.remove('show');
      toast(t('otherDevicesSignedOut'));
      await loadSessionsScreen();
    } catch (e) {
      toast(e.message || t('genericErr'));
    } finally {
      btn.disabled = false;
    }
  };

  // Active Sessions are rendered directly at the bottom of #s-privacy.

  // Game controls
  $('exitBtn').onclick = openExitModal; $('xStay').onclick = closeExitModal; $('xLeave').onclick = leaveMatchToMenu;
  $('resignBtn').onclick = openResignConfirm;
  $('topName').addEventListener('click', () => openOpponentActions(G.flipped ? 1 : -1));
  $('botName').addEventListener('click', () => openOpponentActions(G.flipped ? -1 : 1));
  $('playerActionsAddFriend').onclick = sendOpponentFriendRequest; $('playerActionsOfferDraw').onclick = sendDrawOffer;
  $('playerActionsClose').onclick = () => $('playerActionsModal').classList.remove('show');
  $('drawOfferAccept').onclick = () => respondDrawOffer(true); $('drawOfferReject').onclick = () => respondDrawOffer(false);
  $('overlayNew').onclick = () => startLocalMatch(G.mode, { minutes: G.clock.limit / 60_000, color: prefs.color, difficulty: G.difficulty });
  $('overlayMenu').onclick = leaveMatchToMenu;
  $('overlayReview').onclick = openReview;
  $('openReviewBtn').onclick = openReview;
  $('rvCloseBtn').onclick = () => closeReview();
  $('rmClose').onclick = () => { $('ratingModal').classList.remove('show'); };

  // Read-only Move Navigation
  $('liveFirst').onclick = () => { setNavIndex(0); };
  $('liveBack').onclick = () => { setNavIndex(currentNavIndex() - 1); };
  $('liveFwd').onclick = () => { setNavIndex(currentNavIndex() + 1); };
  $('liveLast').onclick = () => { setNavIndex(G.history.length); };
  $('btnReturnLive').onclick = () => { setNavIndex(G.history.length); };

  $('rvFirst').onclick = () => { setNavIndex(0); };
  $('rvBack').onclick = () => { setNavIndex(currentNavIndex() - 1); };
  $('rvFwd').onclick = () => { setNavIndex(currentNavIndex() + 1); };
  $('rvLast').onclick = () => { setNavIndex(G.history.length); };

  if ($('rvPlayBtn')) {
    $('rvPlayBtn').onclick = () => {
      if (!G.reviewOpen || !G.history.length) return;
      if (G.rvPlayTimer) {
        stopReviewPlayback();
        return;
      }
      if (G.reviewIndex >= G.history.length) G.reviewIndex = 0;
      G.rvPlayTimer = setInterval(() => {
        if (!G.reviewOpen || G.reviewIndex >= G.history.length) {
          stopReviewPlayback();
          return;
        }
        setNavIndex(G.reviewIndex + 1, true);
        if (G.reviewIndex >= G.history.length) stopReviewPlayback();
      }, 1150);
      renderReviewPanel();
    };
  }
  if ($('rvBestBtn')) {
    $('rvBestBtn').onclick = () => {
      G.rvShowBest = !G.rvShowBest;
      renderBoard();
      renderReviewPanel();
    };
  }
  if ($('rvLineBtn')) {
    $('rvLineBtn').onclick = () => {
      const a = G.reviewIndex > 0 ? G.analyses[G.reviewIndex - 1] : null;
      if (!a || !a.bestLine || !a.bestLine.length) return;
      stopReviewPlayback();
      if (!G.rvLineActive) {
        G.rvLineActive = true;
        G.rvLineStep = 0;
      } else {
        G.rvLineStep = (G.rvLineStep + 1) % a.bestLine.length;
      }
      renderBoard();
      renderReviewPanel();
    };
  }
  if ($('rvReturnOrigBtn')) {
    $('rvReturnOrigBtn').onclick = () => {
      resetBestLinePreview();
      renderBoard();
      renderReviewPanel();
    };
  }
  if ($('rvSandboxToggle')) {
    $('rvSandboxToggle').onclick = () => {
      if (!G.reviewOpen) return;
      if (G.sb.active) exitSandbox();
      else enterSandboxAt(G.reviewIndex);
    };
  }
  if ($('rvSbUndo')) {
    $('rvSbUndo').onclick = () => {
      if (!G.sb.active || G.sb.cursor <= 0) return;
      G.sb.cursor--;
      G.sb.selected = null;
      G.sb.activeMoves = [];
      G.sb.stepIndex = 0;
      G.sb.stepBoard = null;
      G.sb.showLine = false;
      G.sb.lineStep = 0;
      renderBoard();
      renderReviewPanel();
    };
  }
  if ($('rvSbRedo')) {
    $('rvSbRedo').onclick = () => {
      if (!G.sb.active || G.sb.cursor >= G.sb.frames.length - 1) return;
      G.sb.cursor++;
      G.sb.selected = null;
      G.sb.activeMoves = [];
      G.sb.stepIndex = 0;
      G.sb.stepBoard = null;
      G.sb.showLine = false;
      G.sb.lineStep = 0;
      renderBoard();
      renderReviewPanel();
    };
  }
  if ($('rvSbReset')) {
    $('rvSbReset').onclick = () => {
      if (!G.sb.active) return;
      exitSandbox();
    };
  }
  if ($('rvSbBestBtn')) {
    $('rvSbBestBtn').onclick = () => {
      if (!G.sb.active) return;
      G.sb.showBest = !G.sb.showBest;
      G.sb.showLine = false;
      renderBoard();
      renderReviewPanel();
    };
  }
  if ($('rvSbLineBtn')) {
    $('rvSbLineBtn').onclick = () => {
      const f = sbCurrentFrame();
      if (!f || !f.posEval || !f.posEval.bestLine || !f.posEval.bestLine.length) return;
      if (!G.sb.showLine) {
        G.sb.showLine = true;
        G.sb.lineStep = 0;
      } else {
        G.sb.lineStep = (G.sb.lineStep + 1) % f.posEval.bestLine.length;
      }
      renderBoard();
      renderReviewPanel();
    };
  }
  if ($('rvTabMoves')) {
    $('rvTabMoves').onclick = () => {
      G.rvTab = 'moves';
      renderReviewPanel();
    };
  }
  if ($('rvTabSummary')) {
    $('rvTabSummary').onclick = () => {
      G.rvTab = 'summary';
      renderReviewPanel();
    };
  }
  if ($('rvEvalGraph')) {
    $('rvEvalGraph').onclick = (ev) => {
      if (!G.reviewOpen || !G.history.length) return;
      const rect = $('rvEvalGraph').getBoundingClientRect();
      if (!rect || !rect.width) return;
      const ratio = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
      const target = Math.round(ratio * G.history.length);
      setNavIndex(target);
    };
  }

  // Lock match screen against accidental wheel / touch-drag scrolling during active play
  (function wireMatchScrollLock() {
    const screen = $('screen-game');
    if (!screen) return;
    const shouldAllowScroll = (target) => {
      if (!target || typeof target.closest !== 'function') return false;
      if (target.closest('.modal.show, .overlay:not(.hidden) .end-card')) return true;
      if (G.reviewOpen) {
        if (target.closest('.rv-moves, .rv-reason, .rv-summary-pane')) return true;
        if ((window.innerWidth || 0) < 960 && target.closest('.stage')) return true;
      }
      return false;
    };
    screen.addEventListener('wheel', (e) => {
      if (document.body.dataset.view === 'game' && !shouldAllowScroll(e.target)) {
        e.preventDefault();
      }
    }, { passive: false });
    screen.addEventListener('touchmove', (e) => {
      if (document.body.dataset.view === 'game' && !shouldAllowScroll(e.target)) {
        e.preventDefault();
      }
    }, { passive: false });
    window.addEventListener('resize', () => scheduleFitGameBoard(true), { passive: true });
    window.addEventListener('orientationchange', () => scheduleFitGameBoard(true), { passive: true });
    if (typeof ResizeObserver === 'function') {
      const stage = screen.querySelector('.stage');
      if (stage) {
        const ro = new ResizeObserver(() => scheduleFitGameBoard(false));
        ro.observe(stage);
      }
    }
  })();

  // Desktop / Windows Back navigation parity with Android hardware back (Escape / Alt+ArrowLeft / Mouse Back)
  (function wireDesktopBack() {
    document.addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      const tag = e.target && e.target.tagName ? e.target.tagName.toUpperCase() : '';
      const isEditable = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target && e.target.isContentEditable);
      if ((e.key === 'Escape' && !isEditable) || (e.altKey && e.key === 'ArrowLeft')) {
        if (window.__crBack && window.__crBack()) e.preventDefault();
      }
    });
    document.addEventListener('mouseup', (e) => {
      if (e.button === 3 && window.__crBack && window.__crBack()) {
        e.preventDefault();
      }
    });
  })();

  // Renderer diagnostic hooks (active only inside Electron DesktopDiag bridge)
  if (window.DesktopDiag && typeof window.DesktopDiag.report === 'function') {
    window.addEventListener('error', (ev) => {
      const loc = ev && ev.filename ? `${ev.filename.split('/').pop()}:${ev.lineno || 0}` : '';
      diagReport('ui:error', `${loc} ${(ev && ev.message) || 'error'}`);
    });
    window.addEventListener('unhandledrejection', (ev) => {
      const reason = ev && ev.reason;
      diagReport('ui:rejection', (reason && reason.message) ? reason.message : String(reason || 'rejection'));
    });
    if (window.DesktopDiag.verbose) {
      document.addEventListener('click', (ev) => {
        const el = ev && ev.target && typeof ev.target.closest === 'function' ? ev.target.closest('button,[role="button"]') : null;
        if (el) {
          diagReport('ui:click', `id=${el.id || '-'} screen=${currentScreenId()} disabled=${!!el.disabled}`);
        }
      }, true);
    }
  }

  // Boot (non-blocking: never traps first-launch buttons behind a network request)
  (function boot() {
    document.body.dataset.view = 'menu';
    document.body.dataset.screen = 's-main';
    document.body.dataset.sticky = '0';
    preloadPieceAssets();
    applyLanguage();
    const storedTok = loadSecureToken();
    if (storedTok) authToken = storedTok;
    const isHttpOrigin = /^https?:$/i.test(location.protocol || '');
    if (!isOnboardingDone() && !storedTok && !window.__crTestMode) {
      $('entryChoiceModal').classList.add('show');
    }
    if (storedTok || (isHttpOrigin && !API_BASE)) {
      refreshMe().then(() => {
        if (
          !isOnboardingDone() &&
          !currentUser &&
          document.body.dataset.view === 'menu' &&
          currentScreenId() === 's-main' &&
          !window.__crTestMode
        ) {
          $('entryChoiceModal').classList.add('show');
        }
      });
    }
    const allBtns = document.querySelectorAll('button[id]');
    let wiredCount = 0;
    allBtns.forEach(b => { if (typeof b.onclick === 'function') wiredCount++; });
    const backCount = document.querySelectorAll('[data-back]').length;
    diagReport('ui:wired', `buttons=${allBtns.length} onclick=${wiredCount} back=${backCount}`);
    diagReport('ui:init', `version=${APP_VERSION} screen=${currentScreenId()}`);
  })();

  window.__cr = {
    version: APP_VERSION,
    state: () => ({
      board: E.copyBoard(G.board),
      turn: G.turn,
      mode: G.mode,
      difficulty: G.difficulty,
      mySide: G.mySide,
      isOnline: G.isOnline,
      selected: G.selected ? { r: G.selected.r, c: G.selected.c } : null,
      stepIndex: G.stepIndex,
      captured: Object.assign({}, G.captured),
      gameOver: G.gameOver,
      winner: G.winner,
      endReason: G.endReason,
      thinking: G.thinking,
      halted: G.halted,
      timeUp: G.timeUp,
      historyLen: G.history.length,
      viewIndex: G.viewIndex,
      isViewingPast: isViewingPast(),
      reviewOpen: G.reviewOpen,
      reviewIndex: G.reviewIndex,
      guardLog: G.guardLog.slice(),
      exitOpen: G.exitOpen,
      inCasualQueue,
      seekingRoom,
      navStack: navStack.slice(),
      screen: currentScreenId(),
      invalidSq: G.invalidSq ? { r: G.invalidSq.r, c: G.invalidSq.c } : null,
      wsConnLevel,
      supportedLangs: SUPPORTED_LANGS.slice(),
      countryCount: C ? C.COUNTRIES.length : 0
    }),
    clockInfo: () => {
      const cl = getDisplayedClocks();
      return {
        live: G.clock.live,
        paused: G.clock.paused,
        active: G.clock.active,
        limit: G.clock.limit,
        rem: [cl.w, cl.b],
        timeUp: G.timeUp
      };
    },
    startLocalMatch,
    setNavIndex,
    openReview,
    closeReview,
    showScreen,
    goBack
  };
})();
