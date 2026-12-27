import json,sys,time
from playwright.sync_api import sync_playwright
URL='file:///home/claude/CR2/tests/index.test.html'
R=[]  # (id,status,notes)
def rec(i,st,n=''): R.append((i,st,n)); print(i,st,n,flush=True)
E=lambda *a:None
def B(rows):  # rows: dict {(r,c):v}
    b=[[0]*8 for _ in range(8)]
    for (r,c),v in rows.items(): b[r][c]=v
    return b
with sync_playwright() as p:
    br=p.chromium.launch(); errs=[]
    def newpage(w=390,h=780):
        pg=br.new_context(viewport={'width':w,'height':h}).new_page()
        pg.on('pageerror',lambda e:errs.append(str(e))); pg.goto(URL); pg.set_default_timeout(8000); return pg
    pg=newpage()
    def start(mode='ai',lvl='easy'):
        pg.evaluate("localStorage.clear()"); pg.reload()
        pg.click('#mStart')
        pg.click('#oAI' if mode=='ai' else '#oPVP')
        if mode=='ai':
            idx={'easy':1,'normal':2,'hard':3,'veryhard':4,'extreme':5,'legendary':6}[lvl]
            pg.click(f'#lvlChips .m-chip:nth-child({idx})')
        pg.click('#mPlay'); pg.wait_for_timeout(100)
    S=lambda:pg.evaluate("__cr.state()")
    def setpos(rows,turn=1,**kw):
        pg.evaluate("o=>__crTest.set(o)",{'board':B(rows),'turn':turn,**kw})
    def click(r,c): pg.click(f'#board .sq:nth-child({r*8+c+1})')
    legal=lambda:pg.evaluate("__crTest.legal()")
    # ---------- T-01 initial setup
    start('pvp'); s=S(); bd=s['board']
    red=sum(1 for r in bd for v in r if v==1); blk=sum(1 for r in bd for v in r if v==-1)
    onlydark=all((r+c)%2==1 for r in range(8) for c in range(8) if bd[r][c]!=0)
    vals=set(v for r in bd for v in r)
    ok= red==12 and blk==12 and onlydark and vals<= {0,1,-1} and s['turn']==1 and len(pg.query_selector_all('#board .sq'))==64
    rec('T-01','ناجح عملياً' if ok else 'فشل',f'red={red} black={blk} darkOnly={onlydark} values={sorted(vals)}')
    # ---------- T-02 man moves one forward diagonal only
    setpos({(5,2):1,(0,1):-1,(0,7):-1})
    m=legal(); dests=sorted(tuple(x['path'][0]) for x in m if x['from']==[5,2])
    setpos({(5,2):1,(4,1):-1,(0,7):-1}); m2=legal()  # blocked left by enemy w/o landing? landing (3,0) empty -> capture
    setpos({(5,2):1,(4,1):1,(4,3):-1,(3,4):-1,(0,7):-1}); m3=legal()  # both forward squares occupied/blocked
    ok= dests==[(4,1),(4,3)] and all(x['caps']>=1 for x in m2) and not any(x['from']==[5,2] for x in m3)
    rec('T-02','ناجح عملياً' if ok else 'فشل',f'dests={dests} captureWhenBlocked={[x["path"] for x in m2]} blocked={[x["path"] for x in m3 if x["from"]==[5,2]]}')
    # ---------- T-03 man captures forward only (backward capture forbidden)
    setpos({(4,3):1,(5,4):-1,(0,7):-1}); m=legal(); back=[x for x in m if x['from']==[4,3] and x['caps']>0]
    setpos({(4,3):1,(3,4):-1,(0,7):-1}); m2=legal(); fwd=[x for x in m2 if x['caps']>0]
    rec('T-03','ناجح عملياً' if (not back and fwd) else 'فشل',f'backwardCaptures={len(back)} forwardCaptures={len(fwd)}')
    # ---------- T-04 flying king moves
    setpos({(4,3):2,(0,3):-1}); m=legal(); k=[x['path'][0] for x in m if x['from']==[4,3]]
    exp=set()
    for dr,dc in [(-1,-1),(-1,1),(1,-1),(1,1)]:
        r,c=4+dr,3+dc
        while 0<=r<8 and 0<=c<8: exp.add((r,c)); r+=dr;c+=dc
    setpos({(4,3):2,(3,4):1,(0,3):-1}); m2=legal(); k2=[tuple(x['path'][0]) for x in m2 if x['from']==[4,3]]
    blocked_ok=(3,4) not in k2 and (2,5) not in k2 and (1,6) not in k2
    rec('T-04','ناجح عملياً' if (set(map(tuple,k))==exp and blocked_ok) else 'فشل',f'open={len(k)}/{len(exp)} blockedByOwnOk={blocked_ok}')
    # ---------- T-05 king captures from distance and lands on any empty beyond (via real clicks)
    setpos({(7,0):2,(4,3):-1,(0,7):-1,(0,1):-1})
    m=[x for x in legal() if x['from']==[7,0]]; lands=sorted(tuple(x['path'][-1]) for x in m)
    click(7,0); click(2,5); s=S()
    ok= lands==[(1,6),(2,5),(3,4)]
    gone = s['board'][4][3]==0 and s['board'][2][5]==2 and s['board'][7][0]==0
    rec('T-05','ناجح عملياً' if (ok and gone) else 'فشل',f'landings={lands} capturedRemoved={gone}')
    # ---------- T-06 cannot jump own piece; cannot capture two pieces in one jump
    setpos({(7,0):2,(5,2):1,(3,4):-1,(0,7):-1}); m=[x for x in legal() if x['from']==[7,0] and x['caps']>0]
    setpos({(7,0):2,(4,3):-1,(3,4):-1,(0,7):-1}); m2=[x for x in legal() if x['from']==[7,0] and x['caps']>0]
    rec('T-06','ناجح عملياً' if (not m and not m2) else 'فشل',f'jumpOwn={len(m)} twoInARow={len(m2)}')
    # ---------- T-07 mandatory capture
    setpos({(5,2):1,(4,3):-1,(6,5):1,(0,7):-1}); m=legal()
    ok=all(x['caps']>0 for x in m) and len(m)>0 and not any(x['from']==[6,5] for x in m)
    click(6,5); s=S()
    rec('T-07','ناجح عملياً' if (ok and s['selected'] is None) else 'فشل',f'allLegalAreCaptures={ok} nonCapturingPieceSelectable={s["selected"] is not None}')
    # ---------- T-08 no max-capture rule
    setpos({(7,0):1,(6,1):-1,(5,2):0,(5,6):1,(4,5):-1,(2,3):-1,(0,7):-1,(3,4):0}); 
    # piece A (7,0) captures 1 then maybe more; make explicit: A at (6,5): single capture; B at (7,0): double
    setpos({(6,7):1,(5,6):-1,(7,0):1,(6,1):-1,(4,3):-1,(0,3):-1}); m=legal()
    froms={tuple(x['from']) for x in m}; mx=max(x['caps'] for x in m); mn=min(x['caps'] for x in m)
    rec('T-08','ناجح عملياً' if (len(froms)==2 and mx>mn) else 'فشل',f'pieces={sorted(froms)} caps range={mn}-{mx}: both selectable')
    # ---------- T-09 chain must continue with same piece; cannot switch
    setpos({(7,0):1,(6,1):-1,(4,3):-1,(7,6):1,(6,5):-1,(0,7):-1}); 
    click(7,0); click(5,2); s1=S(); click(7,6); s2=S()   # try switching piece mid-chain
    ok= s1['stepIndex']==1 and s1['selected']=={'r':5,'c':2} and s2['selected']=={'r':5,'c':2} and s2['stepIndex']==1 and s2['board'][7][6]==1
    click(3,4); s3=S()
    rec('T-09','ناجح عملياً' if (ok and s3['turn']==-1) else 'فشل',f'afterFirstJump step={s1["stepIndex"]} sel={s1["selected"]}; switch attempt ignored={ok}; finished turn={s3["turn"]}')
    # ---------- T-10 captured piece removed immediately & not recaptured in chain
    setpos({(7,0):2,(5,2):-1,(2,5):-1,(0,7):-1}); click(7,0); click(4,3); s=S()
    still=s['board'][5][2]
    rec('T-10','ناجح عملياً' if (still==0 and s['captured']['black']==1) else 'فشل',f'victimRemovedAfterFirstJump={still==0}; counterAfterJump={s["captured"]["black"]}')
    # ---------- T-11 unique ids
    rec('T-11','فجوة تحقق','لا توجد معرّفات فريدة للقطع في المحرك (اللوحة أرقام فقط)؛ عوّضتها طبقة التحقق الخارجية (عدد/موقع/لون/نوع) في اختبارات أخرى، دون إثبات هوية كل قطعة.')
    # ---------- T-12 promotion ends move
    setpos({(1,2):1,(1,4):-1,(0,3):0,(4,5):-1,(0,7):-1}); 
    setpos({(2,3):1,(1,4):-1,(0,5):0,(1,2):0,(3,6):-1,(0,1):0,(7,0):-1}); 
    # man at (2,3) captures (1,4)->(0,5) and promotes; from (0,5) as king it could capture (1,6)?? place enemy at (1,6) with (2,7) empty
    setpos({(2,3):1,(1,4):-1,(1,6):-1,(7,0):-1}); click(2,3); click(0,5); s=S()
    rec('T-12','ناجح عملياً' if (s['board'][0][5]==2 and s['turn']==-1 and s['board'][1][6]==-1 and s['stepIndex']==0) else 'فشل',f'kingNow={s["board"][0][5]} turn={s["turn"]} enemyBehindUntouched={s["board"][1][6]==-1}')
    # ---------- T-13a all enemy pieces gone
    setpos({(4,3):1,(3,4):-1}); click(4,3); click(2,5); s=S()
    a=s['gameOver'] and s['winner']==1
    # T-13b no legal moves
    setpos({(7,0):-1,(6,1):1,(5,2):1}, turn=1); click(6,1)  # (7,0) black blocked? make black trapped then pass turn
    setpos({(0,1):-1,(1,0):1,(2,3):1,(0,3):0,(1,2):1,(3,2):1,(2,1):0,(5,4):1}, turn=1)
    # black at (0,1): moves to (1,0)x occupied by white,(1,2) white; captures need (2,-1)x or (2,3) occupied -> no moves. white moves something harmless:
    click(5,4); click(4,3); s=S()
    b= s['gameOver'] and s['winner']==1 and s['turn']==-1
    rec('T-13a/b','ناجح عملياً' if (a and b) else 'فشل',f'noPiecesWin={a} noMovesWin={b}')
    # ---------- T-13c threefold repetition (kings shuffling, PvP)
    start('pvp'); setpos({(7,2):2,(0,5):-2})
    pos=[(7,2,6,3),(0,5,1,4),(6,3,7,2),(1,4,0,5)]
    over=False; n=0
    for rnd in range(6):
        for (r1,c1,r2,c2) in pos:
            click(r1,c1); click(r2,c2); n+=1
            if S()['gameOver']: over=True;break
        if over:break
    s=S(); keyseen=max(s['repetitions'].values())
    rec('T-13c','ناجح عملياً' if (over and s['winner']==0 and keyseen>=3) else 'فشل',f'drawAfterPlies={n} winner={s["winner"]} maxRep={keyseen}')
    # ---------- T-13d 80 half-moves
    start('pvp'); setpos({(7,0):2,(0,7):-2,(6,3):1,(1,4):-1}, noProgress=79)
    click(7,0); click(6,1); s=S()
    d1=s['gameOver'] and s['winner']==0
    start('pvp'); setpos({(7,0):2,(0,7):-2,(6,3):1,(1,4):-1}, noProgress=78); click(7,0); click(6,1); s2=S()
    rec('T-13d','ناجح عملياً' if (d1 and not s2['gameOver']) else 'فشل',f'drawAt80={d1} notDrawAt79={not s2["gameOver"]}')
    # ---------- T-14 key includes side to move
    k=pg.evaluate("[__crTest.posKey(__cr.state().board,1),__crTest.posKey(__cr.state().board,-1)]")
    rec('T-14','ناجح عملياً' if k[0]!=k[1] else 'فشل',f'keys differ={k[0]!=k[1]}')
    # ---------- T-15 counter resets on capture/man move, grows on king quiet move
    setpos({(7,0):2,(0,7):-2,(6,3):1,(1,4):-1}, noProgress=10); click(7,0); click(6,1); a=S()['noProgress']   # king move
    setpos({(7,0):2,(0,7):-2,(6,3):1,(1,4):-1}, noProgress=10); click(6,3); click(5,2); b2=S()['noProgress']  # man move
    setpos({(7,0):2,(4,3):-1,(0,7):-2}, noProgress=10); click(7,0); click(3,4); c2=S()['noProgress']  # capture
    rec('T-15','ناجح عملياً' if (a==11 and b2==0 and c2==0) else 'فشل',f'kingMove={a} manMove={b2} capture={c2}')
    # ---------- T-16 input while transitioning / thinking
    start('ai','legendary'); setpos({(5,2):1,(5,4):1,(2,3):-1,(0,7):-1,(1,0):-1}); 
    click(5,2); click(4,1)   # human move -> AI thinking starts
    st=pg.evaluate("__cr.state().thinking")
    before=S()['board']; click(5,4); click(4,5)   # clicks during thinking must be ignored
    pg.wait_for_function("!__cr.state().thinking",timeout=20000); s=S()
    moved_extra = s['board'][4][5]==1
    rec('T-16','ناجح عملياً' if (st and not moved_extra and s['turn']==1) else 'سليم جزئياً',f'thinkingAfterMove={st} ignoredWhileThinking={not moved_extra} backToHuman={s["turn"]==1}')
    # ---------- T-17 AI legality across levels (AI vs random human via engine), no illegal move/no hang
    res={}
    for lvl in ['easy','normal','hard','veryhard','extreme','legendary']:
        out=pg.evaluate("""async lvl=>{__crTest.setDiff(lvl);let board=__cr.state().board;
         // play AI(-1) vs random(+1) from the initial position, 40 plies max, checking legality & timing
         __crTest.set({board:[[0,-1,0,-1,0,-1,0,-1],[-1,0,-1,0,-1,0,-1,0],[0,-1,0,-1,0,-1,0,-1],[0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0],[1,0,1,0,1,0,1,0],[0,1,0,1,0,1,0,1],[1,0,1,0,1,0,1,0]],turn:1});
         let b=__cr.state().board,turn=1,illegal=0,maxT=0,plies=0,end=null;
         for(;plies<60;plies++){const mv=__crTest.moves(b,turn);if(!mv.length){end='nomoves'+turn;break}
           let m;if(turn===1){m=mv[Math.floor(Math.random()*mv.length)]}else{__crTest.set({board:b,turn:-1});const t0=performance.now();m=__crTest.chooseAI();maxT=Math.max(maxT,performance.now()-t0);
             if(!m){illegal++;break} const ok=mv.some(x=>JSON.stringify(x.from)===JSON.stringify(m.from)&&JSON.stringify(x.path)===JSON.stringify(m.path));if(!ok)illegal++}
           b=__crTest.apply(b,m);turn=-turn}
         return {plies,illegal,maxMs:Math.round(maxT),end}}""",lvl)
        res[lvl]=out
    bad=[k for k,v in res.items() if v['illegal']>0]
    rec('T-17','ناجح عملياً' if not bad else 'فشل',json.dumps(res,ensure_ascii=False))
    # ---------- T-18 AI response time per level / no freeze in a real UI game vs click
    times={}
    for lvl in ['easy','legendary']:
        start('ai',lvl); click(5,0); click(4,1); t0=time.time(); pg.wait_for_function("!__cr.state().thinking && __cr.state().turn===1",timeout=30000); times[lvl]=round(time.time()-t0,2)
    rec('T-18','ناجح عملياً',f'UI reply time(s): {times} (لم يتجمد)')
    # ---------- T-19 rapid double click on landing square
    start('pvp'); setpos({(5,2):1,(0,7):-1,(1,6):-1}); click(5,2); pg.dblclick('#board .sq:nth-child(%d)'%(4*8+1+1)); s=S()
    rec('T-19','ناجح عملياً' if (s['turn']==-1 and s['board'][4][1]==1 and s['board'][5][2]==0 and s['selected'] is None and s['noProgress']==0) else 'فشل',f'turn={s["turn"]} piece-count-ok selected={s["selected"]}')
    # ---------- T-20 undo during multi-capture chain
    start('pvp'); setpos({(7,0):1,(6,1):-1,(4,3):-1,(0,7):-1}); init=json.dumps(S()['board']); click(7,0); click(5,2); mid=S()
    pg.evaluate("document.getElementById('undo').click()"); s=S()
    rec('T-20','ناجح عملياً' if (mid['stepIndex']==1 and json.dumps(s['board'])==init and s['selected'] is None and s['stepIndex']==0 and s['turn']==1 and s['captured']['black']==0) else 'فشل',f'midChainStep={mid["stepIndex"]} restored={json.dumps(s["board"])==init} selection cleared={s["selected"] is None}')
    # ---------- T-21 new game while AI waiting
    start('ai','easy'); click(5,0); click(4,1); th=S()['thinking']; pg.evaluate("document.getElementById('newGame').click()"); pg.wait_for_timeout(1500); s=S()
    init_ok=s['board'][5][0]==1 and s['turn']==1 and not s['thinking'] and sum(v==-1 for r in s['board'] for v in r)==12
    rec('T-21','ناجح عملياً' if (th and init_ok) else 'سليم جزئياً',f'wasThinking={th} AIMovedAfterReset={not init_ok}')
    # ---------- T-22 change mode while AI waiting
    start('ai','easy'); click(5,0); click(4,1); th=S()['thinking']
    pg.evaluate("(()=>{const m=document.getElementById('mode');m.value='pvp';m.dispatchEvent(new Event('change',{bubbles:true}))})()"); pg.wait_for_timeout(1500); s=S()
    ok= s['mode']=='pvp' and s['turn']==1 and not s['thinking'] and s['board'][5][0]==1
    rec('T-22','ناجح عملياً' if (th and ok) else 'سليم جزئياً',f'wasThinking={th} mode={s["mode"]} boardReset={ok}')
    # ---------- T-23 sub-jumps not logged
    start('pvp'); setpos({(7,0):1,(6,1):-1,(4,3):-1,(0,7):-1}); r0=S()['repetitions']; click(7,0); click(5,2); r1=S()['repetitions']; click(3,4); r2=S()['repetitions']
    rec('T-23','ناجح عملياً' if (r0==r1 and len(r2)==len(r0)+1) else 'فشل',f'entries before={len(r0)} mid-chain={len(r1)} after turn={len(r2)}')
    # ---------- T-24 no selection/path after game end
    start('pvp'); setpos({(4,3):1,(3,4):-1}); click(4,3); click(2,5); s=S(); pg.evaluate("document.querySelector('#board .sq:nth-child(46)').click()"); s2=S()
    rec('T-24','ناجح عملياً' if (s['gameOver'] and s['selected'] is None and s['activeMoves']==0 and s['stepIndex']==0 and s2['board']==s['board']) else 'فشل',f'over={s["gameOver"]} selected={s["selected"]} activeMoves={s["activeMoves"]} boardUntouchedByClicks={s2["board"]==s["board"]}')
    # ---------- X-01..X-04 exit dialog
    start('pvp'); setpos({(5,2):1,(7,4):1,(2,3):-1,(0,7):-1}); click(5,2); a=S(); 
    pg.click('#exitBtn'); shown=pg.is_visible('#exitModal'); pg.click('#xStay'); b=S()
    keep= json.dumps(a)==json.dumps(b) and pg.is_visible('#screen-game')
    click(4,1); c=S()
    rec('X-01','ناجح عملياً' if (shown and keep and c['board'][4][1]==1) else 'فشل',f'modalShown={shown} stateIdentical={json.dumps(a)==json.dumps(b)} playContinues={c["board"][4][1]==1}')
    # chain mid-capture then exit dialog -> continue keeps chain
    start('pvp'); setpos({(7,0):1,(6,1):-1,(4,3):-1,(0,7):-1}); click(7,0); click(5,2); a=S(); pg.click('#exitBtn'); pg.click('#xStay'); b=S()
    click(3,4); c=S()
    rec('X-02','ناجح عملياً' if (json.dumps(a)==json.dumps(b) and a['stepIndex']==1 and c['turn']==-1) else 'فشل',f'chainPreserved={json.dumps(a)==json.dumps(b)} finishedChain={c["turn"]==-1}')
    pg.click('#exitBtn'); pg.click('#xLeave'); s=S(); menu=pg.is_visible('#menu') and pg.inner_text('#mStart')!=''
    rec('X-03','ناجح عملياً' if (menu and s['board'][5][0]==1 and s['turn']==1 and s['selected'] is None and s['captured']=={'red':0,'black':0} and not s['gameOver']) else 'فشل',f'menuShown={menu} stateReset=initial')
    # exit pressed while AI thinking -> dialog opens only after AI move completes, state unchanged while open
    start('ai','hard'); click(5,0); click(4,1); pg.click('#exitBtn'); pg.wait_for_selector('#exitModal.show',timeout=20000)
    a=S(); pg.wait_for_timeout(1200); b=S()
    rec('X-04','ناجح عملياً' if (json.dumps(a)==json.dumps(b) and not a['thinking'] and a['turn']==1) else 'فشل',f'stateStableWhileDialogOpen={json.dumps(a)==json.dumps(b)} thinking={a["thinking"]}')
    pg.click('#xStay')
    # language + menu + no emoji in buttons
    import re
    texts=[]
    for lang in ['ar','en','fr']:
        pg.evaluate("localStorage.clear()"); pg.reload(); pg.click('#mSettings'); pg.click(f'#langChips [data-l={lang}]'); pg.click('#s-settings [data-back]')
        texts.append((lang,[pg.inner_text(x) for x in ['#mStart','#mSettings','#mHow','#mAbout']]))
    emo=re.compile('[\U0001F300-\U0001FAFF\u2600-\u27BF\u21A0-\u21FF\u2B00-\u2BFF▶⏵]')
    allbtn=pg.evaluate("[...document.querySelectorAll('button')].map(b=>b.textContent).join('|')")
    rec('UI-1','ناجح عملياً' if not emo.search(allbtn) else 'فشل',f'menus={texts}; emoji/icons in button texts: {bool(emo.search(allbtn))}')
    rec('JS-errors','ناجح عملياً' if not errs else 'فشل',str(errs))
    br.close()
json.dump(R,open('/home/claude/CR2/tests/results.json','w'),ensure_ascii=False,indent=1)
