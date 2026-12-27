<p align="center">
  <img src="images/logo.png" alt="Checkers Royale" width="300">
</p>

# Checkers Royale 2.0

لعبة داما 8×8 مع ملك طائر، أسر إجباري (الأسر الأول إلى الأمام فقط ثم متابعة الأسر المتعدد في الاتجاهات الأربعة)، 6 مستويات ذكاء اصطناعي، مراجعة المباريات (Game Review)، 10 لغات، و197 دولة بأعلام محلية، مع دعم اللعب عبر الإنترنت عبر **Cloudflare Workers + D1 + Durable Objects (الخطة المجانية)** أو خادم Node.js محلي.

## 1) هيكل المشروع
- `shared/` : محرك اللعبة الموحد (`engine.js`)، تحليل المباريات (`analyzer.js`)، وقائمة الدول الـ 197 (`countries.js`).
- `tools/` : واجهة اللعبة المصدرية (`shell.html`, `ui.css`, `ui.js`, `locales_extra.js`, `howto_svg.js`) وأداة البناء `build_html.py`.
- `cloudflare/` : خادم الإنتاج المجاني على Cloudflare Workers + قاعدة بيانات D1 الدائمة + SQLite Durable Object (`LobbyHubDO`) بـ WebSocket Hibernation وAlarms.
- `server.js` و`server/` : خادم Node.js المحلي للتطوير والمعاينة (`node:sqlite` + Express + `ws`).
- `app/` : مشروع Android (WebView مع تخزين جلسات مشفّر بـ Android Keystore وفرض HTTPS/WSS).
- `windows/` : عميل Windows 10/11 بنظام 64-bit عبر Electron.
- `.github/workflows/build-apps.yml` : مسار GitHub Actions مجاني لاختبار المشروع وبناء `CheckersRoyale.apk` و`CheckersRoyale.exe` (ويمكنه أيضاً نشر خادم Cloudflare).
- `ENV_AND_SECRETS.md` و`.env.example` : شرح المتغيرات والأسرار دون تضمين أي أسرار حقيقية.

## 2) التشغيل والاختبار محلياً
```bash
python3 tools/build_html.py
npm install
node tests/verify_2_00.mjs
node cloudflare/tests/verify_cloudflare.mjs
npm start   # خادم محلي على http://0.0.0.0:3000
```

## 3) نشر الخادم المجاني على Cloudflare (HTTPS + WSS + حفظ دائم)
1. ثبّت Wrangler وسجّل الدخول:
   ```bash
   cd cloudflare
   npm install
   npx wrangler login
   ```
2. أنشئ قاعدة البيانات الدائمة **D1**:
   ```bash
   npx wrangler d1 create checkers-royale-db
   ```
   انسخ قيمة `database_id` الناتجة وضعها داخل `cloudflare/wrangler.toml`.
3. نفّذ ترحيل الجداول الدائمة (`0001_initial_schema.sql` و`0002_country_cooldown.sql`):
   ```bash
   npm run migrate:remote
   ```
4. انشر الخادم:
   ```bash
   npm run deploy
   ```
   ستحصل على رابط دائم مثل:
   `https://checkers-royale-server.YOUR_SUBDOMAIN.workers.dev`
   (تستخدم التطبيقات `wss://<نفس-النطاق>/ws` تلقائياً للاتصال الفوري).

### حدود الخطة المجانية في Cloudflare (تُحتسب يومياً / إجمالاً)
| الخدمة | الحد المجاني | كيف يراعي الخادم هذا الحد |
|---|---|---|
| **Cloudflare Workers** | 100,000 طلب/يوم، 10ms CPU للطلب | منطق خفيف وPBKDF2 أصلي عبر Web Crypto |
| **Cloudflare D1** | 5 GB إجمالي (500 MB للقاعدة)، 5M قراءة صف/يوم، 100,000 كتابة صف/يوم، Time Travel 7 أيام | فهارس مخصصة لجميع الاستعلامات + تحديث `last_seen` كل 5 دقائق فقط |
| **Durable Objects (SQLite)** | 100,000 طلب/يوم، 13,000 GB-s/يوم، 5 GB تخزين | **كائن واحد** `LobbyHubDO` مع WebSocket Hibernation + Alarms حسب الحدث فقط (دون `setInterval`) |

> **الحفظ الدائم:** جميع الحسابات وكلمات المرور المشفّرة ورموز الاسترداد والأصدقاء والطلبات والحظر والبلد ومهلة تغيير البلد (30 يوماً عبر `country_changed_at` بوقت الخادم) والتصنيف (Glicko-2) والمباريات وحركاتها محفوظة في **Cloudflare D1** ولا تُحذف بسبب الخمول أو إعادة التشغيل أو إعادة النشر.

## 4) بناء Android APK وWindows 10/11 64-bit EXE
لا تضع أبداً أسرار الخادم أو مفاتيح التوقيع داخل التطبيقات؛ يُمرَّر الرابط العام فقط عبر `CR_API_BASE`:

### الطريقة الموصى بها (مجانية عبر GitHub Actions)
1. ارفع المشروع إلى مستودع GitHub خاص أو عام.
2. أضف أسرار التوقيع الاختيارية في `Settings → Secrets and variables → Actions` (راجع `ENV_AND_SECRETS.md`).
3. من تبويب **Actions** شغّل المسار:
   `Checkers Royale 2.0 — Build APK, Windows x64 EXE & Deploy Cloudflare`
   وأدخل رابط الخادم `https://checkers-royale-server.YOUR_SUBDOMAIN.workers.dev` في حقل `api_base`.
4. بعد انتهاء التشغيل، افتح صفحة التشغيل وحمّل الملفات من قسم **Artifacts**:
   - `CheckersRoyale-Android-APK` (`CheckersRoyale.apk`)
   - `CheckersRoyale-Windows-x64-EXE` (`CheckersRoyale.exe` — متوافق مع Windows 10/11 x64)

### البناء المحلي يدوياً
- **Android APK**:
  ```bash
  export CR_API_BASE=https://checkers-royale-server.YOUR_SUBDOMAIN.workers.dev
  export CR_KEYSTORE=/path/to/original.keystore
  export CR_KEYSTORE_PASS="***"
  export CR_KEY_ALIAS="checkersroyale"
  ./build.sh
  ```
- **Windows 10/11 x64 EXE**:
  ```bash
  CR_API_BASE=https://checkers-royale-server.YOUR_SUBDOMAIN.workers.dev python3 tools/build_html.py
  cd windows && npm install && npm run dist:win
  # الناتج: dist_windows/CheckersRoyale.exe
  ```
