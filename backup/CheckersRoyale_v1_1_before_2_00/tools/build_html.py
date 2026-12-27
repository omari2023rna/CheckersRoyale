import re,sys
root='app/src/main/'
src=open(root+'assets/original/flying_king_checkers_8x8.html',encoding='utf8').read()
a=src.index('<script>')+len('<script>'); b=src.index('</script>',a)
script=src[a:b]
def rep(old,new,n=1):
    global script
    assert script.count(old)==n,(old,script.count(old)); script=script.replace(old,new)
# 1) read-only hook (the only code added inside the engine closure)
HOOK="window.__cr={isSound:()=>soundEnabled,tr:tr,guardLog:guardLog,state:()=>({board:copyBoard(board),turn,mode,difficulty,selected:selected?{r:selected.r,c:selected.c}:null,activeMoves:activeMoves.length,stepIndex,captured:{...captured},gameOver,winner,thinking,noProgress,repetitions:{...repetitions},undoDepth:undoStack.length,timeUp,halted,endReason}),clockInfo:()=>{const now=Date.now(),rem=clock.rem.slice();if(clock.active&&!gameOver)rem[cIdx(clock.active)]-=Math.max(0,now-clock.last);return{live:clock.live,limit:clock.limit,active:clock.active,rem:rem.map(x=>Math.max(0,x)),timeUp}},startClock:(min)=>{if(!Number.isInteger(min)||min<1||min>180)return false;clock.limit=min*60000;clock.live=true;clockReset();render();return true},stopClock:()=>{clock.live=false;clockHalt()}};\n})();"
assert script.rstrip().endswith('})();'); i=script.rindex('})();'); script=script[:i]+HOOK+script[i+5:]
# 2) display strings only (names, colour words, no icons in buttons)
for o,n in [("title:'الداما 8×8'","title:'Checkers Royale'"),("title:'Checkers 8×8'","title:'Checkers Royale'"),("title:'Dames 8×8'","title:'Checkers Royale'"),
 ("redYou:'الأحمر · أنت'","redYou:'أنت'"),("blackComputer:'الأسود · الكمبيوتر'","blackComputer:'الكمبيوتر'"),("redPlayer:'الأحمر · اللاعب الأول'","redPlayer:'اللاعب الأول'"),("blackPlayer:'الأسود · اللاعب الثاني'","blackPlayer:'اللاعب الثاني'"),("red:'الأحمر',black:'الأسود'","red:'الأبيض',black:'الأسود'"),
 ("redYou:'Red · You'","redYou:'You'"),("blackComputer:'Black · Computer'","blackComputer:'Computer'"),("redPlayer:'Red · Player one'","redPlayer:'Player 1'"),("blackPlayer:'Black · Player two'","blackPlayer:'Player 2'"),("red:'Red',black:'Black'","red:'White',black:'Black'"),
 ("redYou:'Rouge · Vous'","redYou:'Vous'"),("blackComputer:'Noir · Ordinateur'","blackComputer:'Ordinateur'"),("redPlayer:'Rouge · Joueur 1'","redPlayer:'Joueur 1'"),("blackPlayer:'Noir · Joueur 2'","blackPlayer:'Joueur 2'"),("red:'Rouge',black:'Noir'","red:'Blanc',black:'Noir'"),
 ("أسر الأحمر:","أسر الأبيض:"),("Red captures:","White captures:"),("Prises rouges :","Prises blanches :"),("مربعاً أخضر للحركة أو دائرة صفراء للأسر","نقطة للحركة أو دائرة للأسر"),("a green dot to move or a yellow ring to capture","a dot to move or a ring to capture"),("un point vert pour bouger ou un cercle jaune pour prendre","un point pour bouger ou un cercle pour prendre")]:
    rep(o,n)
for sym in ["↻ ","↶ ","⟳ ","♪ ","📖 "]:
    assert sym in script; script=script.replace("'"+sym,"'")

