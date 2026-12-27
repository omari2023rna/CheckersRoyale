<p align="center">
  <img src="images/logo.png" alt="Checkers Royale" width="300">
</p>

# Checkers Royale (Android) — الإصدار 1.1
- `app/src/main/assets/original/flying_king_checkers_8x8.html` : الملف الأصلي دون تعديل.
- `app/src/main/assets/index.html` : مولَّد = المحرك الأصلي + إصلاح الأسر المتعدد + Conservation Guard + الساعة + الواجهة. لا تعدّله يدوياً؛ عدّل `tools/` ثم أعد البناء (`tools/build_html.py` يوثّق كل تعديل على المحرك بدقة).
- `tests/` : `run_tests.py` و`run_new.py` و`run_soak.py` + `index.test.html` (نسخة اختبار فقط) + النتائج + `engine_diff.txt`.
- `backup/` : الأصل، وإصدارات المشروع السابقة، والمسودة غير المتوقعة للساعة.
## البناء
    sudo apt install openjdk-21-jdk-headless aapt apksigner android-sdk-platform-23 dalvik-exchange zipalign
    ./build.sh   # -> CheckersRoyale.apk (versionCode 2، minSdk 24، targetSdk 34، موقّع v2/v3)
## الاختبار
    pip install playwright && playwright install chromium
    python3 tools/build_html.py && python3 tests/run_new.py && python3 tests/run_tests.py && python3 tests/run_soak.py
## التثبيت
انسخ الـ APK إلى الهاتف وافتحه، أو `adb install -r CheckersRoyale.apk` (نفس التوقيع فيُحدّث النسخة السابقة). على الكمبيوتر: افتح `app/src/main/assets/index.html` في متصفح.
