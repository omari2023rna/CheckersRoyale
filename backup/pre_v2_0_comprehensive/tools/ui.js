(() => {
  'use strict';

  const E = window.CheckersEngine;
  const A = window.CheckersAnalyzer;
  const AU = window.CheckersAudio;
  const HT = window.CheckersHowToSVG;
  const $ = id => document.getElementById(id);

  const APP_VERSION = E.APP_VERSION || '2.0';
  const VERSION_LABEL = APP_VERSION.startsWith('v') ? APP_VERSION : ('v' + APP_VERSION);
  const RELEASE_DATE = '2026-12-23';
  const PREFS_KEY = 'checkersRoyale.prefs.v2';
  const TIMES = ['3', '5', '10', '15', '30', 'custom'];
  const LEVEL_KEYS = ['easy', 'normal', 'hard', 'veryhard', 'extreme', 'legendary'];
  const API_BASE = (window.CR_API_BASE || '').replace(/\/$/, '');
  const FIXED_SCREENS = new Set([
    's-offline', 's-online', 's-casual-match', 's-ranked', 's-leaderboard',
    's-casual-rooms', 's-casual-room-create', 's-casual-room-join',
    's-placement', 's-play-friends', 's-add-friends',
    's-account', 's-settings', 's-how', 's-about'
  ]);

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
  let clientClockTimer = null;
  let lastLowWarnSec = -1;
  let entryPromptHandled = false;
  let selectedPlacement = null;
  let addFriendsReturnTo = 's-account';
  let friendSearchSeq = 0;
  let friendSearchTimer = null;
  let lastFriendSearchQuery = '';
  let pendingOutgoingInviteByFriend = new Map(); // friendId -> inviteObj
  let inviteExpireTimer = null;

  // Preferences (persisted locally in localStorage — English is ALWAYS the first-launch default)
  const prefs = {
    lang: 'en',
    offMode: 'ai',      // 'ai' | 'pvp'
    level: 'legendary',
    color: 'white',     // 'white' | 'black' | 'random'
    time: '10',
    customMin: ''
  };

  try {
    const saved = JSON.parse(localStorage.getItem(PREFS_KEY) || 'null');
    if (saved && typeof saved === 'object') {
      if (['ar', 'en', 'fr'].includes(saved.lang)) prefs.lang = saved.lang;
      if (['ai', 'pvp'].includes(saved.offMode)) prefs.offMode = saved.offMode;
      if (LEVEL_KEYS.includes(saved.level)) prefs.level = saved.level;
      if (['white', 'black', 'random'].includes(saved.color)) prefs.color = saved.color;
      if (TIMES.includes(saved.time)) prefs.time = saved.time;
      if (typeof saved.customMin === 'string' && /^\d{0,3}$/.test(saved.customMin)) prefs.customMin = saved.customMin;
    }
  } catch (_e) {}

  const savePrefs = () => {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch (_e) {}
  };

  function saveSecureToken(tok) {
    authToken = tok || null;
    try {
      if (window.AndroidSecure && typeof window.AndroidSecure.saveToken === 'function') {
        if (tok) window.AndroidSecure.saveToken(tok);
        else window.AndroidSecure.clearToken();
      }
    } catch (_e) {}
  }

  function loadSecureToken() {
    try {
      if (window.AndroidSecure && typeof window.AndroidSecure.loadToken === 'function') {
        return window.AndroidSecure.loadToken() || null;
      }
    } catch (_e) {}
    return null;
  }

  // ---------- Full Translations (AR / EN / FR) ----------
  // Only "Checkers Royale" stays in English in Arabic mode.
  const T = {
    ar: {
      entryTitle: 'كيف تريد اللعب؟',
      entrySub: 'اختر اللعب عبر الإنترنت أو ابدأ اللعب دون إنترنت على جهازك.',
      entryOnlineDesc: 'العب ضد لاعبين حقيقيين في المباريات العادية أو المصنّفة أو مع الأصدقاء.',
      entryOfflineDesc: 'دخول فوري دون حساب ضد الذكاء الاصطناعي أو لاعبين على نفس الجهاز.',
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
      modeAId: 'ستة مستويات متدرجة مع مراجعة كاملة بعد المباراة',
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
      level: 'قوة الذكاء الاصطناعي',
      easy: 'سهل', normal: 'عادي', hard: 'صعب', veryhard: 'صعب جداً', extreme: 'خارق', legendary: 'أسطوري',
      colorLabel: 'لون القطع',
      colorWhite: 'الأبيض', colorBlack: 'الأسود', colorRandom: 'عشوائي',
      time: 'مدة المباراة', min: 'د', custom: 'مخصص',
      hint: 'أعداد صحيحة من 1 إلى 180 دقيقة',
      errTime: 'أدخل عدداً صحيحاً بين 1 و180',
      exit: 'خروج', resign: 'استسلام',
      navBack: 'السابق', navForward: 'التالي',
      viewPastBanner: 'وضع المشاهدة فقط — لا يمكن تحريك القطع ({cur}/{total})',
      returnLive: 'العودة للحالية',
      you: 'أنت', computer: 'الكمبيوتر', player1: 'اللاعب الأول', player2: 'اللاعب الثاني',
      white: 'الأبيض', black: 'الأسود',
      thinking: 'الكمبيوتر يفكر…',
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
      audioSection: 'إعدادات الصوت',
      sfxLabel: 'المؤثرات الصوتية',
      sfxVol: 'مستوى صوت المؤثرات',
      sfxMute: 'كتم جميع المؤثرات',
      lowTimeAlert: 'تنبيه اقتراب انتهاء الوقت',
      on: 'تشغيل', off: 'إيقاف', muted: 'مكتوم', active: 'مسموع',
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
      searchUserPh: 'ابحث باسم المستخدم…',
      searchBtn: 'بحث',
      sendFriendReq: 'إرسال طلب',
      reqSent: 'تم الإرسال',
      alreadyFriends: 'صديق بالفعل',
      noSearchResults: 'لا توجد حسابات مطابقة لهذا الاسم.',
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
      privacyNote: 'تُحفظ إعدادات اللغة والصوت محلياً على جهازك فقط. كلمات المرور ورموز الاستعادة محمية بالتشفير ولا تُخزَّن كنص صريح.',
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
      aboutDesc: 'لعبة داما 8×8 مع الملك الطائر والأسر الإجباري، ستة مستويات للذكاء الاصطناعي، أنماط لعب عبر الإنترنت ودون إنترنت، ومراجعة وتحليل خاص بالداما.',
      versionLabel: 'الإصدار',
      dateLabel: 'تاريخ الإصدار',
      copyrightLabel: '© 2026 Checkers Royale',
      rNames: { Royal: 'ملكية', Masterpiece: 'تحفة', Excellent: 'ممتازة', Solid: 'سليمة', Mistake: 'خطأ', Blunder: 'خطأ فادح', Opening: 'افتتاحية' },
      modeLabels: { ai: 'الذكاء الاصطناعي', pvp: 'لاعبان محلياً', ranked: 'مباراة مصنّفة', casual_match: 'مباراة عادية', casual: 'غرفة عامة', friend: 'مع صديق' },
      statsW: 'فوز', statsL: 'خسارة', statsD: 'تعادل', eloLbl: 'التصنيف', globalRankLbl: 'الترتيب العالمي',
      pwUpdated: 'تم تحديث كلمة المرور بنجاح.',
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
      noSearchResults: 'لم يتم العثور على مستخدمين.',
      invitePending: 'معلّقة',
      inviteExpiredMsg: 'انتهت صلاحية الدعوة.',
      showInSuggestionsLbl: 'الظهور في اقتراحات الأصدقاء',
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
      deletedUserLabel: 'مستخدم محذوف'
    },
    en: {
      entryTitle: 'How would you like to play?',
      entrySub: 'Choose Online play or start Offline immediately on this device.',
      entryOnlineDesc: 'Play real opponents in Casual, Ranked Match, or with Friends.',
      entryOfflineDesc: 'No account needed — play vs AI or Local 2-Player.',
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
      modeAI: 'vs AI',
      modeAId: 'Six difficulty levels with post-game review',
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
      level: 'AI Difficulty',
      easy: 'Easy', normal: 'Normal', hard: 'Hard', veryhard: 'Very Hard', extreme: 'Extreme', legendary: 'Legendary',
      colorLabel: 'Piece Color',
      colorWhite: 'White', colorBlack: 'Black', colorRandom: 'Random',
      time: 'Match Time', min: 'min', custom: 'Custom',
      hint: 'Whole minutes from 1 to 180',
      errTime: 'Enter a whole number between 1 and 180',
      exit: 'Exit', resign: 'Resign',
      navBack: 'Back', navForward: 'Forward',
      viewPastBanner: 'Read-only history view ({cur}/{total})',
      returnLive: 'Back to live',
      you: 'You', computer: 'Computer', player1: 'Player 1', player2: 'Player 2',
      white: 'White', black: 'Black',
      thinking: 'Computer is thinking…',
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
      language: 'Language', audioSection: 'Sound Effects',
      sfxLabel: 'Sound Effects', sfxVol: 'SFX Volume', sfxMute: 'Mute All SFX', lowTimeAlert: 'Low-time Alert',
      on: 'On', off: 'Off', muted: 'Muted', active: 'Active',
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
      addFriendBtn: 'Add Friend', searchUserPh: 'Search username…', searchBtn: 'Search',
      sendFriendReq: 'Add', reqSent: 'Sent', alreadyFriends: 'Friends',
      noSearchResults: 'No matching accounts found.',
      invitesTitle: 'Game Invites', requestsTitle: 'Incoming Requests', friendsListTitle: 'My Friends',
      noFriendsYet: "You don't have any friends yet.",
      accept: 'Accept', reject: 'Reject', remove: 'Remove', invite: 'Invite',
      online: 'Online', offline: 'Offline',
      statusRegistered: 'Registered Account', statusGuest: 'Guest Account', statusSignedOut: 'Not signed in',
      needLogin: 'Please sign in to continue.',
      needAccountFriends: 'Friends are available for registered accounts only.',
      needAccountRanked: 'Ranked Match requires a registered account.',
      privacyTitle: 'Privacy & Security',
      privacyNote: 'Language and SFX preferences are saved locally. Passwords and recovery codes are hashed securely.',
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
      aboutDesc: '8×8 checkers with flying kings, mandatory capture, six AI levels, online & offline play, and checkers-native Game Review.',
      versionLabel: 'Version', dateLabel: 'Release Date', copyrightLabel: '© 2026 Checkers Royale',
      rNames: { Royal: 'Royal', Masterpiece: 'Masterpiece', Excellent: 'Excellent', Solid: 'Solid', Mistake: 'Mistake', Blunder: 'Blunder', Opening: 'Opening' },
      modeLabels: { ai: 'AI', pvp: 'Local 2P', ranked: 'Ranked Match', casual_match: 'Casual Match', casual: 'Casual Room', friend: 'Friends' },
      statsW: 'Wins', statsL: 'Losses', statsD: 'Draws', eloLbl: 'ELO', globalRankLbl: 'Global Rank',
      pwUpdated: 'Password updated.', reqSentToast: 'Friend request sent.',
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
      noSearchResults: 'No users found.',
      invitePending: 'Pending',
      inviteExpiredMsg: 'Invitation expired.',
      showInSuggestionsLbl: 'Appear in friend suggestions',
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
      deletedUserLabel: 'Deleted User'
    },
    fr: {
      entryTitle: 'Comment voulez-vous jouer ?',
      entrySub: 'Choisissez en ligne ou hors ligne immédiatement.',
      entryOnlineDesc: 'Affrontez de vrais joueurs en amical, classé ou entre amis.',
      entryOfflineDesc: 'Sans compte — IA ou 2 joueurs en local.',
      playOnline: 'Jouer en ligne',
      playOffline: 'Jouer hors ligne',
      chooseOfflineMode: 'Choisissez un mode hors ligne',
      chooseOnlineMode: 'Choisissez un mode en ligne',
      switchToOnline: 'Passer en ligne',
      accountBtn: 'Compte & Amis',
      accountScreenTitle: 'Compte & Amis',
      friendsBtn: 'Amis',
      leaderboardBtn: 'Classement mondial',
      leaderboardSub: 'Top 100 joueurs par ELO',
      viewLeaderboard: 'Voir Top 100',
      refreshBtn: 'Actualiser',
      lbCountFmt: 'Affichage de {shown} sur {total} joueurs inscrits',
      myRankOutsideTop100: 'Votre rang (hors Top 100)',
      settings: 'Paramètres', how: 'Règles du jeu', about: 'À propos',
      back: 'Retour', close: 'Fermer', startGameBtn: 'Commencer',
      modeAI: 'Contre l’IA', modeAId: 'Six niveaux avec analyse après la partie',
      modePvP: 'Deux joueurs (local)', modePvPd: 'Jeu local sans compte',
      modeCasualMatch: 'Partie amicale', modeCasualMatchd: 'Matchmaking auto contre un joueur réel',
      modeRanked: 'Partie classée', modeRankedd: 'Compétitif · 10 min · ELO et classement mondial',
      modeCasualRooms: 'Salons amicaux', modeCasualRoomsd: 'Créer un salon public ou rejoindre',
      modeFriend: 'Jouer avec des amis', modeFriendd: 'Inviter un ami directement',
      level: 'Niveau IA',
      easy: 'Facile', normal: 'Normal', hard: 'Difficile', veryhard: 'Très difficile', extreme: 'Extrême', legendary: 'Légendaire',
      colorLabel: 'Couleur', colorWhite: 'Blanc', colorBlack: 'Noir', colorRandom: 'Aléatoire',
      time: 'Durée', min: 'min', custom: 'Perso',
      hint: 'Minutes entières de 1 à 180', errTime: 'Entrez un entier entre 1 et 180',
      exit: 'Quitter', resign: 'Abandonner',
      navBack: 'Précédent', navForward: 'Suivant',
      viewPastBanner: 'Lecture seule ({cur}/{total})', returnLive: 'Retour au direct',
      you: 'Vous', computer: 'Ordinateur', player1: 'Joueur 1', player2: 'Joueur 2',
      white: 'Blanc', black: 'Noir',
      thinking: 'L’ordinateur réfléchit…', continueCapture: 'Continuez la rafle',
      yourTurn: 'À vous ({side})', oppTurn: 'Tour adverse ({side})', pvpTurn: 'Aux {side}',
      winTitle: 'Les {side} gagnent !', drawTitle: 'Match nul !',
      guardTitle: 'Erreur d’état du plateau', guardSub: 'La partie a été arrêtée.',
      timeOutMsg: 'Temps écoulé — victoire de l’adversaire au temps',
      drawRep: 'Nulle par triple répétition.', draw80: 'Nulle après 80 demi-coups.',
      winNormal: 'La partie est terminée.', resignSub: 'Abandon.',
      newGame: 'Nouvelle partie', reviewGame: 'Analyser', reviewTitle: 'Analyse', backToMenu: 'Menu',
      xTitle: 'Quitter la partie ?', xText: 'Les pendules sont en pause. Quitter mettra fin à la partie.',
      xLeave: 'Quitter', xStay: 'Continuer',
      language: 'Langue', audioSection: 'Effets sonores',
      sfxLabel: 'Effets sonores', sfxVol: 'Volume', sfxMute: 'Tout couper', lowTimeAlert: 'Alerte temps faible',
      on: 'Activé', off: 'Désactivé', muted: 'Muet', active: 'Actif',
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
      addFriendBtn: 'Ajouter', searchUserPh: 'Rechercher…', searchBtn: 'Chercher',
      sendFriendReq: 'Ajouter', reqSent: 'Envoyée', alreadyFriends: 'Amis',
      noSearchResults: 'Aucun compte trouvé.',
      invitesTitle: 'Invitations', requestsTitle: 'Demandes', friendsListTitle: 'Mes amis',
      noFriendsYet: "Vous n'avez pas encore d'amis.",
      accept: 'Accepter', reject: 'Refuser', remove: 'Retirer', invite: 'Inviter',
      online: 'En ligne', offline: 'Hors ligne',
      statusRegistered: 'Compte enregistré', statusGuest: 'Invité', statusSignedOut: 'Non connecté',
      needLogin: 'Connectez-vous pour continuer.',
      needAccountFriends: 'Les amis nécessitent un compte enregistré.',
      needAccountRanked: 'Ranked Match exige un compte enregistré.',
      privacyTitle: 'Confidentialité',
      privacyNote: 'Vos préférences sont stockées localement. Mots de passe chiffrés.',
      analyzing: 'Analyse : {done}/{total}', analysisDone: 'Analyse terminée ({total} coups)',
      startPos: 'Position initiale', bestWas: 'Meilleur', played: 'Joué', movesWord: 'coups',
      oppDisconn: 'Adversaire déconnecté — 60s pour revenir.',
      wsDisconn: 'Déconnecté — reconnexion…', wsReconn: 'Reconnecté au serveur.',
      sessionRevoked: 'Session expirée. Veuillez vous reconnecter.',
      inviteReceivedMsg: 'Invitation de {name}', friendAcceptedMsg: '{name} a accepté votre demande',
      inviteDeclinedMsg: 'Invitation refusée.', roomJoinedMsg: 'Adversaire rejoint — partie lancée !',
      matchFoundMsg: 'Adversaire trouvé — partie lancée !', inviteSentMsg: 'Invitation envoyée.',
      aboutDesc: 'Dames 8×8 avec dames volantes, prise obligatoire, six niveaux IA et analyse dédiée.',
      versionLabel: 'Version', dateLabel: 'Date', copyrightLabel: '© 2026 Checkers Royale',
      rNames: { Royal: 'Royale', Masterpiece: 'Chef-d’œuvre', Excellent: 'Excellent', Solid: 'Solide', Mistake: 'Erreur', Blunder: 'Gaffe', Opening: 'Ouverture' },
      modeLabels: { ai: 'IA', pvp: 'Local 2J', ranked: 'Partie classée', casual_match: 'Partie amicale', casual: 'Salon public', friend: 'Amis' },
      statsW: 'Victoires', statsL: 'Défaites', statsD: 'Nulles', eloLbl: 'ELO', globalRankLbl: 'Rang mondial',
      pwUpdated: 'Mot de passe mis à jour.', reqSentToast: 'Demande envoyée.',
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
      noSearchResults: 'Aucun utilisateur trouvé.',
      invitePending: 'En attente',
      inviteExpiredMsg: 'Invitation expirée.',
      showInSuggestionsLbl: 'Apparaître dans les suggestions',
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
      deletedUserLabel: 'Utilisateur supprimé'
    }
  };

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
    'Invalid move.': 'نقلة غير مسموحة.'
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
    'Time expired': 'Temps écoulé.'
  };

  function trErr(msg) {
    if (!msg) return t('genericErr');
    if (prefs.lang === 'ar' && ERR_MAP_AR[msg]) return ERR_MAP_AR[msg];
    if (prefs.lang === 'fr' && ERR_MAP_FR[msg]) return ERR_MAP_FR[msg];
    return msg;
  }

  const sideName = s => s === 1 ? t('white') : t('black');
  const validCustom = v => /^\d+$/.test(v) && +v >= 1 && +v <= 180;
  const chosenMinutes = () => prefs.time === 'custom' ? (validCustom(prefs.customMin) ? parseInt(prefs.customMin, 10) : null) : parseInt(prefs.time, 10);

  let toastTimer = null;
  function toast(msg, playNotify = false) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    if (playNotify) AU.play('notify');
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

  function playEndSound(winner, reason) {
    if (reason === 'time') return AU.play('timeout');
    if (reason === 'resign') return AU.play('resign');
    if (winner === 0) return AU.play('draw');
    if (G.mode === 'pvp') return AU.play('win');
    return AU.play(winner === G.mySide ? 'win' : 'loss');
  }

  // ---------- Game State ----------
  const G = {
    isOnline: false,
    onlineMatchId: null,
    onlineMoveNumber: 0,
    mySide: 1,
    mode: 'ai',
    difficulty: 'legendary',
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
    clock: { limit: 600000, rem: [600000, 600000], active: 0, last: 0, paused: false, live: false, timer: null },
    guardLog: [],
    viewIndex: null,
    reviewOpen: false,
    reviewIndex: 0,
    analysisToken: 0,
    analyses: [],
    analysisSummary: null,
    analysisDone: false,
    analysisCache: new Map(),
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

  function setNavIndex(idx) {
    const total = G.history.length;
    const clamped = Math.max(0, Math.min(total, idx));
    if (G.reviewOpen) {
      G.reviewIndex = clamped;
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
    playEndSound(G.winner, 'time');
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
    lastLowWarnSec = -1;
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
      if (isRun && ms < 20_000 && ms > 0) {
        const sec = Math.ceil(ms / 1000);
        if (sec !== lastLowWarnSec) {
          lastLowWarnSec = sec;
          if (sec <= 10) AU.play('lowtime');
        }
      }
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

    clockReset(minutes);
    document.body.dataset.view = 'game';
    document.body.dataset.sticky = '0';
    AU.play('match_start');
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
    AU.play('illegal');
    renderGame();
  }

  function choosePiece(r, c) {
    if (isViewingPast()) return;
    if (!G.board[r][c] || E.side(G.board[r][c]) !== G.turn) return;
    const options = G.legalMoves.filter(m => m.from[0] === r && m.from[1] === c);
    if (options.length) {
      G.selected = { r, c };
      G.activeMoves = options;
      G.stepIndex = 0;
      AU.play('select');
      renderBoard();
    } else {
      AU.play('illegal');
    }
  }

  function onBoardCell(r, c) {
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
        AU.play('illegal');
        return;
      }
      if (p && E.side(p) === G.turn) {
        choosePiece(r, c);
        return;
      }
      G.selected = null;
      G.activeMoves = [];
      AU.play('illegal');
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

    if (promoted) AU.play('promote');
    else if (didCapture) {
      if (capStepIdx > 0 || G.activeMoves.some(m => m.path.length > G.stepIndex)) {
        AU.play('capture_multi', { step: capStepIdx });
      } else {
        AU.play('capture');
      }
    } else AU.play(Math.abs(p) === 2 ? 'king_move' : 'move');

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
      playEndSound(term.winner, term.reason);
      renderGame();
      startPostGameAnalysis();
      return;
    }
    G.legalMoves = term.legalMoves;
    clockSwitch();
    renderGame();
    if (G.mode === 'ai' && G.turn !== G.mySide) startAI();
  }

  function playCaptureSequenceSound(count, promoted, isKing) {
    if (count <= 0) {
      AU.play(promoted ? 'promote' : (isKing ? 'king_move' : 'move'));
      return;
    }
    const plays = Math.min(count, 4);
    for (let i = 0; i < plays; i++) {
      setTimeout(() => {
        if (i === plays - 1 && promoted) AU.play('promote');
        else AU.play(count > 1 ? 'capture_multi' : 'capture', { step: i });
      }, i * 125);
    }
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
        playEndSound(G.winner, 'no_moves');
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

      playCaptureSequenceSound(m.captures.length, m.promote, Math.abs(mover) === 2);

      G.turn = -aiSide;
      afterLocalTurn();
    }, 60);
  }

  // ---------- Stylized 3D Concentric-Ring Checkers Piece (Shared-defs SVG) ----------
  function pieceSvg(isWhite, isKing) {
    const p = isWhite ? 'crPw' : 'crPb';
    const outerStroke = isWhite ? '#8D8474' : '#0B0C0E';
    const bottomChamfer = isWhite ? 'rgba(255,252,244,0.38)' : 'rgba(255,255,255,0.12)';
    const rimHi = isWhite ? 'rgba(255,255,255,0.86)' : 'rgba(225,229,235,0.38)';
    const ringHi = isWhite ? 'rgba(255,253,248,0.78)' : 'rgba(220,224,230,0.30)';
    const centerHi = isWhite ? 'rgba(255,255,255,0.72)' : 'rgba(220,224,230,0.24)';
    const bevelEdge = isWhite ? 'rgba(130,122,108,0.36)' : 'rgba(10,11,13,0.58)';
    const grooveDeep = isWhite ? 'rgba(106,99,88,0.68)' : 'rgba(7,8,10,0.82)';
    const grooveHi = isWhite ? 'rgba(255,253,248,0.72)' : 'rgba(185,190,198,0.32)';
    const stepShadow = isWhite ? 'rgba(128,120,106,0.42)' : 'rgba(8,9,11,0.62)';
    const centerEdge = isWhite ? 'rgba(138,130,116,0.30)' : 'rgba(12,13,15,0.52)';
    const crownStroke = isWhite ? '#6E4E11' : '#2C1E05';

    // Regular pieces have NO crown, NO symbol, NO letter; kings preserve refined gold crown on top of center disc.
    const crownMarkup = isKing
      ? `<g class="crown-layer">
          <ellipse cx="50" cy="44.8" rx="18.2" ry="14.4" fill="none" stroke="rgba(217,173,69,0.58)" stroke-width="1.2"/>
          <path d="M33.5 53.5 L31.2 37.2 L40.8 43.8 L50 30.8 L59.2 43.8 L68.8 37.2 L66.5 53.5 Z" fill="url(#crCrownGrad)" stroke="${crownStroke}" stroke-width="1.75" stroke-linejoin="round"/>
          <rect x="33.5" y="52.4" width="33" height="4.4" rx="1.5" fill="url(#crCrownGrad)" stroke="${crownStroke}" stroke-width="1.45"/>
          <circle cx="50" cy="29.5" r="2.0" fill="#F6DC88" stroke="${crownStroke}" stroke-width="1.05"/>
          <circle cx="30.8" cy="36.0" r="1.65" fill="#F0D075" stroke="${crownStroke}" stroke-width="0.95"/>
          <circle cx="69.2" cy="36.0" r="1.65" fill="#F0D075" stroke="${crownStroke}" stroke-width="0.95"/>
        </g>`
      : '';

    return `<svg class="piece-svg" viewBox="0 0 100 100" aria-hidden="true">
      <ellipse cx="50" cy="59.2" rx="44.5" ry="35.8" fill="url(#crShGrad)"/>
      <path d="M8,45.2 L8,52.8 A42,33.6 0 0 0 92,52.8 L92,45.2 Z" fill="url(#${p}Skirt)" stroke="${outerStroke}" stroke-width="1.35" stroke-linejoin="round"/>
      <path d="M10.2,61.3 A41.2,32.8 0 0 0 89.8,61.3" fill="none" stroke="${bottomChamfer}" stroke-width="1.15" stroke-linecap="round"/>
      <ellipse cx="50" cy="45.2" rx="42" ry="33.6" fill="url(#${p}Rim)" stroke="${outerStroke}" stroke-width="1.35"/>
      <path d="M11.5,34.0 A41.0,32.7 0 0 1 79.0,22.1" fill="none" stroke="${rimHi}" stroke-width="1.55" stroke-linecap="round"/>
      <ellipse cx="50" cy="45.2" rx="37.4" ry="29.9" fill="url(#${p}OuterRing)" stroke="${bevelEdge}" stroke-width="0.9"/>
      <ellipse cx="50" cy="45.4" rx="31.2" ry="24.9" fill="url(#${p}GrooveOuter)"/>
      <path d="M19.9,47.5 A30.2,24.0 0 0 1 74.7,31.6" fill="none" stroke="${grooveDeep}" stroke-width="1.9" stroke-linecap="round"/>
      <path d="M22.6,55.5 A30.2,24.0 0 0 0 77.4,55.5" fill="none" stroke="${grooveHi}" stroke-width="1.15" stroke-linecap="round"/>
      <ellipse cx="50" cy="46.2" rx="27.2" ry="21.7" fill="${stepShadow}"/>
      <ellipse cx="50" cy="44.9" rx="27.2" ry="21.7" fill="url(#${p}InnerRing)" stroke="${bevelEdge}" stroke-width="0.9"/>
      <path d="M25.1,38.5 A26.2,20.8 0 0 1 69.5,31.0" fill="none" stroke="${ringHi}" stroke-width="1.25" stroke-linecap="round"/>
      <ellipse cx="50" cy="45.2" rx="21.2" ry="16.9" fill="url(#${p}GrooveInner)"/>
      <path d="M29.8,45.8 A20.2,16.0 0 0 1 65.9,35.3" fill="none" stroke="${grooveDeep}" stroke-width="1.5" stroke-linecap="round"/>
      <ellipse cx="50" cy="45.9" rx="19.1" ry="15.2" fill="${stepShadow}"/>
      <ellipse cx="50" cy="44.7" rx="19.1" ry="15.2" fill="url(#${p}Center)" stroke="${centerEdge}" stroke-width="0.85"/>
      <path d="M33.9,38.7 A17.8,14.1 0 0 1 63.2,35.3" fill="none" stroke="${centerHi}" stroke-width="1.2" stroke-linecap="round"/>
      ${crownMarkup}
    </svg>`;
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

  function renderBoard() {
    let displayBoard = G.board;
    let displayLast = G.lastMove;
    let reviewRating = null;
    const readOnlyView = isViewingPast();

    if (readOnlyView) {
      const idx = currentNavIndex();
      if (idx === 0) {
        displayBoard = G.history.length ? G.history[0].boardBefore : E.initialBoard();
        displayLast = null;
      } else {
        const rec = G.history[idx - 1];
        displayBoard = rec.boardAfter;
        displayLast = { from: rec.from, to: rec.path[rec.path.length - 1] };
        if (G.reviewOpen && G.gameOver) reviewRating = G.analyses[idx - 1] || null;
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

        if (!readOnlyView && G.selected && G.selected.r === r && G.selected.c === c) {
          cell.classList.add('selected');
        }
        if (displayLast && ((displayLast.from[0] === r && displayLast.from[1] === c) || (displayLast.to[0] === r && displayLast.to[1] === c))) {
          cell.classList.add('last');
        }
        if (reviewRating && reviewRating.dest[0] === r && reviewRating.dest[1] === c) {
          cell.classList.add('rv-tint');
          cell.style.setProperty('--rv-sq', reviewRating.squareBg);
        }

        const p = displayBoard[r][c];
        if (p) {
          const isKing = Math.abs(p) === 2;
          const isDest = !readOnlyView && displayLast && displayLast.to[0] === r && displayLast.to[1] === c;
          const piece = document.createElement('span');
          piece.className = 'piece ' + (p > 0 ? 'white' : 'black') + (isKing ? ' king' : '') + (isDest ? (isKing && G.history.length && G.history[G.history.length - 1].promote ? ' anim-promote' : ' anim-move') : '');
          piece.innerHTML = pieceSvg(p > 0, isKing);
          cell.appendChild(piece);
        }

        if (!readOnlyView && G.selected && G.activeMoves.some(m => m.path[G.stepIndex] && m.path[G.stepIndex][0] === r && m.path[G.stepIndex][1] === c)) {
          const isCap = G.activeMoves.some(m => m.path[G.stepIndex] && m.path[G.stepIndex][0] === r && m.path[G.stepIndex][1] === c && m.captures.length);
          const hint = document.createElement('span');
          hint.className = 'hint' + (isCap ? ' capture' : '');
          cell.appendChild(hint);
        }

        if (reviewRating && reviewRating.dest[0] === r && reviewRating.dest[1] === c) {
          const badge = document.createElement('span');
          badge.className = 'rv-badge';
          badge.style.background = reviewRating.badgeBg;
          badge.style.color = reviewRating.badgeText;
          badge.textContent = reviewRating.symbol;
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
  }

  function renderGame() {
    const topSide = G.flipped ? 1 : -1;
    const botSide = G.flipped ? -1 : 1;

    $('exitBtn').textContent = t('exit');
    $('resignBtn').textContent = t('resign');
    $('openReviewBtn').textContent = t('reviewGame');
    $('modeBadge').textContent = (t('modeLabels') && t('modeLabels')[G.mode]) || G.mode;

    $('topAv').className = topSide === 1 ? 'w' : 'b';
    $('botAv').className = botSide === 1 ? 'w' : 'b';
    $('topName').textContent = topSide === 1 ? G.whiteName : G.blackName;
    $('botName').textContent = botSide === 1 ? G.whiteName : G.blackName;

    $('topPlayer').classList.toggle('active', !G.gameOver && G.turn === topSide);
    $('botPlayer').classList.toggle('active', !G.gameOver && G.turn === botSide);

    const tray = (id, count, cls) => {
      const e = $(id);
      e.replaceChildren();
      for (let i = 0; i < Math.min(count, 12); i++) {
        const d = document.createElement('i');
        d.className = cls;
        e.appendChild(d);
      }
    };
    const wCap = G.captured.blackLost;
    const bCap = G.captured.whiteLost;
    tray('topTray', topSide === 1 ? wCap : bCap, topSide === 1 ? 'b' : 'w');
    tray('botTray', botSide === 1 ? wCap : bCap, botSide === 1 ? 'b' : 'w');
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
    $('openReviewBtn').hidden = !G.gameOver || G.reviewOpen;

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
    }

    $('xTitle').textContent = t('xTitle');
    $('xText').textContent = t('xText');
    $('xLeave').textContent = t('xLeave');
    $('xStay').textContent = t('xStay');

    paintClocks();
    renderNavStrip();
    renderBoard();
    if (G.reviewOpen) renderReviewPanel();
  }

  // ---------- Game Review ----------
  function startPostGameAnalysis() {
    if (!G.history.length) return;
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
        if (G.reviewOpen) renderReviewPanel();
      },
      (all, summary) => {
        if (tok !== G.analysisToken) return;
        G.analyses = all;
        G.analysisSummary = summary;
        G.analysisDone = true;
        if (G.reviewOpen) {
          renderReviewPanel();
          renderBoard();
        }
      }
    );
  }

  function openReview() {
    if (!G.gameOver) return;
    AU.play('menu_open');
    G.reviewOpen = true;
    // Always open at the FINAL recorded position of the match (never move 0!)
    G.reviewIndex = G.history.length;
    G.viewIndex = null;
    G.selected = null;
    G.activeMoves = [];
    document.body.classList.add('review-open');
    if (!G.analysisDone && !G.analyses.some(Boolean)) startPostGameAnalysis();
    renderGame();
  }

  function closeReview(silent = false) {
    if (!silent && G.reviewOpen) AU.play('modal_close');
    G.reviewOpen = false;
    G.viewIndex = null;
    document.body.classList.remove('review-open');
    if (!silent) renderGame();
  }

  function showRatingDetail(a) {
    if (!a) return;
    AU.play('menu_open');
    const isOp = a.rating === 'Opening';
    const title = (t('rNames')[a.rating] || a.rating) + ' ' + a.symbol;
    $('rmTitle').textContent = title;
    $('rmTitle').style.color = a.badgeBg === '#b45309' ? '#fde047' : (isOp ? '#d1d5db' : a.badgeBg);
    $('rmReason').textContent = A.reasonText(a.rating, isOp, a.reasonKey || {}, prefs.lang);
    $('rmMeta').textContent = isOp
      ? `${t('played')}: ${a.playedNotation}`
      : `${t('played')}: ${a.playedNotation}  |  ${t('bestWas')}: ${a.bestNotation}`;
    $('ratingModal').classList.add('show');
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
    $('rvResultTitle').textContent = endTitle;
    $('rvResultSub').textContent = endSub;

    $('rvFirst').disabled = G.reviewIndex <= 0;
    $('rvBack').disabled = G.reviewIndex <= 0;
    $('rvFwd').disabled = G.reviewIndex >= total;
    $('rvLast').disabled = G.reviewIndex >= total;

    const sum = G.analysisSummary || A.summarizeAnalyses(G.analyses.filter(Boolean));
    const sumBox = $('rvSummary');
    sumBox.replaceChildren();
    A.RATING_ORDER.forEach(k => {
      const r = A.RATINGS[k];
      const item = document.createElement('div');
      item.className = 'rv-sum-item';
      const left = document.createElement('span');
      left.style.display = 'flex';
      left.style.alignItems = 'center';
      left.style.gap = '5px';
      const dot = document.createElement('span');
      dot.className = 'rv-sum-dot';
      dot.style.background = r.badgeBg;
      dot.textContent = r.symbol;
      const lbl = document.createElement('span');
      lbl.textContent = t('rNames')[k];
      left.append(dot, lbl);
      const val = document.createElement('strong');
      val.textContent = sum.total[k] || 0;
      item.append(left, val);
      sumBox.appendChild(item);
    });

    const rBox = $('rvReason');
    rBox.replaceChildren();
    if (G.reviewIndex === 0) {
      rBox.textContent = t('startPos');
    } else {
      const a = G.analyses[G.reviewIndex - 1];
      const rec = G.history[G.reviewIndex - 1];
      const b = document.createElement('b');
      if (a) {
        const isOp = a.rating === 'Opening';
        b.textContent = `${rec.notation} — ${t('rNames')[a.rating]} ${a.symbol}`;
        const p = document.createElement('span');
        p.textContent = A.reasonText(a.rating, isOp, a.reasonKey || {}, prefs.lang);
        rBox.append(b, p);
      } else {
        b.textContent = rec.notation;
        rBox.appendChild(b);
      }
    }

    const mBox = $('rvMoves');
    mBox.replaceChildren();
    let activeBtn = null;
    G.history.forEach((rec, i) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      const isActive = G.reviewIndex === i + 1;
      btn.className = 'rv-mv' + (isActive ? ' active' : '');
      const num = document.createElement('span');
      num.className = 'num';
      num.textContent = (i + 1) + '.';
      const not = document.createElement('span');
      not.className = 'not';
      not.textContent = (rec.turn === 1 ? '○ ' : '● ') + rec.notation;
      const tags = document.createElement('span');
      tags.className = 'tags';
      const a = G.analyses[i];
      if (a) {
        // Exclusive single badge: Opening ◇ alone OR one of the 6 quality ratings alone
        const badge = document.createElement('span');
        badge.className = 'rv-sum-dot';
        badge.style.background = a.badgeBg;
        badge.style.color = a.badgeText;
        badge.textContent = a.symbol;
        tags.appendChild(badge);
      }
      btn.append(num, not, tags);
      btn.onclick = () => {
        AU.play('click');
        setNavIndex(i + 1);
      };
      mBox.appendChild(btn);
      if (isActive) activeBtn = btn;
    });
    if (activeBtn && typeof activeBtn.scrollIntoView === 'function') {
      activeBtn.scrollIntoView({ block: 'nearest' });
    }
  }

  // ---------- REST + WebSocket Online Client ----------
  async function api(path, opts = {}) {
    const headers = Object.assign({ 'Content-Type': 'application/json' }, opts.headers || {});
    if (authToken) headers.Authorization = 'Bearer ' + authToken;
    const res = await fetch(API_BASE + path, {
      method: opts.method || 'GET',
      headers,
      credentials: 'same-origin',
      body: opts.body ? JSON.stringify(opts.body) : undefined
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && data.code === 'SESSION_REVOKED') {
      saveSecureToken(null);
      currentUser = null;
      paintAccountFab();
      toast(t('sessionRevoked'), true);
    }
    if (!res.ok) throw new Error(trErr(data.error) || t('genericErr'));
    return data;
  }

  function wsUrl() {
    if (API_BASE) return API_BASE.replace(/^http/, 'ws') + '/ws';
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${location.host}/ws`;
  }

  function connectWS() {
    if (!currentUser && !authToken) return;
    if (ws && (ws.readyState === 0 || ws.readyState === 1)) return;
    try { ws = new WebSocket(wsUrl()); } catch (_e) { return; }
    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'auth', token: authToken || '' }));
    };
    ws.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      handleWSMessage(msg);
    };
    ws.onclose = () => {
      ws = null;
      wsAuthed = false;
      paintConnBadges();
      if (G.isOnline && !G.gameOver && !wasWsDisconnected) {
        wasWsDisconnected = true;
        AU.play('disconnect');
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
        currentUser = msg.user;
        inRankedQueue = !!msg.inQueue;
        inCasualQueue = !!msg.inCasualQueue;
        seekingRoom = !!msg.seekingRoom;
        if (wasWsDisconnected) {
          wasWsDisconnected = false;
          AU.play('reconnect');
          toast(t('wsReconn'));
        }
        paintConnBadges();
        paintAccountFab();
        updateOnlineSubScreens();
        if (msg.activeMatch && msg.activeMatch.status === 'active') syncOnlineMatch(msg.activeMatch);
        break;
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
        AU.play('illegal');
        toast(trErr(msg.error));
        if (msg.match) syncOnlineMatch(msg.match);
        break;
      case 'casual_queue:status':
        inCasualQueue = msg.status === 'queued';
        updateCasualMatchUI();
        break;
      case 'casual_queue:error':
        AU.play('illegal');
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
          AU.play('room_join');
          toast(t('roomJoinedMsg'));
        } else if (wasQueued) {
          AU.play('match_found');
          toast(t('matchFoundMsg'));
        } else {
          AU.play('match_start');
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
          playCaptureSequenceSound((lm.captures || []).length, !!lm.promote, Math.abs(movedPc) === 2);
        }
        syncOnlineMatch(msg.match);
        break;
      case 'move:rejected':
        AU.play('illegal');
        toast(t('moveRejected'));
        if (msg.match) syncOnlineMatch(msg.match);
        break;
      case 'match:opponent_disconnected':
        AU.play('disconnect');
        toast(t('oppDisconn'));
        break;
      case 'match:finished':
        G.viewIndex = null;
        syncOnlineMatch(msg.match);
        if (G.gameOver) {
          playEndSound(G.winner, G.endReason);
          startPostGameAnalysis();
          refreshMe();
        }
        break;
      case 'friend:presence':
        if (currentScreenId() === 's-account') loadFriends();
        if (currentScreenId() === 's-play-friends') loadPlayFriendsScreen();
        if (currentScreenId() === 's-add-friends') {
          loadSuggestions();
          if ($('friendSearchInput').value.trim().length >= 2) runFriendSearch(true);
        }
        break;
      case 'friend:request':
        AU.play('invite');
        if (currentScreenId() === 's-account') loadFriends();
        if (currentScreenId() === 's-add-friends') {
          loadSuggestions();
          if ($('friendSearchInput').value.trim().length >= 2) runFriendSearch(true);
        }
        break;
      case 'friend:accepted':
        AU.play('friend_accept');
        if (msg.user && msg.user.username) toast(t('friendAcceptedMsg', { name: msg.user.username }));
        if (currentScreenId() === 's-account') loadFriends();
        if (currentScreenId() === 's-play-friends') loadPlayFriendsScreen();
        if (currentScreenId() === 's-add-friends') {
          loadSuggestions();
          if ($('friendSearchInput').value.trim().length >= 2) runFriendSearch(true);
        }
        break;
      case 'friend:declined':
      case 'friends:updated':
        if (currentScreenId() === 's-account') loadFriends();
        if (currentScreenId() === 's-play-friends') loadPlayFriendsScreen();
        if (currentScreenId() === 's-add-friends') {
          loadSuggestions();
          if ($('friendSearchInput').value.trim().length >= 2) runFriendSearch(true);
        }
        break;
      case 'invite:received':
        AU.play('invite');
        toast(t('inviteReceivedMsg', { name: msg.invite.fromUsername }));
        if (currentScreenId() === 's-account') loadFriends();
        if (currentScreenId() === 's-play-friends') loadPlayFriendsScreen();
        break;
      case 'invite:declined':
        AU.play('modal_close');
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

    const isNewMatch = G.onlineMatchId !== m.id;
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
    G.whiteName = m.whiteName || t('white');
    G.blackName = m.blackName || t('black');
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

    document.body.dataset.view = 'game';
    document.body.dataset.sticky = '0';
    renderGame();
  }

  function sendOnlineMove(fullMove) {
    if (!ws || ws.readyState !== 1) {
      AU.play('disconnect');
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
      fab.setAttribute('aria-label', currentUser.username);
    } else {
      dot.hidden = false;
      dot.className = 'account-dot';
      fab.className = 'account-fab signed-in';
      fab.setAttribute('aria-label', `${currentUser.username} · ${currentUser.elo}`);
    }
  }

  function showAuthMode(mode) {
    $('authFormLogin').style.display = mode === 'login' ? 'flex' : 'none';
    $('authFormReg').style.display = mode === 'register' ? 'flex' : 'none';
    $('authFormRec').style.display = mode === 'recover' ? 'flex' : 'none';
    $('authMsg').textContent = '';
    $('authMsg').className = 'm-sub';
  }

  function showScreen(id, opts = {}) {
    if (opts.back) AU.play('back');
    else AU.play('menu_open');

    // Enforce mandatory one-time placement screen for newly registered accounts BEFORE entering the app
    if (currentUser && !currentUser.isGuest && currentUser.needsPlacement && !pendingRecovery && id !== 's-placement') {
      id = 's-placement';
      opts = {};
    }

    // Require login/guest session before entering Online screens (except Account itself)
    if (['s-online', 's-casual-match', 's-casual-rooms', 's-casual-room-create', 's-casual-room-join', 's-play-friends'].includes(id) && !currentUser) {
      afterAuthGoTo = id;
      id = 's-account';
      opts = Object.assign({}, opts, { forceAuthForm: 'login' });
    }

    if (opts.forceAuthForm) accountForceForm = opts.forceAuthForm;
    else if (id === 's-account') accountForceForm = null;

    if (!opts.back) {
      const cur = currentScreenId();
      if (id === 's-main' || id === 's-placement') {
        navStack = [id];
      } else if (cur !== id) {
        if (navStack[navStack.length - 1] !== cur) navStack.push(cur);
        if (navStack[navStack.length - 1] !== id) navStack.push(id);
      }
    }

    document.querySelectorAll('.m-screen').forEach(s => s.classList.toggle('show', s.id === id));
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
      if (opts.returnTo) addFriendsReturnTo = opts.returnTo;
      paintAddFriendsScreen();
    } else if (id === 's-casual-rooms') updateCasualRoomsUI();
    else if (id === 's-casual-room-create') updateCasualRoomsUI();
    else if (id === 's-casual-room-join') {
      paintConnBadges();
      updateCasualRoomsUI();
      if (!opts.back) startAutoJoinRoomDirect();
    } else if (id === 's-account') {
      paintAccountScreen();
    } else if (id === 's-settings') { paintAudioSettings(); paintAccountMgmt(); }
    else if (id === 's-how') renderHowTo();
    else if (id === 's-about') renderAbout();
  }

  function goBack() {
    const cur = currentScreenId();
    // Placement screen cannot be bypassed via Back
    if (cur === 's-placement') return true;
    if (cur === 's-add-friends') {
      showScreen(addFriendsReturnTo || 's-account', { back: true });
      return true;
    }
    if (navStack.length > 1) {
      navStack.pop();
      let target = navStack[navStack.length - 1] || 's-main';
      if (target === cur) target = 's-main';
      if (['s-online', 's-casual-match', 's-casual-rooms', 's-casual-room-create', 's-casual-room-join', 's-play-friends'].includes(target) && !currentUser) target = 's-main';
      showScreen(target, { back: true });
      return true;
    }
    if (cur !== 's-main') {
      showScreen('s-main', { back: true });
      return true;
    }
    return false;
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
    paintAudioSettings();
    document.querySelectorAll('#langChips .m-chip').forEach(b => b.classList.toggle('on', b.dataset.l === prefs.lang));
    if (currentScreenId() === 's-how') renderHowTo();
    if (currentScreenId() === 's-about') renderAbout();
    if (currentScreenId() === 's-account') paintAccountScreen();
    if (currentScreenId() === 's-placement') renderPlacementScreen();
    if (currentScreenId() === 's-play-friends') loadPlayFriendsScreen();
    if (currentScreenId() === 's-add-friends') paintAddFriendsScreen();
    if (currentScreenId() === 's-ranked') updateRankedScreenUI();
    if (currentScreenId() === 's-leaderboard') loadLeaderboardScreen();
    if (document.body.dataset.view === 'game') renderGame();
  }

  function paintLvlChips() {
    const box = $('lvlChips');
    box.replaceChildren();
    LEVEL_KEYS.forEach(k => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'm-chip' + (prefs.level === k ? ' on' : '');
      b.textContent = t(k);
      b.onclick = () => {
        AU.play('click');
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
    box.replaceChildren();
    TIMES.forEach(v => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'm-chip' + (prefs.time === v ? ' on' : '');
      b.textContent = v === 'custom' ? t('custom') : `${v} ${t('min')}`;
      b.onclick = () => {
        AU.play('click');
        prefs.time = v;
        savePrefs();
        paintTimeChips('off');
        paintTimeChips('cr');
      };
      box.appendChild(b);
    });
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
    list.replaceChildren();
    try {
      const data = await api('/api/history');
      const ranked = (data.matches || []).filter(m => m.mode === 'ranked');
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
    try {
      const data = await api(`/api/profile/${encodeURIComponent(username)}`);
      const p = data.profile;
      if (!p) return;
      AU.play('menu_open');
      $('ppAvatar').textContent = p.username.slice(0, 1).toUpperCase();
      $('ppName').textContent = p.username;
      $('ppStatus').textContent = p.online ? t('online') : t('offline');
      $('ppElo').textContent = p.elo;
      $('ppRank').textContent = p.rank ? `#${p.rank}` : '#-';
      const wdl = $('ppWdlGrid');
      wdl.replaceChildren();
      [[t('statsW'), p.wins], [t('statsL'), p.losses], [t('statsD'), p.draws]].forEach(([lbl, val]) => {
        const d = document.createElement('div');
        d.className = 'stat-tile';
        const s = document.createElement('strong'); s.textContent = val;
        const sp = document.createElement('span'); sp.textContent = lbl;
        d.append(s, sp);
        wdl.appendChild(d);
      });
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

    const av = document.createElement('span');
    av.className = 'lb-avatar';
    av.textContent = r.username.slice(0, 1).toUpperCase();

    const info = document.createElement('span');
    info.className = 'lb-info';
    const nm = document.createElement('span');
    nm.className = 'lb-name';
    const dot = document.createElement('span');
    dot.className = r.online ? 'dot-on' : 'dot-off';
    nm.append(dot, document.createTextNode(r.username));
    const sm = document.createElement('span');
    sm.className = 'lb-sub';
    sm.textContent = `${t('statsW')} ${r.wins} · ${t('statsL')} ${r.losses} · ${t('statsD')} ${r.draws}`;
    info.append(nm, sm);

    const elo = document.createElement('strong');
    elo.className = 'lb-elo';
    elo.textContent = r.elo;

    btn.append(rk, av, info, elo);
    btn.onclick = () => openPlayerProfileModal(r.username);
    return btn;
  }

  async function loadLeaderboardScreen() {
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
      const nm = document.createElement('div');
      nm.className = 'nm';
      const wName = m.white_name === 'Deleted User' ? t('deletedUserLabel') : (m.white_name || '?');
      const bName = m.black_name === 'Deleted User' ? t('deletedUserLabel') : (m.black_name || '?');
      nm.textContent = `${wName} — ${bName}`;
      const sm = document.createElement('div');
      sm.className = 'sm';
      const myD = m.white_id === currentUser.id ? m.white_elo_delta : m.black_elo_delta;
      const modeLbl = (t('modeLabels') && t('modeLabels')[m.mode]) || m.mode;
      sm.textContent = `${modeLbl} · ${m.move_number} ${t('movesWord')}` + (m.mode === 'ranked' ? ` · ${myD >= 0 ? '+' : ''}${myD}` : '');
      meta.append(nm, sm);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mini-btn';
      btn.textContent = t('reviewGame');
      btn.onclick = async () => {
        try {
          const full = await api(`/api/matches/${encodeURIComponent(m.id)}`);
          syncOnlineMatch(full.match);
          openReview();
        } catch (err) { toast(err.message); }
      };
      row.append(meta, btn);
      container.appendChild(row);
    });
  }

  // ---------- SFX-ONLY Settings ----------
  function paintAudioSettings() {
    const s = AU.getSettings();
    const bindToggle = (id, val, onTxt, offTxt) => {
      const el = $(id);
      el.textContent = val ? onTxt : offTxt;
      el.classList.toggle('on', !!val);
    };
    bindToggle('setSfxOn', s.sfxOn, t('on'), t('off'));
    bindToggle('setSfxMute', s.sfxMute, t('muted'), t('active'));
    bindToggle('setLowTime', s.lowTimeAlert, t('on'), t('off'));
    $('setSfxVol').value = Math.round(s.sfxVol * 100);
    paintAccountMgmt();
  }

  function paintAccountMgmt() {
    const card = $('accountMgmtCard');
    if (!card) return;
    card.style.display = (currentUser && !currentUser.isGuest) ? 'flex' : 'none';
  }

  // ---------- How to Play ----------
  function renderHowTo() {
    const L = prefs.lang;
    const cards = [
      {
        ar: ['الهدف من اللعبة', 'اكسب المباراة بأسر جميع قطع الخصم أو منعه من القيام بأي نقلة قانونية، أو عند انتهاء وقت الخصم.'],
        en: ['Goal', 'Win by capturing all opponent pieces, blocking all legal moves, or winning on time.'],
        fr: ['Objectif', 'Gagnez en prenant toutes les pièces adverses, en bloquant tout coup légal ou au temps.']
      },
      {
        ar: ['حركة الجندي', 'يتحرك الجندي مربعاً واحداً قطرياً إلى الأمام فقط نحو جهة الخصم.'],
        en: ['Man Movement', 'Men move one diagonal square forward toward the opponent’s side.'],
        fr: ['Déplacement du pion', 'Un pion avance d’une case en diagonale vers l’avant.'],
        svg: HT.manMove()
      },
      {
        ar: ['الأسر الإجباري', 'إذا توفرت فرصة أسر وجب تنفيذها. لا توجد قاعدة إجبار أطول سلسلة، ويمكنك اختيار أي قطعة لديها أسر قانوني.'],
        en: ['Mandatory Capture', 'Captures are mandatory. There is no longest-capture rule; choose any piece with a legal capture.'],
        fr: ['Prise obligatoire', 'La prise est obligatoire. Choisissez n’importe quelle pièce capable de prendre.'],
        svg: HT.capture()
      },
      {
        ar: ['الأسر المتعدد', 'يجب أن تواصل القطعة نفسها سلسلة الأسر ما دامت هناك فرصة أخرى. تُزال القطع المأسورة فوراً.'],
        en: ['Multi-Capture', 'The same piece must continue jumping while another capture exists. Captured pieces are removed immediately.'],
        fr: ['Rafle (prises multiples)', 'Le même pion continue tant qu’une prise existe.'],
        svg: HT.multiCapture()
      },
      {
        ar: ['الترقية إلى ملك طائر', 'عندما يصل الجندي إلى الصف الأخير يصبح ملكاً طائراً، وتنتهي نقلته فوراً.'],
        en: ['Promotion', 'Reaching the back row promotes a man into a flying king and ends the turn immediately.'],
        fr: ['Promotion', 'Atteindre la dernière rangée transforme le pion en dame volante et termine le tour.'],
        svg: HT.promotion()
      },
      {
        ar: ['حركة وأسر الملك الطائر', 'يتحرك الملك الطائر قطرياً لأي عدد من الخانات الفارغة للأمام أو الخلف، ويأسر عن بُعد ويهبط على أي خانة فارغة خلف الخصم.'],
        en: ['Flying King Movement & Capture', 'Flying kings move any diagonal distance and capture at range, landing on any empty square behind the captured piece.'],
        fr: ['Dame volante', 'La dame se déplace sur toute la diagonale et prend à distance.'],
        svg: HT.flyingCapture()
      },
      {
        ar: ['مراجعة المباراة والتصنيفات', 'يمكنك استخدام أزرار التنقل لمشاهدة النقلات السابقة بوضع القراءة فقط دون تغيير المباراة، وتظهر التصنيفات المعتمدة بعد انتهاء المباراة:'],
        en: ['Game Review & Ratings', 'Use Back and Forward to browse past positions read-only. Approved checkers ratings appear after the match:'],
        fr: ['Analyse & Évaluations', 'Parcourez les coups en lecture seule. Les évaluations s’affichent après la partie :'],
        ratings: true
      }
    ];

    const box = $('howText');
    box.replaceChildren();
    cards.forEach(c => {
      const card = document.createElement('div');
      card.className = 'ht-card';
      const h = document.createElement('h4');
      h.textContent = (c[L] || c.ar)[0];
      const p = document.createElement('p');
      p.textContent = (c[L] || c.ar)[1];
      card.append(h, p);
      if (c.svg) {
        const d = document.createElement('div');
        d.className = 'ht-diag';
        d.innerHTML = c.svg; // Static trusted SVG from CheckersHowToSVG
        card.appendChild(d);
      }
      if (c.ratings) {
        const grid = document.createElement('div');
        grid.className = 'ht-rating-grid';
        A.RATING_ORDER.forEach(k => {
          const r = A.RATINGS[k];
          const rc = document.createElement('div');
          rc.className = 'ht-rchip';
          const dot = document.createElement('span');
          dot.className = 'rv-sum-dot';
          dot.style.background = r.badgeBg;
          dot.style.color = r.badgeText;
          dot.textContent = r.symbol;
          const nm = document.createElement('span');
          nm.textContent = t('rNames')[k];
          rc.append(dot, nm);
          grid.appendChild(rc);
        });
        card.appendChild(grid);
      }
      box.appendChild(card);
    });
  }

  function renderAbout() {
    const box = $('aboutText');
    box.replaceChildren();
    [t('aboutDesc'), `${t('versionLabel')}: ${APP_VERSION}`, `${t('dateLabel')}: ${RELEASE_DATE}`, t('copyrightLabel')].forEach(ln => {
      const div = document.createElement('div');
      div.textContent = ln;
      box.appendChild(div);
    });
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
      $('profName').textContent = currentUser.username;
      const av = $('profAvatar');
      av.textContent = currentUser.username.slice(0, 1).toUpperCase();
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
      $('privacySuggestRow').style.display = 'flex';
      const sugBtn = $('btnToggleSuggestions');
      const on = currentUser.showInSuggestions !== false;
      sugBtn.textContent = on ? t('on') : t('off');
      sugBtn.classList.toggle('on', on);
      loadFriends();
      loadMyHistory();
    } else {
      $('friendsGuestNote').style.display = '';
      $('friendsControls').style.display = 'none';
      $('btnOpenAddFriend').style.display = 'none';
      $('privacySuggestRow').style.display = 'none';
    }
  }

  async function refreshMe() {
    try {
      const data = await api('/api/auth/me');
      currentUser = data.user;
      paintAccountFab();
      if (currentUser && !currentUser.isGuest && currentUser.needsPlacement) {
        showScreen('s-placement');
      } else {
        if (currentScreenId() === 's-account') paintAccountScreen();
        if (currentScreenId() === 's-ranked') updateRankedScreenUI();
        if (currentScreenId() === 's-play-friends') loadPlayFriendsScreen();
      }
      connectWS();
      return true;
    } catch (_e) {
      return false;
    }
  }

  async function loadMyHistory() {
    const list = $('profHistory');
    list.replaceChildren();
    if (!currentUser || currentUser.isGuest) return;
    try {
      const data = await api('/api/history');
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
        AU.play('click');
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

  // ---------- Standalone Play with Friends Screen ----------
  async function loadPlayFriendsScreen() {
    const list = $('pfFriendsList');
    const invCard = $('pfInvitesCard');
    const invList = $('pfIncomingInvites');
    const emptyBox = $('pfEmptyBox');
    const guestBox = $('pfGuestBox');
    const scroll = $('pfScroll');
    list.replaceChildren();
    invList.replaceChildren();
    invCard.hidden = true;
    emptyBox.hidden = true;
    guestBox.hidden = true;
    if (scroll) scroll.classList.remove('center-content');

    if (!currentUser || currentUser.isGuest) {
      guestBox.hidden = false;
      if (scroll) scroll.classList.add('center-content');
      return;
    }

    try {
      const fr = await api('/api/friends');
      pendingOutgoingInviteByFriend = new Map();
      (fr.outgoingInvites || []).forEach(inv => {
        pendingOutgoingInviteByFriend.set(inv.to_id, inv);
      });
      scheduleInviteExpiryRefresh(fr.outgoingInvites || []);

      if (fr.incomingInvites && fr.incomingInvites.length) {
        invCard.hidden = false;
        fr.incomingInvites.forEach(inv => {
          const row = document.createElement('div');
          row.className = 'friend-row';
          const meta = document.createElement('div');
          meta.className = 'friend-meta';
          const nm = document.createElement('div'); nm.className = 'nm'; nm.textContent = inv.from_username;
          const sm = document.createElement('div'); sm.className = 'sm';
          const colLbl = (t('colorPrefs') && t('colorPrefs')[inv.color_pref]) || inv.color_pref;
          sm.textContent = `${inv.time_minutes} ${t('min')} · ${colLbl}`;
          meta.append(nm, sm);
          const acts = document.createElement('div'); acts.className = 'friend-actions';
          const acc = document.createElement('button'); acc.className = 'mini-btn pri'; acc.textContent = t('accept');
          acc.onclick = async () => {
            try {
              const r = await api('/api/invites/respond', { method: 'POST', body: { inviteId: inv.id, accept: true } });
              AU.play('invite_accept');
              syncOnlineMatch(r.match);
            } catch (e) { toast(e.message); loadPlayFriendsScreen(); }
          };
          const dec = document.createElement('button'); dec.className = 'mini-btn'; dec.textContent = t('reject');
          dec.onclick = async () => {
            try {
              await api('/api/invites/respond', { method: 'POST', body: { inviteId: inv.id, accept: false } });
              AU.play('invite_decline');
              loadPlayFriendsScreen();
            } catch (e) { toast(e.message); }
          };
          acts.append(acc, dec);
          row.append(makeFriendAvatar(inv.from_username, true), meta, acts);
          invList.appendChild(row);
        });
      }

      if (!fr.friends.length) {
        emptyBox.hidden = false;
        if (!fr.incomingInvites || !fr.incomingInvites.length) {
          if (scroll) scroll.classList.add('center-content');
        }
        return;
      }

      fr.friends.forEach(u => {
        const row = document.createElement('div');
        row.className = 'friend-row';
        const meta = document.createElement('div'); meta.className = 'friend-meta';
        const nm = document.createElement('div'); nm.className = 'nm'; nm.textContent = u.username;
        const sm = document.createElement('div'); sm.className = 'sm' + (u.online ? ' online-txt' : '');
        sm.textContent = u.online ? t('online') : t('offline');
        meta.append(nm, sm);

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
          invBtn.onclick = async () => {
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
              AU.play('confirm');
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
        row.append(makeFriendAvatar(u.username, u.online), meta, acts);
        list.appendChild(row);
      });
    } catch (e) {
      toast(e.message);
    }
  }

  // ---------- Account -> Friends (Current Accepted Friends + Requests ONLY — zero search/suggestions!) ----------
  async function loadFriends() {
    const fList = $('friendsList');
    const rList = $('friendReqList');
    const iList = $('invitesList');
    fList.replaceChildren();
    rList.replaceChildren();
    iList.replaceChildren();
    $('friendReqSubBox').style.display = 'none';
    $('invitesSubBox').style.display = 'none';

    if (!currentUser || currentUser.isGuest) return;

    try {
      const fr = await api('/api/friends');
      const incomingInv = fr.incomingInvites || [];
      if (incomingInv.length) {
        $('invitesSubBox').style.display = 'flex';
        incomingInv.forEach(inv => {
          const row = document.createElement('div');
          row.className = 'friend-row';
          const meta = document.createElement('div'); meta.className = 'friend-meta';
          const nm = document.createElement('div'); nm.className = 'nm'; nm.textContent = inv.from_username;
          const sm = document.createElement('div'); sm.className = 'sm';
          const colLbl = (t('colorPrefs') && t('colorPrefs')[inv.color_pref]) || inv.color_pref;
          sm.textContent = `${inv.time_minutes} ${t('min')} · ${colLbl}`;
          meta.append(nm, sm);
          const acts = document.createElement('div'); acts.className = 'friend-actions';
          const acc = document.createElement('button'); acc.className = 'mini-btn pri'; acc.textContent = t('accept');
          acc.onclick = async () => {
            try {
              const r = await api('/api/invites/respond', { method: 'POST', body: { inviteId: inv.id, accept: true } });
              AU.play('invite_accept');
              syncOnlineMatch(r.match);
            } catch (e) { toast(e.message); }
          };
          const dec = document.createElement('button'); dec.className = 'mini-btn'; dec.textContent = t('reject');
          dec.onclick = async () => {
            try {
              await api('/api/invites/respond', { method: 'POST', body: { inviteId: inv.id, accept: false } });
              AU.play('invite_decline');
              loadFriends();
            } catch (e) { toast(e.message); }
          };
          acts.append(acc, dec);
          row.append(makeFriendAvatar(inv.from_username, true), meta, acts);
          iList.appendChild(row);
        });
      }

      if (fr.incoming.length) {
        $('friendReqSubBox').style.display = 'flex';
        fr.incoming.forEach(u => {
          const row = document.createElement('div');
          row.className = 'friend-row';
          const meta = document.createElement('div'); meta.className = 'friend-meta';
          const nm = document.createElement('div'); nm.className = 'nm'; nm.textContent = u.username;
          meta.append(nm);
          const acts = document.createElement('div'); acts.className = 'friend-actions';
          const acc = document.createElement('button'); acc.className = 'mini-btn pri'; acc.textContent = t('accept');
          acc.onclick = async () => {
            try {
              await api('/api/friends/respond', { method: 'POST', body: { fromUserId: u.id, accept: true } });
              AU.play('friend_accept');
              loadFriends();
            } catch (e) { toast(e.message); }
          };
          const dec = document.createElement('button'); dec.className = 'mini-btn'; dec.textContent = t('reject');
          dec.onclick = async () => {
            try {
              await api('/api/friends/respond', { method: 'POST', body: { fromUserId: u.id, accept: false } });
              AU.play('click');
              loadFriends();
            } catch (e) { toast(e.message); }
          };
          acts.append(acc, dec);
          row.append(makeFriendAvatar(u.username, false), meta, acts);
          rList.appendChild(row);
        });
      }

      if (!fr.friends.length) {
        const empty = document.createElement('div');
        empty.className = 'empty-box';
        const txt = document.createElement('div');
        txt.textContent = t('noFriendsYet');
        empty.append(txt);
        fList.appendChild(empty);
      } else {
        fr.friends.forEach(u => {
          const row = document.createElement('div');
          row.className = 'friend-row';
          const meta = document.createElement('div'); meta.className = 'friend-meta';
          const nm = document.createElement('div'); nm.className = 'nm'; nm.textContent = u.username;
          const sm = document.createElement('div'); sm.className = 'sm' + (u.online ? ' online-txt' : '');
          sm.textContent = u.online ? t('online') : t('offline');
          meta.append(nm, sm);
          const acts = document.createElement('div'); acts.className = 'friend-actions';
          const rm = document.createElement('button'); rm.className = 'mini-btn'; rm.textContent = t('remove');
          rm.onclick = async () => {
            try {
              await api('/api/friends/remove', { method: 'POST', body: { friendId: u.id } });
              AU.play('click');
              loadFriends();
            } catch (e) { toast(e.message); }
          };
          acts.appendChild(rm);
          row.append(makeFriendAvatar(u.username, u.online), meta, acts);
          fList.appendChild(row);
        });
      }
    } catch (e) {
      toast(e.message);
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
        const row = document.createElement('div');
        row.className = 'friend-row';
        const meta = document.createElement('div');
        meta.className = 'friend-meta';
        const nm = document.createElement('div'); nm.className = 'nm'; nm.textContent = u.username;
        const sm = document.createElement('div'); sm.className = 'sm';
        sm.textContent = t('suggestedThrough', { name: u.mutualFriendName || '' });
        meta.append(nm, sm);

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
              AU.play('friend_accept');
              toast(t('mutualFriendToast'));
            } else {
              btn.textContent = t('reqSent');
              btn.className = 'mini-btn';
              AU.play('confirm');
              toast(t('reqSentToast'));
            }
            loadSuggestions();
            if ($('friendSearchInput').value.trim().length >= 2) runFriendSearch(true);
          } catch (e) {
            btn.disabled = false;
            toast(e.message);
          }
        };
        acts.appendChild(btn);
        row.append(makeFriendAvatar(u.username, u.online), meta, acts);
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
    if (q.length < 2) {
      resBox.replaceChildren();
      return;
    }
    try {
      const data = await api(`/api/friends/search?q=${encodeURIComponent(q)}`);
      if (mySeq !== friendSearchSeq) return; // Discard stale response!
      resBox.replaceChildren();
      if (!data.users.length) {
        const em = document.createElement('div');
        em.className = 'm-sub';
        em.textContent = t('noSearchResults');
        resBox.appendChild(em);
        return;
      }
      data.users.forEach(u => {
        const row = document.createElement('div');
        row.className = 'friend-row';
        const meta = document.createElement('div');
        meta.className = 'friend-meta';
        const nm = document.createElement('div'); nm.className = 'nm'; nm.textContent = u.username;
        const sm = document.createElement('div'); sm.className = 'sm' + (u.online ? ' online-txt' : '');
        sm.textContent = u.online ? t('online') : t('offline');
        meta.append(nm, sm);

        const acts = document.createElement('div'); acts.className = 'friend-actions';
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
          acc.onclick = async () => {
            try {
              await api('/api/friends/respond', { method: 'POST', body: { fromUserId: u.id, accept: true } });
              AU.play('friend_accept');
              runFriendSearch(true);
              loadSuggestions();
            } catch (e) { toast(e.message); }
          };
          const dec = document.createElement('button');
          dec.type = 'button'; dec.className = 'mini-btn'; dec.textContent = t('reject');
          dec.onclick = async () => {
            try {
              await api('/api/friends/respond', { method: 'POST', body: { fromUserId: u.id, accept: false } });
              AU.play('click');
              runFriendSearch(true);
              loadSuggestions();
            } catch (e) { toast(e.message); }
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
                AU.play('friend_accept');
                toast(t('mutualFriendToast'));
                runFriendSearch(true);
              } else {
                btn.textContent = t('reqSent');
                btn.className = 'mini-btn';
                btn.disabled = true;
                AU.play('confirm');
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
        row.append(makeFriendAvatar(u.username, u.online), meta, acts);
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
    AU.play('menu_open');
    G.exitOpen = true;
    clockPause();
    $('exitModal').classList.add('show');
  }

  function closeExitModal() {
    AU.play('modal_close');
    G.exitOpen = false;
    $('exitModal').classList.remove('show');
    clockResume();
  }

  function leaveMatchToMenu() {
    AU.play('back');
    G.exitOpen = false;
    $('exitModal').classList.remove('show');
    G.matchId++;
    G.aiToken++;
    G.analysisToken++;
    G.thinking = false;
    G.viewIndex = null;
    clockHalt();
    stopOnlineClientTimers();
    closeReview(true);
    if (G.isOnline && !G.gameOver && ws && ws.readyState === 1) {
      ws.send(JSON.stringify({ type: 'match:resign', matchId: G.onlineMatchId }));
    }
    G.isOnline = false;
    document.body.dataset.view = 'menu';
    showScreen('s-main');
  }

  window.__crBack = () => {
    if ($('playerProfileModal').classList.contains('show')) {
      AU.play('modal_close');
      $('playerProfileModal').classList.remove('show');
      return true;
    }
    if ($('ratingModal').classList.contains('show')) {
      AU.play('modal_close');
      $('ratingModal').classList.remove('show');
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
    entryPromptHandled = true;
    AU.play('confirm');
    $('entryChoiceModal').classList.remove('show');
    showScreen('s-online');
  };
  $('entryOfflineBtn').onclick = () => {
    entryPromptHandled = true;
    AU.play('confirm');
    $('entryChoiceModal').classList.remove('show');
    showScreen('s-offline');
  };

  // Main menu
  $('mPlayOnline').onclick = () => { entryPromptHandled = true; showScreen('s-online'); };
  $('mPlayOffline').onclick = () => { entryPromptHandled = true; showScreen('s-offline'); };
  $('mSettings').onclick = () => showScreen('s-settings');
  $('mHow').onclick = () => showScreen('s-how');
  $('mAbout').onclick = () => showScreen('s-about');

  // Top-right circular Account button -> OPENS FULL DEDICATED SCREEN (#s-account)
  $('accountFab').onclick = () => showScreen('s-account');

  // Online Hub (strict 4-mode hierarchy)
  $('openCasualMatchBtn').onclick = () => showScreen('s-casual-match');
  $('openRankedMatchBtn').onclick = () => showScreen('s-ranked');
  $('openCasualRoomsBtn').onclick = () => showScreen('s-casual-rooms');
  $('openPlayFriendsBtn').onclick = () => showScreen('s-play-friends');

  $('offlineSwitchOnline').onclick = () => showScreen('s-online');
  $('rankedGoLoginBtn').onclick = () => {
    afterAuthGoTo = 's-ranked';
    showScreen('s-account', { forceAuthForm: 'login' });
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
  $('btnRefreshLeaderboard').onclick = () => {
    AU.play('click');
    loadLeaderboardScreen();
  };
  $('ppClose').onclick = () => {
    AU.play('modal_close');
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
      AU.play('click');
      prefs.offMode = b.dataset.offMode;
      savePrefs();
      updateOfflineVisibility();
    };
  });

  document.querySelectorAll('#offColorChips .m-chip, #crColorChips .m-chip').forEach(b => {
    b.onclick = () => {
      AU.play('click');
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
    AU.play('confirm');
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
    const sendJoin = () => ws && ws.readyState === 1 && ws.send(JSON.stringify({ type: 'casual_queue:join' }));
    if (ws && ws.readyState === 1) sendJoin();
    else setTimeout(sendJoin, 400);
  }

  function cancelCasualAndExit() {
    AU.play('modal_close');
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
    AU.play('confirm');
    connectWS();
    const sendJoin = () => ws && ws.readyState === 1 && ws.send(JSON.stringify({ type: 'queue:join' }));
    if (ws && ws.readyState === 1) sendJoin();
    else setTimeout(sendJoin, 450);
  };

  $('btnCancelQueue').onclick = () => {
    AU.play('modal_close');
    if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: 'queue:leave' }));
    inRankedQueue = false;
    updateRankedScreenUI();
  };

  // Casual Rooms — Create Flow (NO room codes, sticky bottom bar!)
  $('btnCreateRoom').onclick = async () => {
    if (!currentUser) {
      afterAuthGoTo = 's-casual-room-create';
      showScreen('s-account', { forceAuthForm: 'login' });
      return toast(t('needLogin'));
    }
    const mins = chosenMinutes();
    if (!mins) return toast(t('errTime'));
    AU.play('confirm');
    try {
      const r = await api('/api/rooms/create', {
        method: 'POST',
        body: { mode: 'casual', timeMinutes: mins, colorPref: prefs.color }
      });
      if (r.match.status === 'active') {
        AU.play('room_join');
        syncOnlineMatch(r.match);
        return;
      }
      onlineWaitingRoom = r.match;
      onlineWaitingMode = 'casual';
      seekingRoom = false;
      updateCasualRoomsUI();
    } catch (e) { toast(e.message); }
  };

  async function cancelWaitingRoomAndExit(backToChoice) {
    if (onlineWaitingRoom) {
      try {
        await api(`/api/rooms/${encodeURIComponent(onlineWaitingRoom.roomCode)}/cancel`, { method: 'POST' });
      } catch (_e) {}
    }
    onlineWaitingRoom = null;
    onlineWaitingMode = null;
    updateCasualRoomsUI();
    if (backToChoice) showScreen('s-casual-rooms', { back: true });
  }
  $('btnCancelRoom').onclick = () => { AU.play('modal_close'); cancelWaitingRoomAndExit(false); };
  $('crCreateBackBtn').onclick = () => { AU.play('back'); cancelWaitingRoomAndExit(true); };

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
      if (r.status === 'matched' && r.match) {
        seekingRoom = false;
        onlineWaitingRoom = null;
        AU.play('room_join');
        syncOnlineMatch(r.match);
      } else {
        seekingRoom = true;
        onlineWaitingRoom = null;
        updateCasualRoomsUI();
      }
    } catch (e) {
      seekingRoom = false;
      toast(e.message);
      showScreen('s-casual-rooms', { back: true });
    }
  }

  async function cancelSeekingRoomAndExit() {
    AU.play('modal_close');
    try { await api('/api/rooms/auto-join/cancel', { method: 'POST', body: {} }); } catch (_e) {}
    if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: 'room:seek_cancel' }));
    seekingRoom = false;
    showScreen('s-casual-rooms', { back: true });
  }
  $('btnCancelSeekRoom').onclick = cancelSeekingRoomAndExit;
  $('crJoinBackBtn').onclick = cancelSeekingRoomAndExit;

  // Auth links & actions
  $('linkToRegister').onclick = () => { AU.play('click'); showAuthMode('register'); };
  $('linkToRecover').onclick = () => { AU.play('click'); showAuthMode('recover'); };
  $('linkRegToLogin').onclick = () => { AU.play('click'); showAuthMode('login'); };
  $('linkRecToLogin').onclick = () => { AU.play('click'); showAuthMode('login'); };

  $('btnLogin').onclick = async () => {
    try {
      const data = await api('/api/auth/login', {
        method: 'POST',
        body: { username: $('loginUser').value.trim(), password: $('loginPass').value }
      });
      saveSecureToken(data.token);
      currentUser = data.user;
      accountForceForm = null;
      $('loginPass').value = '';
      AU.play('confirm');
      connectWS();
      paintAccountFab();
      if (data.activeMatch && data.activeMatch.status === 'active') syncOnlineMatch(data.activeMatch);
      else if (currentUser && !currentUser.isGuest && currentUser.needsPlacement) {
        showScreen('s-placement');
      } else if (afterAuthGoTo && afterAuthGoTo !== 's-account') {
        const dest = afterAuthGoTo;
        afterAuthGoTo = null;
        showScreen(dest);
      } else {
        paintAccountScreen();
      }
    } catch (e) {
      AU.play('illegal');
      $('authMsg').textContent = e.message;
      $('authMsg').className = 'm-sub err';
    }
  };

  $('btnRegister').onclick = async () => {
    const pw = $('regPass').value;
    if (pw !== $('regPassConfirm').value) {
      AU.play('illegal');
      $('authMsg').textContent = t('errPwMismatch');
      $('authMsg').className = 'm-sub err';
      return;
    }
    try {
      const data = await api('/api/auth/register', {
        method: 'POST',
        body: { username: $('regUser').value.trim(), password: pw }
      });
      saveSecureToken(data.token);
      currentUser = data.user;
      accountForceForm = null;
      $('regPass').value = '';
      $('regPassConfirm').value = '';
      pendingRecovery = { username: data.user.username, confirmToken: null };
      $('recCodeDisplay').textContent = data.recoveryCode;
      AU.play('confirm');
      connectWS();
      paintAccountFab();
      paintAccountScreen();
    } catch (e) {
      AU.play('illegal');
      $('authMsg').textContent = e.message;
      $('authMsg').className = 'm-sub err';
    }
  };

  $('btnRecover').onclick = async () => {
    const pw = $('recNewPass').value;
    if (pw !== $('recNewPassConfirm').value) {
      AU.play('illegal');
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
      AU.play('confirm');
      paintAccountScreen();
    } catch (e) {
      AU.play('illegal');
      $('authMsg').textContent = e.message;
      $('authMsg').className = 'm-sub err';
    }
  };

  $('btnConfirmRecSaved').onclick = async () => {
    if (pendingRecovery && pendingRecovery.confirmToken) {
      try {
        const data = await api('/api/auth/recover/confirm', {
          method: 'POST',
          body: { username: pendingRecovery.username, confirmToken: pendingRecovery.confirmToken }
        });
        saveSecureToken(data.token);
        currentUser = data.user;
        connectWS();
      } catch (e) { toast(e.message); }
    }
    pendingRecovery = null;
    accountForceForm = null;
    $('recCodeDisplay').textContent = '';
    AU.play('confirm');
    paintAccountFab();
    if (currentUser && !currentUser.isGuest && currentUser.needsPlacement) {
      showScreen('s-placement');
    } else if (afterAuthGoTo && afterAuthGoTo !== 's-account') {
      const dest = afterAuthGoTo;
      afterAuthGoTo = null;
      showScreen(dest);
    } else {
      paintAccountScreen();
    }
  };

  $('btnGuest').onclick = async () => {
    try {
      const data = await api('/api/auth/guest', { method: 'POST', body: {} });
      saveSecureToken(data.token);
      currentUser = data.user;
      accountForceForm = null;
      AU.play('confirm');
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
  };

  async function doLogout() {
    try { await api('/api/auth/logout', { method: 'POST' }); } catch (_e) {}
    saveSecureToken(null);
    currentUser = null;
    accountForceForm = null;
    afterAuthGoTo = null;
    if (ws) { ws.close(); ws = null; }
    inRankedQueue = false;
    inCasualQueue = false;
    seekingRoom = false;
    onlineWaitingRoom = null;
    onlineWaitingMode = null;
    navStack = ['s-main'];
    AU.play('back');
    paintAccountFab();
    showScreen('s-main');
  }
  $('btnLogout').onclick = doLogout;
  $('btnExitGuest').onclick = doLogout;
  $('accOpenSettingsBtn').onclick = () => showScreen('s-settings');

  // Account Management -> Permanent Delete Account (with confirmation modal & double-submit guard)
  let deleteAccountBusy = false;
  $('btnOpenDeleteAccount').onclick = () => {
    if (!currentUser || currentUser.isGuest) return;
    AU.play('menu_open');
    $('delAccErr').textContent = '';
    $('btnConfirmDeleteAcc').disabled = false;
    $('deleteAccountModal').classList.add('show');
  };
  $('btnCancelDeleteAcc').onclick = () => {
    if (deleteAccountBusy) return;
    AU.play('modal_close');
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
      AU.play('confirm');
      showScreen('s-main');
      toast(t('accountDeletedMsg'));
    } catch (e) {
      AU.play('illegal');
      $('delAccErr').textContent = e.message || t('genericErr');
      $('btnConfirmDeleteAcc').disabled = false;
    } finally {
      deleteAccountBusy = false;
    }
  };

  $('btnToggleCp').onclick = () => {
    AU.play('click');
    const box = $('profChangePwBox');
    box.style.display = box.style.display === 'none' ? 'flex' : 'none';
  };

  $('btnChangePwSubmit').onclick = async () => {
    try {
      const data = await api('/api/auth/change-password', {
        method: 'POST',
        body: { currentPassword: $('cpOld').value, newPassword: $('cpNew').value }
      });
      saveSecureToken(data.token);
      $('cpOld').value = '';
      $('cpNew').value = '';
      $('profChangePwBox').style.display = 'none';
      AU.play('confirm');
      toast(t('pwUpdated'));
    } catch (e) { toast(e.message); }
  };

  // Placement confirm handler (sends ONLY experienceLevel — server maps rating internally!)
  $('btnConfirmPlacement').onclick = async () => {
    if (!selectedPlacement) return;
    $('btnConfirmPlacement').disabled = true;
    $('placementErr').textContent = '';
    try {
      const data = await api('/api/auth/placement', {
        method: 'POST',
        body: { experienceLevel: selectedPlacement }
      });
      currentUser = data.user;
      selectedPlacement = null;
      AU.play('confirm');
      paintAccountFab();
      if (afterAuthGoTo && afterAuthGoTo !== 's-account' && afterAuthGoTo !== 's-placement') {
        const dest = afterAuthGoTo;
        afterAuthGoTo = null;
        showScreen(dest);
      } else {
        showScreen('s-main');
      }
    } catch (e) {
      AU.play('illegal');
      $('placementErr').textContent = e.message;
      $('btnConfirmPlacement').disabled = false;
    }
  };

  // Play with Friends screen handlers
  $('pfAddFriendsBtn').onclick = () => showScreen('s-add-friends', { returnTo: 's-play-friends' });
  $('pfGoLoginBtn').onclick = () => {
    afterAuthGoTo = 's-play-friends';
    showScreen('s-account', { forceAuthForm: 'login' });
  };

  // Friends & Add Friends actions
  $('btnOpenAddFriend').onclick = () => showScreen('s-add-friends', { returnTo: 's-account' });
  $('afBackBtn').onclick = () => showScreen(addFriendsReturnTo || 's-account', { back: true });
  $('btnFriendSearch').onclick = () => { AU.play('click'); runFriendSearch(false); };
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
    if (val.trim().length < 2) {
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
  $('btnToggleSuggestions').onclick = async () => {
    if (!currentUser || currentUser.isGuest) return;
    const next = currentUser.showInSuggestions === false;
    try {
      const r = await api('/api/auth/privacy', { method: 'PATCH', body: { showInSuggestions: next } });
      currentUser = r.user;
      AU.play('click');
      paintAccountScreen();
    } catch (e) { toast(e.message); }
  };

  // Settings (SFX only — zero music!)
  document.querySelectorAll('#langChips .m-chip').forEach(b => {
    b.onclick = () => {
      AU.play('confirm');
      prefs.lang = b.dataset.l;
      savePrefs();
      applyLanguage();
    };
  });
  $('setSfxOn').onclick = () => { AU.update({ sfxOn: !AU.getSettings().sfxOn }); AU.play('click'); paintAudioSettings(); };
  $('setSfxMute').onclick = () => { AU.update({ sfxMute: !AU.getSettings().sfxMute }); paintAudioSettings(); };
  $('setLowTime').onclick = () => { AU.update({ lowTimeAlert: !AU.getSettings().lowTimeAlert }); AU.play('click'); paintAudioSettings(); };
  $('setSfxVol').addEventListener('input', e => { AU.update({ sfxVol: Number(e.target.value) / 100 }); });

  // Game controls
  $('exitBtn').onclick = openExitModal;
  $('xStay').onclick = closeExitModal;
  $('xLeave').onclick = leaveMatchToMenu;
  $('resignBtn').onclick = () => {
    if (G.isOnline && !G.gameOver && ws && ws.readyState === 1) {
      ws.send(JSON.stringify({ type: 'match:resign', matchId: G.onlineMatchId }));
    }
  };
  $('overlayNew').onclick = () => startLocalMatch(G.mode, { minutes: G.clock.limit / 60_000, color: prefs.color, difficulty: G.difficulty });
  $('overlayMenu').onclick = leaveMatchToMenu;
  $('overlayReview').onclick = openReview;
  $('openReviewBtn').onclick = openReview;
  $('rvCloseBtn').onclick = () => closeReview();
  $('rmClose').onclick = () => { AU.play('modal_close'); $('ratingModal').classList.remove('show'); };

  // Read-only Move Navigation
  $('liveFirst').onclick = () => { AU.play('click'); setNavIndex(0); };
  $('liveBack').onclick = () => { AU.play('click'); setNavIndex(currentNavIndex() - 1); };
  $('liveFwd').onclick = () => { AU.play('click'); setNavIndex(currentNavIndex() + 1); };
  $('liveLast').onclick = () => { AU.play('click'); setNavIndex(G.history.length); };
  $('btnReturnLive').onclick = () => { AU.play('click'); setNavIndex(G.history.length); };

  $('rvFirst').onclick = () => { AU.play('click'); setNavIndex(0); };
  $('rvBack').onclick = () => { AU.play('click'); setNavIndex(currentNavIndex() - 1); };
  $('rvFwd').onclick = () => { AU.play('click'); setNavIndex(currentNavIndex() + 1); };
  $('rvLast').onclick = () => { AU.play('click'); setNavIndex(G.history.length); };

  // Boot
  (async function boot() {
    document.body.dataset.view = 'menu';
    document.body.dataset.screen = 's-main';
    document.body.dataset.sticky = '0';
    applyLanguage();
    const storedTok = loadSecureToken();
    if (storedTok) authToken = storedTok;
    await refreshMe();
    if (!entryPromptHandled && document.body.dataset.view === 'menu' && !window.__crTestMode) {
      $('entryChoiceModal').classList.add('show');
    }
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
      screen: currentScreenId()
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