# ---------- v3: engine fixes (authorised: multi-capture bug, conservation guard, match clock) ----------
BLOCK = r"""
/* ===== Conservation Guard: external read-only verification of piece conservation ===== */
const guardLog=[];
function gSummary(b){const s={n:0,w:0,b:0,wk:0,bk:0,bad:0};for(let r=0;r<8;r++)for(let c=0;c<8;c++){const v=b[r][c];if(!v)continue;if(![1,-1,2,-2].includes(v)||(r+c)%2===0)s.bad++;s.n++;if(v>0){s.w++;if(v===2)s.wk++}else{s.b++;if(v===-2)s.bk++}}return s}
function gExpectStep(b,from,to,victim){const e=copyBoard(b);let p=e[from[0]][from[1]];e[from[0]][from[1]]=0;if(victim)e[victim[0]][victim[1]]=0;if(Math.abs(p)===1&&((p===1&&to[0]===0)||(p===-1&&to[0]===7)))p*=2;e[to[0]][to[1]]=p;return e}
function gCompare(exp,act,ctx){const d=[];for(let r=0;r<8;r++)for(let c=0;c<8;c++)if(exp[r][c]!==act[r][c])d.push({r,c,expected:exp[r][c],actual:act[r][c]});const se=gSummary(exp),sa=gSummary(act);const ok=!d.length&&sa.bad===0&&JSON.stringify(se)===JSON.stringify(sa);if(!ok){const rec={ctx,diffs:d,expected:se,actual:sa};guardLog.push(rec);console.error('[ConservationGuard]',JSON.stringify(rec))}return ok}
function guardStep(before,from,to,victim,after,ctx){if(victim){const v=before[victim[0]][victim[1]],m=before[from[0]][from[1]];if(!v||side(v)===side(m)){guardLog.push({ctx,bad:'invalid victim',victim});console.error('[ConservationGuard] invalid victim');return false}}return gCompare(gExpectStep(before,from,to,victim),after,ctx)}
function guardMove(before,m){let cur=before,f=m.from;for(let i=0;i<m.path.length;i++){const part={from:m.from,path:m.path.slice(0,i+1),captures:m.captures.slice(0,i+1),promote:false};const act=applyMove(before,part);const vic=m.captures[i]||null;if(vic){const v=cur[vic[0]][vic[1]];if(!v||side(v)===side(cur[f[0]][f[1]])){guardLog.push({ctx:{who:'ai',step:i},bad:'invalid victim'});console.error('[ConservationGuard] invalid victim');return false}}const exp=gExpectStep(cur,f,m.path[i],vic);if(!gCompare(exp,act,{who:'ai',step:i}))return false;cur=exp;f=m.path[i]}return true}
function guardHalt(prev){board=prev;selected=null;activeMoves=[];stepIndex=0;thinking=false;aiToken++;gameOver=true;winner=0;halted=true;endReason='guard';clockHalt();render()}
/* ===== Match clock: wall-clock based, one timer reference, token-protected ===== */
const clock={limit:0,rem:[0,0],active:0,last:0,live:false,timer:null};
const cIdx=s=>s===1?0:1;
const onClock=()=>{try{window.__crOnClock&&window.__crOnClock()}catch(e){}};
function clockCharge(){if(!clock.active)return;const now=Date.now();const el=Math.max(0,now-clock.last);clock.last=now;clock.rem[cIdx(clock.active)]-=el}
function clockHalt(){clearTimeout(clock.timer);clock.timer=null;clock.active=0;onClock()}
function clockSchedule(){clearTimeout(clock.timer);clock.timer=null;if(!clock.active||gameOver)return;const id=matchId;const ms=Math.max(0,Math.min(250,clock.rem[cIdx(clock.active)]));clock.timer=setTimeout(()=>{if(id!==matchId)return;clockTick()},ms)}
function flagTime(lost){if(gameOver||timeUp)return;timeUp=true;endReason='time';gameOver=true;winner=-lost;aiToken++;thinking=false;selected=null;activeMoves=[];stepIndex=0;clockHalt();render()}
function clockTick(){if(!clock.live||!clock.active||gameOver){onClock();return}clockCharge();const i=cIdx(clock.active);if(clock.rem[i]<=0){clock.rem[i]=0;flagTime(clock.active);return}onClock();clockSchedule()}
function clockMoverExpired(){if(!clock.live||!clock.active)return false;clockCharge();const i=cIdx(clock.active);if(clock.rem[i]<=0){clock.rem[i]=0;flagTime(clock.active);return true}return false}
function clockSwitch(){if(!clock.live)return;clock.active=turn;clock.last=Date.now();clockSchedule();onClock()}
function clockReset(){clearTimeout(clock.timer);clock.timer=null;clock.rem=[clock.limit,clock.limit];clock.active=0;if(clock.live&&clock.limit>0){clock.active=1;clock.last=Date.now();clockSchedule()}onClock()}
function clockRemAI(){return clock.live&&clock.active===-1?Math.max(0,clock.rem[1]-(Date.now()-clock.last)):Infinity}
document.addEventListener('visibilitychange',()=>{if(!document.hidden)clockTick()});
"""
rep("function reset(){aiToken++;thinking=false;", BLOCK+"function reset(){matchId++;timeUp=false;halted=false;endReason='';aiToken++;thinking=false;")
rep("repetitions[posKey()]=1;render()}\nfunction choosePiece","repetitions[posKey()]=1;clockReset();render()}\nfunction choosePiece")
rep("soundEnabled=true,audioCtx=null;","soundEnabled=true,audioCtx=null,endReason='',timeUp=false,halted=false,matchId=0;")
# (1) root-cause fix: applyMove left a piece on every intermediate landing square
rep("for(let i=0;i<m.path.length;i++){const [nr,nc]=m.path[i];if(m.captures[i]){","for(let i=0;i<m.path.length;i++){out[r][c]=0;const [nr,nc]=m.path[i];if(m.captures[i]){")
# guard hooks
rep("function makeHumanStep(nr,nc,options){if(stepIndex===0&&!turnSnapshotPushed)","function makeHumanStep(nr,nc,options){const _gb=copyBoard(board);if(stepIndex===0&&!turnSnapshotPushed)")
rep("board[nr][nc]=p;noProgress=(didCapture||wasMan)?0:noProgress+1;","board[nr][nc]=p;if(!guardStep(_gb,[r,c],[nr,nc],victim||null,board,{who:'human',step:stepIndex})){guardHalt(_gb);return}noProgress=(didCapture||wasMan)?0:noProgress+1;")
rep("const p=board[m.from[0]][m.from[1]];board=applyMove(board,m);","const p=board[m.from[0]][m.from[1]];const _gb=copyBoard(board);if(!guardMove(_gb,m)){guardHalt(_gb);return}board=applyMove(board,m);")
# clock hooks
rep("function onCell(r,c){if(gameOver||thinking","function onCell(r,c){clockTick();if(gameOver||thinking")
rep("setTimeout(()=>{if(token!==aiToken||gameOver||turn!==-1||mode!=='ai')return;const m=chooseAI();if(token!==aiToken||gameOver||turn!==-1)return;","setTimeout(()=>{clockTick();if(token!==aiToken||gameOver||turn!==-1||mode!=='ai')return;const m=chooseAI();clockTick();if(token!==aiToken||gameOver||turn!==-1)return;")
rep("deadline:Date.now()+cfg.ms","deadline:Date.now()+Math.min(cfg.ms,clockRemAI())")
rep("function afterTurn(){const key=posKey();repetitions[key]=(repetitions[key]||0)+1;if(repetitions[key]>=3){gameOver=true;winner=0;render();return}if(noProgress>=80){gameOver=true;winner=0;render();return}legalMoves=generateMoves(board,turn);if(!legalMoves.length){gameOver=true;winner=-turn;render();return}render();",
    "function afterTurn(){if(clockMoverExpired())return;const key=posKey();repetitions[key]=(repetitions[key]||0)+1;if(repetitions[key]>=3){gameOver=true;winner=0;clockHalt();render();return}if(noProgress>=80){gameOver=true;winner=0;clockHalt();render();return}legalMoves=generateMoves(board,turn);if(!legalMoves.length){gameOver=true;winner=-turn;clockHalt();render();return}clockSwitch();render();")
