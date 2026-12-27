import json
from playwright.sync_api import sync_playwright
JS="""async ({lvl,games,plies})=>{
 const sleep=ms=>new Promise(r=>setTimeout(r,ms)),cells=()=>document.querySelectorAll('#board .sq');
 const click=(r,c)=>cells()[r*8+c].click();
 const sel=document.getElementById('difficulty');sel.value=lvl;sel.dispatchEvent(new Event('change',{bubbles:true}));
 let viol=[],aiMoves=0,humanSteps=0,multi=0,promo=0,ended=0;
 const check=(tag)=>{const s=__cr.state(),b=s.board;let w=0,k=0,bad=0;for(let r=0;r<8;r++)for(let c=0;c<8;c++){const v=b[r][c];if(!v)continue;if(![1,-1,2,-2].includes(v)||(r+c)%2===0)bad++;v>0?w++:k++}
   if(w!==12-s.captured.red||k!==12-s.captured.black||bad)viol.push({tag,w,k,cap:s.captured,bad})};
 for(let g=0;g<games;g++){document.getElementById('newGame').click();
  for(let p=0;p<plies;p++){let s=__cr.state();if(s.gameOver){ended++;break}
   if(s.turn===1){const mv=__crTest.legal();if(!mv.length)break;const m=mv[Math.floor(Math.random()*mv.length)];if(m.caps>1)multi++;
     click(m.from[0],m.from[1]);for(const st of m.path){click(st[0],st[1]);humanSteps++;check('human g'+g+' p'+p)}}
   else{let t=0;while(true){await sleep(15);s=__cr.state();if(!s.thinking&&(s.turn===1||s.gameOver))break;if(++t>1500){viol.push({tag:'ai hang'});return {viol,aiMoves,humanSteps,multi,ended}}}aiMoves++;check('ai g'+g+' p'+p)}
  }}
 return {viol,aiMoves,humanSteps,multi,ended,guard:__cr.guardLog.length}}"""
out={}
with sync_playwright() as p:
    b=p.chromium.launch(); pg=b.new_context(viewport={'width':390,'height':780}).new_page(); errs=[]
    pg.on('pageerror',lambda e:errs.append(str(e))); pg.goto('file:///home/claude/CR2/tests/index.test.html')
    pg.click('#mStart'); pg.click('#oAI'); pg.click('#timeChips .m-chip:nth-child(6)'); pg.fill('#customMin','180'); pg.click('#mPlay')
    for lvl,g in [('easy',10),('normal',8),('hard',5),('veryhard',3),('extreme',2),('legendary',2)]:
        r=pg.evaluate(JS,{'lvl':lvl,'games':g,'plies':70}); out[lvl]=r; print(lvl,{k:(v if k!='viol' else len(v)) for k,v in r.items()},flush=True)
        if r['viol']: print(r['viol'][:3])
    print('errors',errs); out['errors']=errs; b.close()
json.dump(out,open('/home/claude/CR2/tests/results_soak.json','w'),ensure_ascii=False,indent=1)
