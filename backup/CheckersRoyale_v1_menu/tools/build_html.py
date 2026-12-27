import re,sys
root='app/src/main/'
s=open(root+'assets/original/flying_king_checkers_8x8.html',encoding='utf8').read()
# 1) hook exposing the game's internals to the menu (only addition inside the original IIFE)
hook="window.__cr={isSound:()=>soundEnabled,tr:tr};\n})();\n</script>"
assert s.count("\n})();\n</script>")==1
s=s.replace("\n})();\n</script>","\n"+hook)
# 2) brand name in all three languages
s=s.replace("title:'الداما 8×8'","title:'Checkers Royale'").replace("title:'Checkers 8×8'","title:'Checkers Royale'").replace("title:'Dames 8×8'","title:'Checkers Royale'")
s=s.replace('<title>الداما 8×8 — الملك الطائر</title>','<title>Checkers Royale</title>')
s=s.replace('<h1 data-t="title">الداما 8×8</h1>','<h1 data-t="title">Checkers Royale</h1>')
# 3) mobile polish: no zoom, no text selection, menu button in the header
s=s.replace('<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">','<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">')
s=s.replace('<div class="version" data-t="offline">','<button id="openMenu" type="button">☰</button><div class="version" data-t="offline" style="display:none">')
css=open('tools/menu.css',encoding='utf8').read()
s=s.replace('</style>',css+'\n</style>',1)
s=s.replace('</body>',open('tools/menu.html',encoding='utf8').read()+'\n<script>\n'+open('tools/menu.js',encoding='utf8').read()+'</script>\n</body>',1)
open(root+'assets/index.html','w',encoding='utf8').write(s)
print('index.html',len(s))
