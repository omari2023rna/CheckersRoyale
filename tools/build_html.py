#!/usr/bin/env python3
"""
Checkers Royale 2.0 — Deterministic HTML Builder
Builds:
  - app/src/main/assets/index.html  (offline/Android single-file bundle)
  - public/index.html               (web/Node server bundle with synced SEO meta tags)
  - tests/index.test.html           (test-only build, NEVER packaged in APK)

Source of truth:
  shared/engine.js, shared/analyzer.js, tools/howto_svg.js,
  tools/ui.css, tools/shell.html, tools/ui.js
Original engine at app/src/main/assets/original/flying_king_checkers_8x8.html is NEVER modified.
"""
import json
import os

def read(p):
    with open(p, encoding='utf-8') as f:
        return f.read()

engine_js = read('shared/engine.js')
countries_js = read('shared/countries.js')
analyzer_js = read('shared/analyzer.js')
howto_js = read('tools/howto_svg.js')
locales_extra_js = read('tools/locales_extra.js')
ui_css = read('tools/ui.css')
shell_html = read('tools/shell.html')
ui_js = read('tools/ui.js')

raw_api_base = os.environ.get('CR_API_BASE', '').strip().rstrip('/')
if raw_api_base and not (
    raw_api_base.startswith('https://')
    or raw_api_base.startswith('http://localhost')
    or raw_api_base.startswith('http://127.0.0.1')
):
    raise SystemExit('CR_API_BASE must start with https:// (or http://localhost for local testing).')

def build_html(include_seo=False, test_hook=False, api_base=''):
    seo = ''
    if include_seo:
        seo = (
            '\n<meta name="description" content="Checkers Royale 2.0 — 8x8 checkers with flying kings, '
            'mandatory capture, six Bot difficulty levels, real-time online play, and 10-language support.">'
            '\n<meta property="og:title" content="Checkers Royale 2.0">'
            '\n<meta property="og:description" content="8x8 checkers with flying kings, mandatory capture, '
            'six Bot difficulty levels, online casual/ranked/friends modes, and 10-language support.">'
        )
    api_script = ''
    if api_base:
        api_script = f'\n<script>window.CR_API_BASE={json.dumps(api_base)};</script>'
    test_script = ''
    if test_hook:
        test_script = '\n<script>window.__crTestMode=true;</script>'

    return f'''<!DOCTYPE html>
<html lang="en" dir="ltr">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">
<meta name="theme-color" content="#302E2B">
<title>Checkers Royale 2.0</title>{seo}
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
{countries_js}
</script>
<script>
{analyzer_js}
</script>
<script>
{howto_js}
</script>
<script>
{locales_extra_js}
</script>{api_script}{test_script}
<script>
{ui_js}
</script>
</body>
</html>
'''

os.makedirs('app/src/main/assets', exist_ok=True)
os.makedirs('windows/assets', exist_ok=True)
os.makedirs('public', exist_ok=True)
os.makedirs('tests', exist_ok=True)

prod_html = build_html(include_seo=False, test_hook=False, api_base=raw_api_base)
web_html = build_html(include_seo=True, test_hook=False, api_base=raw_api_base)
test_html = build_html(include_seo=False, test_hook=True, api_base='')

with open('app/src/main/assets/index.html', 'w', encoding='utf-8') as f:
    f.write(prod_html)
with open('windows/assets/index.html', 'w', encoding='utf-8') as f:
    f.write(prod_html)
with open('public/index.html', 'w', encoding='utf-8') as f:
    f.write(web_html)
with open('tests/index.test.html', 'w', encoding='utf-8') as f:
    f.write(test_html)

print(f'Built app/src/main/assets/index.html ({len(prod_html)} bytes)')
print(f'Built windows/assets/index.html ({len(prod_html)} bytes)')
print(f'Built public/index.html ({len(web_html)} bytes)')
print(f'Built tests/index.test.html ({len(test_html)} bytes)')