rep("function undo(){if(!undoStack.length||thinking)return;","function undo(){if(!undoStack.length||thinking||timeUp||halted)return;")
# end-of-match texts
rep("if(gameOver){$('endTitle').textContent=winner===0?tr('draw'):tr('win',{side:tr(winner===1?'red':'black')});$('endSub').textContent=winner===0?tr('drawSub'):tr('winSub')}",
    "if(gameOver){$('endTitle').textContent=endReason==='guard'?tr('guardTitle'):(winner===0?tr('draw'):tr('win',{side:tr(winner===1?'red':'black')}));$('endSub').textContent=endReason==='guard'?tr('guardSub'):endReason==='time'?tr('timeSub'):(winner===0?tr('drawSub'):tr('winSub'))}")
rep("howTo:'اختر قطعة","timeSub:'انتهى الوقت.',guardTitle:'خطأ في حالة الرقعة',guardSub:'أُوقفت المباراة لحماية سلامة القطع. ابدأ لعبة جديدة.',howTo:'اختر قطعة")
rep("howTo:'Select a piece","timeSub:'Time is up.',guardTitle:'Board state error',guardSub:'The match was stopped to protect piece integrity. Start a new game.',howTo:'Select a piece")
rep("howTo:'Sélectionnez un pion","timeSub:'Le temps est écoulé.',guardTitle:'Erreur d’état du plateau',guardSub:'La partie a été arrêtée pour protéger l’intégrité des pièces. Lancez une nouvelle partie.',howTo:'Sélectionnez un pion")

