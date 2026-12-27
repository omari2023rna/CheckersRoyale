#!/usr/bin/env bash
set -euo pipefail

# Checkers Royale 2.00 — Android APK Build Script
# Required tools on Linux/macOS build host:
#   openjdk-21-jdk-headless, aapt, apksigner, android-sdk-platform-23 (or 34), dalvik-exchange (dx/d8), zipalign
# Set signing env vars before running (NEVER commit private keystore credentials!):
#   export CR_KEYSTORE=/path/to/checkersroyale.keystore
#   export CR_KEYSTORE_PASS=...
#   export CR_KEY_ALIAS=...

ANDROID_JAR="${ANDROID_JAR:-/usr/lib/android-sdk/platforms/android-23/android.jar}"
OUT_DIR="build_android"
APP_DIR="app/src/main"

python3 tools/build_html.py

rm -rf "$OUT_DIR"
mkdir -p "$OUT_DIR/classes" "$OUT_DIR/gen" "$OUT_DIR/dex"

echo "[1/5] Generating R.java with aapt..."
aapt package -f -m -J "$OUT_DIR/gen" -M "$APP_DIR/AndroidManifest.xml" -S "$APP_DIR/res" -I "$ANDROID_JAR"

echo "[2/5] Compiling Java sources..."
javac -source 11 -target 11 -bootclasspath "$ANDROID_JAR" -cp "$ANDROID_JAR" -d "$OUT_DIR/classes" \
  "$OUT_DIR/gen/com/checkersroyale/app/R.java" \
  "$APP_DIR/java/com/checkersroyale/app/MainActivity.java"

echo "[3/5] Converting bytecode to DEX..."
dalvik-exchange --dex --output="$OUT_DIR/dex/classes.dex" "$OUT_DIR/classes"

echo "[4/5] Packaging APK with aapt..."
aapt package -f -M "$APP_DIR/AndroidManifest.xml" -S "$APP_DIR/res" -A "$APP_DIR/assets" \
  -I "$ANDROID_JAR" -F "$OUT_DIR/unsigned.apk"
(cd "$OUT_DIR/dex" && zip -uj ../unsigned.apk classes.dex)

zipalign -f 4 "$OUT_DIR/unsigned.apk" "$OUT_DIR/aligned.apk"

echo "[5/5] Signing APK..."
if [[ -n "${CR_KEYSTORE:-}" && -f "${CR_KEYSTORE:-}" ]]; then
  apksigner sign --ks "$CR_KEYSTORE" \
    --ks-pass "env:CR_KEYSTORE_PASS" \
    --ks-key-alias "${CR_KEY_ALIAS:-checkersroyale}" \
    --out CheckersRoyale.apk "$OUT_DIR/aligned.apk"
  echo "Signed CheckersRoyale.apk ready!"
else
  echo "ERROR: CR_KEYSTORE not set. Aligned unsigned APK written to $OUT_DIR/aligned.apk"
  echo "Provide the original v1.1 keystore via CR_KEYSTORE/CR_KEYSTORE_PASS/CR_KEY_ALIAS to allow upgrade installation."
  exit 1
fi
