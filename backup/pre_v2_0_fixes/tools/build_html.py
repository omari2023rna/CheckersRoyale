#!/usr/bin/env python3
"""
Checkers Royale 2.00 — Deterministic HTML Builder
Builds:
  - app/src/main/assets/index.html  (offline/Android single-file bundle)
  - public/index.html               (web/Node server bundle with synced SEO meta tags)
  - tests/index.test.html           (test-only build, NEVER packaged in APK)

Source of truth:
  shared/engine.js, shared/analyzer.js, tools/audio.js, tools/howto_svg.js,
  tools/ui.css, tools/shell.html, tools/ui.js
Original engine at app/src/main/assets/original/flying_king_checkers_8x8.html is NEVER modified.
"""
import os

def read(p):
    with open(p, encoding='utf-8') as f:
        return f.read()

engine_js = read('shared/engine.js')
analyzer_js = read('shared/analyzer.js')
audio_js = read('tools/audio.js')
howto_js = read('tools/howto_svg.js')
ui_css = read('tools/ui.css')
shell_html = read('tools/shell.html')
ui_js = read('tools/ui.js')

def build_html(include_seo=False, test_hook=False):
    seo = ''
    if include_seo:
        seo = (
            '\n<meta name="description" content="Checkers Royale 2.00 — 8x8 checkers with flying kings, '
            'mandatory capture, six AI levels, real-time online play, Game Review, and Arabic/English/French support.">'
            '\n<meta property="og:title" content="Checkers Royale 2.00">'
            '\n<meta property="og:description" content="8x8 checkers with flying kings, mandatory capture, '
            'six AI levels, online casual/ranked/friends modes, and custom checkers Game Review.">'
        )
    test_script = ''
    if test_hook:
        test_script = '\n<script>window.__crTestMode=true;</script>'

    return f'''<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">
<meta name="theme-color" content="#302E2B">
<title>Checkers Royale 2.00</title>{seo}
<style>
{ui_css}
</style>
</head>
<body data-view="menu">
{shell_html}
<script>
{engine_js}
</script>
<script>
{analyzer_js}
</script>
<script>
{audio_js}
</script>
<script>
{howto_js}
</script>{test_script}
<script>
{ui_js}
</script>
</body>
</html>
'''

os.makedirs('app/src/main/assets', exist_ok=True)
os.makedirs('public', exist_ok=True)
os.makedirs('tests', exist_ok=True)

prod_html = build_html(include_seo=False, test_hook=False)
web_html = build_html(include_seo=True, test_hook=False)
test_html = build_html(include_seo=False, test_hook=True)

with open('app/src/main/assets/index.html', 'w', encoding='utf-8') as f:
    f.write(prod_html)
with open('public/index.html', 'w', encoding='utf-8') as f:
    f.write(web_html)
with open('tests/index.test.html', 'w', encoding='utf-8') as f:
    f.write(test_html)

print(f'Built app/src/main/assets/index.html ({len(prod_html)} bytes)')
print(f'Built public/index.html ({len(web_html)} bytes)')
print(f'Built tests/index.test.html ({len(test_html)} bytes)')
