# Checkers Royale 2.0 — إعداد متغيرات البيئة والأسرار (دون أسرار حقيقية)

> **قاعدة أمان أساسية:** لا تضع أبداً أي كلمات مرور، أو مفاتيح توقيع، أو `CLOUDFLARE_API_TOKEN` داخل ملفات `APK` أو `EXE` أو `tools/` أو داخل المستودع أو ملف `ZIP`.

## 1) القيمة العامة الوحيدة التي تحتاجها تطبيقات Android وWindows
| المتغير | الغرض | أين يُوضع | سرّي؟ |
|---|---|---|---|
| `CR_API_BASE` | رابط الخادم المنشور بصيغة `https://checkers-royale-server.<SUBDOMAIN>.workers.dev` (تستخدم التطبيقات `wss://` تلقائياً للـ WebSocket) | عند بناء `index.html` عبر `CR_API_BASE=https://... python3 tools/build_html.py` أو في GitHub Actions Variable | **لا** (رابط عام فقط) |

## 2) متغيرات خادم Cloudflare (`cloudflare/wrangler.toml`)
| المتغير | الغرض | القيمة المقترحة |
|---|---|---|
| `ALLOWED_ORIGINS` | قائمة نطاقات الويب المسموح لها بإرسال Cookies (مفصولة بفواصل، لا تستخدم `*`) | اتركه فارغاً لتطبيقات Android/Windows الأصلية |
| `ALLOW_NATIVE_CLIENTS` | السماح بطلبات `Bearer` من WebView/Electron (`file://`) دون تفعيل Cookies | `"true"` |
| `APP_ENV` | تسمية البيئة في `/api/health` | `"production"` |
| `database_id` | معرّف قاعدة البيانات الدائمة الناتج من `wrangler d1 create checkers-royale-db` | تضعه داخل `cloudflare/wrangler.toml` |

## 3) الأسرار الخاصة بعمليات النشر والبناء (GitHub Actions Secrets فقط)
أضف هذه الأسرار في المستودع عبر: `Settings → Secrets and variables → Actions`:

| السر | الغرض | مطلوب لـ |
|---|---|---|
| `CLOUDFLARE_API_TOKEN` | صلاحية Workers Scripts (Edit) + D1 (Edit) لنشر الخادم تلقائياً | وظيفة `deploy-cloudflare` |
| `CLOUDFLARE_ACCOUNT_ID` | معرّف حسابك في Cloudflare | وظيفة `deploy-cloudflare` |
| `ANDROID_KEYSTORE_BASE64` | محتوى ملف `keystore` مشفّراً بـ Base64 (احتفظ بنفس مفتاح التوقيع القديم للسماح بالتحديث فوق الإصدار السابق) | توقيع `CheckersRoyale.apk` |
| `CR_KEYSTORE_PASS` | كلمة مرور ملف التوقيع | توقيع `CheckersRoyale.apk` |
| `CR_KEY_ALIAS` | اسم المفتاح داخل `keystore` (مثال: `checkersroyale`) | توقيع `CheckersRoyale.apk` |

## 4) بيانات الخادم المحلي (Docker / Node.js فقط)
- `PORT=3000`
- `DB_PATH=./data/checkers_royale.sqlite`
- `TRUST_PROXY=1` (عند وضعه خلف Nginx/Caddy/Cloudflare)
- `ALLOWED_ORIGINS=https://your-domain.example`
