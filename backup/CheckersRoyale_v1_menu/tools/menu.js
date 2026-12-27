(()=>{
'use strict';
const $=id=>document.getElementById(id), menu=$('menu');
const M={
ar:{tag:'الملك الطائر · العب بذكاء',start:'ابدأ اللعب',cont:'متابعة اللعبة',settings:'الإعدادات',how:'طريقة اللعب',about:'حول اللعبة',exit:'خروج',back:'رجوع',setupTitle:'لعبة جديدة',vsAI:'ضد الكمبيوتر',vsAId:'تحدَّ الذكاء الاصطناعي بستة مستويات',pvp:'لاعبان',pvpd:'على نفس الجهاز',level:'قوة الكمبيوتر',play:'ابدأ',language:'اللغة',sound:'الصوت',on:'تشغيل',off:'إيقاف',mode:'نمط اللعب',menuBtn:'☰ القائمة',aboutText:'داما 8×8 مع الملك الطائر والأسر الإجباري.<br>ست مستويات للكمبيوتر، ولاعبان على جهاز واحد، وثلاث لغات.<br>تعمل بالكامل دون إنترنت.'},
en:{tag:'Flying kings · Play smart',start:'Start Game',cont:'Resume Game',settings:'Settings',how:'How to Play',about:'About',exit:'Exit',back:'Back',setupTitle:'New Game',vsAI:'vs Computer',vsAId:'Challenge the AI with six levels',pvp:'Two Players',pvpd:'On the same device',level:'Computer level',play:'Play',language:'Language',sound:'Sound',on:'On',off:'Off',mode:'Game mode',menuBtn:'☰ Menu',aboutText:'8×8 checkers with flying kings and mandatory capture.<br>Six computer levels, two players on one device, three languages.<br>Works completely offline.'},
fr:{tag:'Dames volantes · Jouez avec stratégie',start:'Commencer',cont:'Reprendre la partie',settings:'Paramètres',how:'Règles du jeu',about:'À propos',exit:'Quitter',back:'Retour',setupTitle:'Nouvelle partie',vsAI:'Contre l’ordinateur',vsAId:'Défiez l’IA avec six niveaux',pvp:'Deux joueurs',pvpd:'Sur le même appareil',level:'Niveau de l’ordinateur',play:'Jouer',language:'Langue',sound:'Son',on:'Activé',off:'Désactivé',mode:'Mode de jeu',menuBtn:'☰ Menu',aboutText:'Dames 8×8 avec dames volantes et prise obligatoire.<br>Six niveaux, deux joueurs sur un appareil, trois langues.<br>Fonctionne entièrement hors ligne.'}
};
const L=()=>$('language').value||'ar', t=k=>(M[L()]||M.en)[k];
const cr=window.__cr, KEY='checkersRoyale.v1';
let started=false, selMode=$('mode').value, selLvl=$('difficulty').value;
const save=()=>{try{localStorage.setItem(KEY,JSON.stringify({lang:L(),mode:$('mode').value,lvl:$('difficulty').value,sound:cr.isSound()}))}catch(e){}};
const fire=(el)=>el.dispatchEvent(new Event('change',{bubbles:true}));
function show(id){menu.querySelectorAll('.m-screen').forEach(s=>s.classList.toggle('show',s.id===id))}
function chips(box){const sel=$('difficulty');box.replaceChildren();[...sel.options].forEach(o=>{const b=document.createElement('button');b.className='m-chip'+(o.value===selLvl?' on':'');b.textContent=o.textContent;b.onclick=()=>{selLvl=o.value;sel.value=o.value;fire(sel);save();paint()};box.appendChild(b)})}
function paint(){
  menu.querySelectorAll('[data-m]').forEach(e=>e.innerHTML=t(e.dataset.m));
  $('mContinue').style.display=started?'':'none';
  $('oAI').classList.toggle('on',selMode==='ai');$('oPVP').classList.toggle('on',selMode==='pvp');
  $('lvlCard').style.display=selMode==='ai'?'':'none';
  chips($('lvlChips'));chips($('lvlChips2'));
  menu.querySelectorAll('#langChips .m-chip').forEach(b=>b.classList.toggle('on',b.dataset.l===L()));
  $('mSound').textContent=cr.isSound()?t('on'):t('off');$('mSound').classList.toggle('on',cr.isSound());
  $('sAI').textContent=t('vsAI');$('sPVP').textContent=t('pvp');$('sAI').classList.toggle('on',$('mode').value==='ai');$('sPVP').classList.toggle('on',$('mode').value==='pvp');
  $('howText').innerHTML=cr.tr('rules');$('aboutText').innerHTML=t('aboutText');
  $('openMenu').textContent=t('menuBtn');
  document.documentElement.dir=L()==='ar'?'rtl':'ltr';
}
function open(id){menu.classList.remove('hidden');show(id||'s-main');paint()}
function close(){menu.classList.add('hidden')}
function setMode(m){const sel=$('mode');selMode=m;if(sel.value!==m){sel.value=m;fire(sel)}save();paint()}
$('mStart').onclick=()=>{selMode=$('mode').value;selLvl=$('difficulty').value;show('s-setup');paint()};
$('mContinue').onclick=close;
$('mSettings').onclick=()=>{show('s-settings');paint()};
$('mHow').onclick=()=>{show('s-how');paint()};
$('mAbout').onclick=()=>{show('s-about');paint()};
if(window.Android&&window.Android.exit){$('mExit').style.display='';$('mExit').onclick=()=>window.Android.exit()}
$('oAI').onclick=()=>{selMode='ai';paint()};$('oPVP').onclick=()=>{selMode='pvp';paint()};
$('mPlay').onclick=()=>{setMode(selMode);const d=$('difficulty');d.value=selLvl;fire(d);$('newGame').click();started=true;save();close()};
$('sAI').onclick=()=>setMode('ai');$('sPVP').onclick=()=>setMode('pvp');
menu.querySelectorAll('[data-back]').forEach(b=>b.onclick=()=>{show('s-main');paint()});
menu.querySelectorAll('#langChips .m-chip').forEach(b=>b.onclick=()=>{const s=$('language');s.value=b.dataset.l;fire(s);save();paint()});
$('mSound').onclick=()=>{$('sound').click();save();paint()};
$('language').addEventListener('change',()=>{paint();save()});
$('openMenu').onclick=()=>{started=true;open('s-main')};
window.__crBack=()=>{if(menu.classList.contains('hidden')){open('s-main');return true}if(!$('s-main').classList.contains('show')){show('s-main');return true}return false};
// restore saved settings
try{const s=JSON.parse(localStorage.getItem(KEY)||'null');if(s){if(M[s.lang]){$('language').value=s.lang;fire($('language'))}if(s.lvl){$('difficulty').value=s.lvl;fire($('difficulty'))}if(s.mode){$('mode').value=s.mode;fire($('mode'))}if(s.sound===false&&cr.isSound())$('sound').click()}}catch(e){}
selMode=$('mode').value;selLvl=$('difficulty').value;
open('s-main');
})();
