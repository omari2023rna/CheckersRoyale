(()=>{
'use strict';
const $=id=>document.getElementById(id), cr=window.__cr, body=document.body, menu=$('menu');
const D={
ar:{start:'ابدأ اللعب',settings:'الإعدادات',how:'طريقة اللعب',about:'حول اللعبة',back:'رجوع',setupTitle:'لعبة جديدة',vsAI:'ضد الكمبيوتر',vsAId:'اختر مستوى الكمبيوتر من ستة مستويات',pvp:'لاعبان',pvpd:'على نفس الجهاز',level:'قوة الكمبيوتر',play:'ابدأ',language:'اللغة',sound:'الصوت',on:'تشغيل',off:'إيقاف',exit:'خروج',time:'مدة المباراة',min:'د',custom:'مخصص',hint:'دقائق صحيحة من 1 إلى 180',err:'أدخل عدداً صحيحاً من 1 إلى 180',xTitle:'مغادرة المباراة؟',xText:'إذا خرجت إلى القائمة الرئيسية فستنتهي المباراة الحالية.',xLeave:'الخروج إلى القائمة',xStay:'متابعة اللعب',aboutText:'داما 8×8 مع الملك الطائر والأسر الإجباري.<br>ست مستويات للكمبيوتر، ولاعبان على جهاز واحد، وثلاث لغات.<br>تعمل بالكامل دون إنترنت.'},
en:{start:'Start Game',settings:'Settings',how:'How to Play',about:'About',back:'Back',setupTitle:'New Game',vsAI:'vs Computer',vsAId:'Choose one of six computer levels',pvp:'Two Players',pvpd:'On the same device',level:'Computer level',play:'Play',language:'Language',sound:'Sound',on:'On',off:'Off',exit:'Exit',time:'Match time',min:'min',custom:'Custom',hint:'Whole minutes, 1 to 180',err:'Enter a whole number from 1 to 180',xTitle:'Leave the match?',xText:'If you exit to the main menu, the current match will end.',xLeave:'Exit to menu',xStay:'Continue playing',aboutText:'8×8 checkers with flying kings and mandatory capture.<br>Six computer levels, two players on one device, three languages.<br>Works completely offline.'},
fr:{start:'Start Game',settings:'Paramètres',how:'Règles du jeu',about:'À propos',back:'Retour',setupTitle:'Nouvelle partie',vsAI:'Contre l’ordinateur',vsAId:'Choisissez parmi six niveaux',pvp:'Deux joueurs',pvpd:'Sur le même appareil',level:'Niveau de l’ordinateur',play:'Jouer',language:'Langue',sound:'Son',on:'Activé',off:'Désactivé',exit:'Quitter',time:'Durée de la partie',min:'min',custom:'Perso',hint:'Minutes entières, de 1 à 180',err:'Entrez un entier de 1 à 180',xTitle:'Quitter la partie ?',xText:'Si vous retournez au menu principal, la partie en cours sera terminée.',xLeave:'Quitter vers le menu',xStay:'Continuer à jouer',aboutText:'Dames 8×8 avec dames volantes et prise obligatoire.<br>Six niveaux, deux joueurs sur un appareil, trois langues.<br>Fonctionne entièrement hors ligne.'}
};
D.fr.start='Commencer';
const L=()=>$('language').value||'ar', t=k=>(D[L()]||D.en)[k];
const KEY='checkersRoyale.v3';
let selTime='10',customVal='';
const TIMES=['3','5','10','15','30','custom'];
const validCustom=v=>/^\d+$/.test(v)&&+v>=1&&+v<=180;
const chosenMinutes=()=>selTime==='custom'?(validCustom(customVal)?parseInt(customVal,10):null):parseInt(selTime,10);
const fire=el=>el.dispatchEvent(new Event('change',{bubbles:true}));
let selMode=$('mode').value, selLvl=$('difficulty').value;
const save=()=>{try{localStorage.setItem(KEY,JSON.stringify({time:selTime,custom:customVal,lang:L(),mode:$('mode').value,lvl:$('difficulty').value,sound:cr.isSound()}))}catch(e){}};
// board coordinates (static: the board is never flipped in this UI)
(()=>{const c=$('coords'),f='abcdefgh';const fr=document.createDocumentFragment();for(let r=0;r<8;r++)for(let k=0;k<8;k++){const dark=(r+k)%2===1,cell=document.createElement('div');if(k===0){const s=document.createElement('span');s.className='rk '+(dark?'on-d':'on-l');s.textContent=8-r;cell.appendChild(s)}if(r===7){const s=document.createElement('span');s.className='fl '+(dark?'on-d':'on-l');s.textContent=f[k];cell.appendChild(s)}fr.appendChild(cell)}c.replaceChildren(fr)})();
// ---- clocks
function fmt(ms){const s=Math.max(0,Math.ceil(ms/1000));if(s>3600){const h=Math.floor(s/3600),m=Math.floor(s%3600/60),x=s%60;return h+':'+String(m).padStart(2,'0')+':'+String(x).padStart(2,'0')}const m=Math.floor(s/60),x=s%60;return String(m).padStart(2,'0')+':'+String(x).padStart(2,'0')}
function paintClocks(){const c=cr.clockInfo();const set=(id,i,sd)=>{const e=$(id);if(!c.live){e.textContent='--:--';e.className='clock';return}const ms=c.rem[i];e.textContent=fmt(ms);e.className='clock'+(c.active===sd?' run':'')+(ms<20000?' low':'')};set('redClock',0,1);set('blackClock',1,-1)}
window.__crOnClock=paintClocks;window.__crFmt=fmt;
// ---- game bars
function paintGame(){
 const s=cr.state(),ai=s.mode==='ai';
 const tray=(id,n,cls)=>{const e=$(id);e.replaceChildren();for(let i=0;i<Math.min(n,12);i++){const d=document.createElement('i');d.className=cls;e.appendChild(d)}};
 tray('redTray',s.captured.black,'b');tray('blackTray',s.captured.red,'w');
 const d=s.captured.black-s.captured.red;
 $('redDiff').textContent=d>0?'+'+d:'';$('blackDiff').textContent=d<0?'+'+(-d):'';
 const lv=$('difficulty').selectedOptions[0];let top=ai&&lv?lv.textContent:'',bot='';
 if(!s.gameOver){if(s.thinking)top=cr.tr('thinking');else if(s.stepIndex>0){if(s.turn===1)bot=cr.tr('continueCapture');else top=cr.tr('continueCapture')}}
 $('blackSub').textContent=top;$('redSub').textContent=bot;$('exitBtn').textContent=t('exit');
 paintClocks();$('xTitle').textContent=t('xTitle');$('xText').textContent=t('xText');$('xLeave').textContent=t('xLeave');$('xStay').textContent=t('xStay');
}
new MutationObserver(paintGame).observe($('statusText'),{childList:true});
// ---- menu
function showM(id){menu.querySelectorAll('.m-screen').forEach(s=>s.classList.toggle('show',s.id===id))}
function chips(){const box=$('lvlChips'),sel=$('difficulty');box.replaceChildren();[...sel.options].forEach(o=>{const b=document.createElement('button');b.type='button';b.className='m-chip'+(o.value===selLvl?' on':'');b.textContent=o.textContent;b.onclick=()=>{selLvl=o.value;chips()};box.appendChild(b)})}
function timeChips(){const box=$('timeChips');box.replaceChildren();TIMES.forEach(v=>{const b=document.createElement('button');b.type='button';b.className='m-chip'+(v===selTime?' on':'');b.dataset.v=v;b.textContent=v==='custom'?t('custom'):v+' '+t('min');b.onclick=()=>{selTime=v;paintMenu();save()};box.appendChild(b)});
 $('customBox').style.display=selTime==='custom'?'':'none';const ok=selTime!=='custom'||validCustom(customVal);const inp=$('customMin');const bad=selTime==='custom'&&customVal!==''&&!validCustom(customVal);inp.classList.toggle('bad',bad);
 const h=$('customHint');h.textContent=bad?t('err'):t('hint');h.classList.toggle('err',bad);$('mPlay').classList.toggle('dis',!ok)}
function paintMenu(){
 menu.querySelectorAll('[data-m]').forEach(e=>e.textContent=t(e.dataset.m));
 $('oAI').classList.toggle('on',selMode==='ai');$('oPVP').classList.toggle('on',selMode==='pvp');$('lvlCard').style.display=selMode==='ai'?'':'none';
 chips();timeChips();menu.querySelectorAll('#langChips .m-chip').forEach(b=>b.classList.toggle('on',b.dataset.l===L()));
 $('mSound').textContent=cr.isSound()?t('on'):t('off');$('mSound').classList.toggle('on',cr.isSound());
 $('howText').innerHTML=cr.tr('rules');$('aboutText').innerHTML=t('aboutText');paintGame();
}
$('mStart').onclick=()=>{selMode=$('mode').value;selLvl=$('difficulty').value;showM('s-setup');paintMenu()};
$('mSettings').onclick=()=>{showM('s-settings');paintMenu()};
$('mHow').onclick=()=>{showM('s-how');paintMenu()};
$('mAbout').onclick=()=>{showM('s-about');paintMenu()};
$('oAI').onclick=()=>{selMode='ai';paintMenu()};$('oPVP').onclick=()=>{selMode='pvp';paintMenu()};
menu.querySelectorAll('[data-back]').forEach(b=>b.onclick=()=>{showM('s-main');paintMenu()});
menu.querySelectorAll('#langChips .m-chip').forEach(b=>b.onclick=()=>{const s=$('language');s.value=b.dataset.l;fire(s);save();paintMenu()});
$('mSound').onclick=()=>{$('sound').click();save();paintMenu()};
$('customMin').addEventListener('input',e=>{customVal=e.target.value;timeChips();save()});
$('mPlay').onclick=()=>{const mins=chosenMinutes();if(mins===null||!(Number.isInteger(mins)&&mins>=1&&mins<=180))return;const m=$('mode');m.value=selMode;fire(m);const d=$('difficulty');d.value=selLvl;fire(d);$('newGame').click();cr.startClock(mins);save();body.dataset.view='game';paintGame()};
// ---- exit dialog (never changes the match unless "Exit to menu" is chosen)
let xTimer=null;const modal=$('exitModal');
function closeExit(){clearInterval(xTimer);modal.classList.remove('show')}
function openExit(){if(body.dataset.view!=='game'||modal.classList.contains('show'))return;const go=()=>modal.classList.add('show');
 if(cr.state().thinking){clearInterval(xTimer);xTimer=setInterval(()=>{if(!cr.state().thinking){clearInterval(xTimer);go()}},30)}else go()}
$('exitBtn').onclick=openExit;$('xStay').onclick=closeExit;
$('xLeave').onclick=()=>{closeExit();$('newGame').click();cr.stopClock();body.dataset.view='menu';showM('s-main');paintMenu()};
window.__crBack=()=>{if(modal.classList.contains('show')){closeExit();return true}if(body.dataset.view==='game'){openExit();return true}if(!$('s-main').classList.contains('show')){showM('s-main');paintMenu();return true}return false};
$('language').addEventListener('change',()=>{paintMenu();save()});
// ---- restore saved settings
try{const s=JSON.parse(localStorage.getItem(KEY)||'null');if(s){if(TIMES.includes(s.time))selTime=s.time;if(typeof s.custom==='string'&&/^\d{0,3}$/.test(s.custom)){customVal=s.custom;$('customMin').value=customVal}if(['ar','en','fr'].includes(s.lang)){$('language').value=s.lang;fire($('language'))}if(s.lvl){$('difficulty').value=s.lvl;fire($('difficulty'))}if(s.mode){$('mode').value=s.mode;fire($('mode'))}if(s.sound===false&&cr.isSound())$('sound').click()}}catch(e){}
selMode=$('mode').value;selLvl=$('difficulty').value;paintMenu();
})();
