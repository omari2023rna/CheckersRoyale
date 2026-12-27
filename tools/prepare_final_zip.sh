#!/usr/bin/env bash
set -euo pipefail

# Checkers Royale 2.0 — Final Archive Builder
# IMPORTANT: Run ONLY when the user explicitly approves with "خلاص تم".
OUT_ZIP="CheckersRoyale_2.0_FINAL_SERVER_AND_BUILDS.zip"

python3 - "$OUT_ZIP" <<'PY'
import os, sys, zipfile

out_zip = sys.argv[1]
if os.path.exists(out_zip):
    os.remove(out_zip)

exclude_dirs = {
    "node_modules", ".git", ".aistudio", "data", "backup",
    "dist_windows", "dist_linux", "dist_mac", "build_android", "__pycache__"
}
exclude_files = {
    ".env",
    out_zip,
    "CheckersRoyale_project.zip",
    "CheckersRoyale_2_0_project.zip",
    "CheckersRoyale.apk",
    "CheckersRoyale.exe",
    "CheckersRoyale-2.0-x64.AppImage",
    "CheckersRoyale-2.0.dmg",
    "CheckersRoyale-2.0-unsigned.ipa",
    "tests/results_2_00.json",
}
exclude_exts = {".keystore", ".jks", ".sqlite", ".sqlite-wal", ".sqlite-shm", ".db", ".log", ".dmg", ".appimage", ".ipa"}

count = 0
with zipfile.ZipFile(out_zip, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
    for root, dirs, files in os.walk("."):
        rel_root = os.path.relpath(root, ".").replace("\\", "/")
        # Prune excluded directories
        dirs[:] = sorted(
            d for d in dirs
            if d not in exclude_dirs
            and not (rel_root == "windows" and d == "assets")
            and not (rel_root == "ios" and d == "build")
            and not (rel_root == "ios/CheckersRoyale" and d == "www")
        )
        for fname in sorted(files):
            rel_path = fname if rel_root == "." else f"{rel_root}/{fname}"
            if rel_path in exclude_files or fname in exclude_files:
                continue
            _, ext = os.path.splitext(fname.lower())
            if ext in exclude_exts:
                continue
            zf.write(os.path.join(root, fname), arcname=rel_path)
            count += 1

size = os.path.getsize(out_zip)
print(f"Created {out_zip}: {count} files, {size} bytes")
PY