# report leftovers that still name colours/hints
for w in ['الأحمر','Red','Rouge','أخضر','green','vert','صفراء','yellow','jaune','الأخضر']:
    c=script.count(w)
    if c: print('LEFTOVER',w,c)
head='<!DOCTYPE html>\n<html lang="ar" dir="rtl">\n<head>\n<meta charset="UTF-8">\n<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">\n<meta name="theme-color" content="#262421">\n<title>Checkers Royale</title>\n<style>\n'+open('tools/ui.css',encoding='utf8').read()+'</style>\n</head>\n<body data-view="menu">\n'
out=head+open('tools/shell.html',encoding='utf8').read()+'<script>'+script+'</script>\n<script>\n'+open('tools/ui.js',encoding='utf8').read()+'</script>\n</body>\n</html>\n'
open(root+'assets/index.html','w',encoding='utf8').write(out)
# test-only build: adds a state-setting harness; NEVER packaged in the APK
TEST="const _oldApply=(b,m)=>{const out=copyBoard(b);let [r,c]=m.from,p=out[r][c];out[r][c]=0;for(let i=0;i<m.path.length;i++){const [nr,nc]=m.path[i];if(m.captures[i]){const [cr,cc]=m.captures[i];out[cr][cc]=0}if(Math.abs(p)===1&&((p===1&&nr===0)||(p===-1&&nr===7)))p*=2;out[nr][nc]=p;r=nr;c=nc}return out};window.__crTest={set(o){board=o.board.map(r=>r.slice());turn=o.turn??1;captured=o.captured||{red:0,black:0};noProgress=o.noProgress||0;gameOver=false;winner=0;selected=null;activeMoves=[];stepIndex=0;thinking=false;turnSnapshotPushed=false;undoStack=[];lastMove=null;repetitions={};legalMoves=generateMoves(board,turn);repetitions[posKey()]=1;aiToken++;render()},posKey:(b,p)=>posKey(b,p),moves:(b,p)=>generateMoves(b,p),legal:()=>legalMoves.map(m=>({from:m.from,path:m.path,caps:m.captures.length})),chooseAI:()=>chooseAI(),setDiff:d=>{difficulty=d},apply:(b,m)=>applyMove(b,m),afterTurn:()=>afterTurn(),setRep:(k,n)=>{repetitions[k]=n},setNoProgress:n=>{noProgress=n},setClock:(a,b)=>{clock.rem=[a,b];clock.last=Date.now();clockSchedule();onClock()},flag:x=>flagTime(x),ai:()=>startAI(),slowAI:ms=>{const o=chooseAI;chooseAI=function(){const t=Date.now();while(Date.now()-t<ms);return o()}},applyOld:(b,m)=>_oldApply(b,m),breakApply:()=>{applyMove=_oldApply},mode:x=>{mode=x},diff:x=>{difficulty=x}};\n})();"
j=script.rindex('})();'); tscript=script[:j]+TEST+script[j+5:]
import os; os.makedirs('tests',exist_ok=True)
open('tests/index.test.html','w',encoding='utf8').write(out.replace('<script>'+script+'</script>','<script>'+tscript+'</script>'))
print('index.html',len(out))
