# Checkers Royale (Android)
- `app/src/main/assets/original/flying_king_checkers_8x8.html` : original game file, untouched.
- `app/src/main/assets/index.html` : generated = original + start menu (tools/build_html.py). Do not edit by hand; edit `tools/menu.*` then rebuild.
- `icons/` : icon in all sizes (mdpi..xxxhdpi, adaptive foreground, 512px store icon).
## Build
    sudo apt install openjdk-21-jdk-headless aapt apksigner android-sdk-platform-23 dalvik-exchange zipalign
    ./build.sh      # -> CheckersRoyale.apk (signed, v2/v3), minSdk 24, targetSdk 34
Install: copy the APK to the phone and open it (allow "install unknown apps"), or `adb install CheckersRoyale.apk`.
Keep `release.keystore` to sign future updates with the same key.
