# تعليمات البناء والتشغيل والنشر — Checkers Royale 2.00

## 1) توليد ملفات HTML وتشغيل الاختبارات
```bash
python3 tools/build_html.py
node tests/verify_2_00.mjs
```

## 2) تشغيل الخادم محلياً (Web + REST API + WebSocket `/ws`)
```bash
npm install
node server.js
# يفتح على http://0.0.0.0:3000
```

## 3) نشر الخادم للإنتاج (HTTPS / WSS)
1. انسخ `.env.example` إلى `.env` واضبط:
   - `PORT=3000`
   - `DB_PATH=/app/data/checkers_royale.sqlite` (أو استخدم `server/postgres_schema.sql` مع PostgreSQL)
   - `ALLOWED_ORIGINS=https://your-domain.example` (لا تستخدم `*`)
   - `TRUST_PROXY=1` خلف Nginx / Caddy / Cloudflare
2. شغّل بـ Docker:
```bash
docker compose up -d --build
```
3. استخدم Reverse Proxy بشهادة TLS لتوفير `https://` و`wss://`.
4. للنسخ الاحتياطي، انسخ مجلد البيانات الدائم `cr_data` دورياً.

## 4) بناء Android APK (`CheckersRoyale.apk`)
يتطلب جهاز بناء يحتوي على: `openjdk-21-jdk-headless`, `aapt`, `apksigner`, `android-sdk-platform-23`, `dalvik-exchange`, `zipalign`.
> حافظ على نفس مفتاح التوقيع المستخدم في الإصدار 1.1 لضمان التثبيت فوق النسخة السابقة.
```bash
export CR_KEYSTORE=/path/to/original.keystore
export CR_KEYSTORE_PASS="***"
export CR_KEY_ALIAS="checkersroyale"
chmod +x build.sh
./build.sh
```
ملاحظة: قبل بناء APK للإنتاج، اضبط `window.CR_API_BASE` في `tools/shell.html` أو `build_html.py` على رابط `https://...` الخاص بالخادم المنشور.

## 5) بناء Windows EXE (`CheckersRoyale.exe`)
على جهاز Windows 10/11 (أو Linux مع Wine):
```bash
cd windows
npm install
CR_API_BASE=https://your-production-server.example npm run dist:win
# الناتج: dist_windows/CheckersRoyale.exe
```

## 6) القيم الخارجية المطلوبة من صاحب المشروع
- نطاق/استضافة HTTPS وWSS دائمة للخادم.
- ملف مفتاح توقيع Android الأصلي (`keystore`) وكلمة مروره لإصدار تحديث APK قابل للتثبيت فوق v1.1.
- (اختياري) `DATABASE_URL` إذا أردت الانتقال من SQLite إلى PostgreSQL مُدار.
