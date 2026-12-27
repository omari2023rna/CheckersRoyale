import json,sys,time
from playwright.sync_api import sync_playwright
URL='file:///home/claude/CR2/tests/index.test.html'
R=[]
def rec(i,ok,n=''): R.append((i,'ناجح عملياً' if ok else 'فشل',n)); print(i,'OK' if ok else 'FAIL',str(n)[:260],flush=True)
def B(rows):
    b=[[0]*8 for _ in range(8)]
    for (r,c),v in rows.items(): b[r][c]=v
    return b
with sync_playwright() as p:
    br=p.chromium.launch(); errs=[]
    def newpage():
        pg=br.new_context(viewport={'width':390,'height':780}).new_page()
        pg.on('pageerror',lambda e:errs.append(str(e))); pg.on('console',lambda m:m.type=='error' and 'ConservationGuard' not in m.text and errs.append(m.text))
        pg.goto(URL); pg.set_default_timeout(8000); return pg
    pg=newpage()
    def start(mode='pvp',lvl='easy',t=3,custom=None):
        pg.evaluate("localStorage.clear()"); pg.reload(); pg.click('#mStart'); pg.click('#oAI' if mode=='ai' else '#oPVP')
        if mode=='ai': pg.click(f'#lvlChips .m-chip:nth-child({ {"easy":1,"normal":2,"hard":3,"veryhard":4,"extreme":5,"legendary":6}[lvl] })')
        pg.click(f'#timeChips .m-chip:nth-child({t})')
        if custom is not None: pg.fill('#customMin',str(custom))
        pg.click('#mPlay'); pg.wait_for_timeout(60)
    S=lambda:pg.evaluate("__cr.state()"); C=lambda:pg.evaluate("__cr.clockInfo()")
    def setpos(rows,turn=1,**kw): pg.evaluate("o=>__crTest.set(o)",{'board':B(rows),'turn':turn,**kw})
    def click(r,c): pg.click(f'#board .sq:nth-child({r*8+c+1})')
    def dclick(r,c): pg.evaluate('([r,c])=>document.querySelectorAll("#board .sq")[r*8+c].click()',[r,c])
    def cnt(b): return sum(v>0 for r in b for v in r),sum(v<0 for r in b for v in r)
    def ai_move(rows,lvl='easy'):
        start('ai',lvl); setpos(rows,turn=-1); pg.evaluate("__crTest.ai()"); pg.wait_for_function("!__cr.state().thinking && (__cr.state().turn===1||__cr.state().gameOver)",timeout=15000); return S()
    # ===== CAPTURE FIX =====
    start('pvp'); setpos({(2,1):-1,(3,2):1,(5,4):1,(7,0):1})
    mv=pg.evaluate("__crTest.moves(__cr.state().board,-1)"); m=[x for x in mv if len(x['captures'])==2][0]
    fixed=pg.evaluate("m=>__crTest.apply(__cr.state().board,m)",m); old=pg.evaluate("m=>__crTest.applyOld(__cr.state().board,m)",m)
    nf=sum(v!=0 for r in fixed for v in r); no=sum(v!=0 for r in old for v in r)
    rec('C-01 السبب الجذري',nf==2 and no==3 and old[4][3]==-1 and fixed[4][3]==0,f'قطع بعد أسر قطعتين: الدالة القديمة={no} (قطعة وهمية في (4,3)) / المُصلَحة={nf}')
    s=ai_move({(2,1):-1,(3,2):1,(7,0):1}); b=s['board']
    rec('C-02 أسر قطعة (كمبيوتر)',b[4][3]==-1 and b[2][1]==0 and b[3][2]==0 and cnt(b)==(1,1) and s['captured']['red']==1,f'cnt={cnt(b)} cap={s["captured"]}')
    s=ai_move({(2,1):-1,(3,2):1,(5,4):1,(7,0):1}); b=s['board']
    rec('C-03 أسر قطعتين (كمبيوتر) - المشكلة المبلّغ عنها',b[6][5]==-1 and b[4][3]==0 and b[2][1]==0 and cnt(b)==(1,1) and s['captured']['red']==2,f'cnt={cnt(b)} phantom(4,3)={b[4][3]} cap={s["captured"]} guard={pg.evaluate("__cr.guardLog.length")}')
    s=ai_move({(0,1):-1,(1,2):1,(3,4):1,(5,6):1,(7,0):1}); b=s['board']
    rec('C-04 أسر ثلاث قطع (كمبيوتر)',b[6][7]==-1 and cnt(b)==(1,1) and b[2][3]==0 and b[4][5]==0 and s['captured']['red']==3,f'cnt={cnt(b)} black cells={[(r,c) for r in range(8) for c in range(8) if b[r][c]<0]}')
    orig={(2,3):1,(5,2):1,(7,6):1}; s=ai_move({(0,5):-2,**orig}); b=s['board']
    blk=[(r,c,b[r][c]) for r in range(8) for c in range(8) if b[r][c]<0]; wh=[(r,c) for r in range(8) for c in range(8) if b[r][c]>0]
    rec('C-05 أسر متعدد بالملك الطائر (كمبيوتر)',len(blk)==1 and abs(blk[0][2])==2 and len(wh)==3-s['captured']['red'] and all(w in orig for w in wh) and s['captured']['red']>=1,f'king={blk} whitesLeft={wh} captured={s["captured"]}')
    s=ai_move({(5,2):-1,(6,3):1,(6,5):1,(0,7):1}); b=s['board']
    rec('C-06 ترقية أثناء الأسر (كمبيوتر) تنهي السلسلة',b[7][4]==-2 and b[6][5]==1 and s['captured']['red']==1 and s['turn']==1 and cnt(b)==(2,1),f'king@(7,4)={b[7][4]} untouched(6,5)={b[6][5]} cap={s["captured"]}')
    # human chains with per-step atomic checks
    start('pvp'); setpos({(7,0):1,(6,1):-1,(4,3):-1,(2,5):-1,(0,3):-1}); steps=[]
    click(7,0); click(5,2); s1=S(); click(3,4); s2=S(); click(1,6); s3=S()
    ok=(cnt(s1['board'])==(1,3) and s1['board'][5][2]==1 and s1['board'][4][3]==-1 and cnt(s2['board'])==(1,2) and s2['board'][3][4]==1 and s2['board'][2][5]==-1 and cnt(s3['board'])==(1,1) and s3['board'][1][6]==1 and s3['turn']==-1 and s3['captured']['black']==3 and pg.evaluate("__cr.guardLog.length")==0)
    rec('C-07 أسر 3 قطع (لاعب) مع تحقق بعد كل خطوة ذرية',ok,f'after1={cnt(s1["board"])} after2={cnt(s2["board"])} after3={cnt(s3["board"])} guard={pg.evaluate("__cr.guardLog.length")}')
    start('pvp'); setpos({(7,2):2,(5,4):-1,(2,3):-1,(0,7):-1}); click(7,2); click(4,5); a=S(); click(1,2); z=S()
    rec('C-08a أسر متعدد بالملك (لاعب)',cnt(a['board'])==(1,2) and a['board'][4][5]==2 and a['board'][5][4]==0 and z['board'][1][2]==2 and cnt(z['board'])==(1,1) and z['turn']==-1,f'mid={cnt(a["board"])} end={cnt(z["board"])}')
    start('pvp'); setpos({(2,1):1,(1,2):-1,(1,4):-1,(7,6):-1}); click(2,1); click(0,3); s=S()
    rec('C-08b ترقية أثناء الأسر (لاعب) تنهي النقلة',s['board'][0][3]==2 and s['board'][1][4]==-1 and s['turn']==-1 and cnt(s['board'])==(1,2),f'king={s["board"][0][3]} enemyBehind={s["board"][1][4]}')
    # guard detects corruption
    pg2=newpage(); pg=pg2
    start('ai','easy'); pg.evaluate("__crTest.breakApply()"); setpos({(2,1):-1,(3,2):1,(5,4):1,(7,0):1},turn=-1); before=S()['board']; pg.evaluate("__crTest.ai()")
    pg.wait_for_function("__cr.state().gameOver",timeout=8000); s=S(); gl=pg.evaluate("__cr.guardLog.length")
    rec('C-09 Conservation Guard يكتشف الفساد ويوقف المباراة',gl>0 and s['halted'] and s['endReason']=='guard' and s['board']==before and cnt(s['board'])==(3,1) and 'خطأ' in pg.inner_text('#endTitle'),f'guardEntries={gl} halted={s["halted"]} boardRestoredToLastGood={s["board"]==before} title={pg.inner_text("#endTitle")}')
    pg.close(); pg=newpage()
    # no double application: counters
    s=ai_move({(2,1):-1,(3,2):1,(5,4):1,(7,0):1}); 
    rec('C-10 لا تكرار لتطبيق النقلة',s['captured']['red']==2 and s['captured']['black']==0 and s['noProgress']==0 and sum(s['repetitions'].values())==2,f'captured={s["captured"]} reps={s["repetitions"]}')
    # ===== CLOCK =====
    exp={3:'03:00',5:'05:00',10:'10:00',15:'15:00',30:'30:00'}; res={}
    for idx,mn in enumerate([3,5,10,15,30],1):
        start('pvp',t=idx); res[mn]=(pg.inner_text('#redClock'),pg.inner_text('#blackClock'),C()['limit']//60000)
    rec('K-01 كل مدة جاهزة',all(res[m][0]==exp[m] and res[m][1]==exp[m] and res[m][2]==m for m in exp),str(res))
    res={}
    for v in [1,2,59,60,61,90,179,180]:
        start('pvp',t=6,custom=v); res[v]=(pg.inner_text('#redClock'),C()['limit']//60000)
    okc=res[1][0]=='01:00' and res[60][0]=='60:00' and res[61][0]=='1:01:00' and res[90][0]=='1:30:00' and res[180][0]=='3:00:00' and all(res[v][1]==v for v in res)
    rec('K-02 وقت مخصص 1..180 والتنسيق MM:SS / H:MM:SS',okc,str({k:v[0] for k,v in res.items()}))
    pg.evaluate("localStorage.clear()"); pg.reload(); bad=[]
    for v in ['0','181','abc','1.5','','-5','999','1e2','5 5','٥','12a']:
        pg.click('#mStart'); pg.click('#timeChips .m-chip:nth-child(6)'); pg.fill('#customMin',v); disabled='dis' in pg.get_attribute('#mPlay','class'); pg.evaluate("document.getElementById('mPlay').click()")
        started=pg.evaluate("document.body.dataset.view")=='game'
        if (not disabled) or started: bad.append(v)
        pg.reload()
    eng=[pg.evaluate("v=>__cr.startClock(v)",v) for v in [0,181,1.5,-1,'5',None]]
    rec('K-03 رفض القيم غير الصحيحة',not bad and not any(eng),f'acceptedInUI={bad} engineAccepted={eng}')
    start('pvp'); a=C(); setpos({(5,2):1,(2,3):-1,(0,7):-1}); click(5,2); click(4,1); r0=C(); pg.wait_for_timeout(700); r1=C()
    rec('K-04 التبديل بين الساعتين بعد اكتمال الدور',a['active']==1 and r0['active']==-1 and r1['rem'][0]==r0['rem'][0] and r1['rem'][1]<r0['rem'][1]-500,f'start active={a["active"]} afterMove active={r0["active"]} whiteFrozen={r1["rem"][0]==r0["rem"][0]} blackRunning={r0["rem"][1]-r1["rem"][1]}ms')
    start('pvp'); setpos({(7,0):1,(6,1):-1,(4,3):-1,(0,3):-1}); click(7,0); click(5,2); m0=C(); pg.wait_for_timeout(700); m1=C(); mid=S(); click(3,4); e=C()
    rec('K-05 الساعة تستمر أثناء سلسلة الأسر ولا تبديل في القفزات الفرعية',m0['active']==1 and m1['active']==1 and m1['rem'][0]<m0['rem'][0]-500 and mid['stepIndex']==1 and e['active']==-1,f'midChain active={m1["active"]} whiteDecreasing={m0["rem"][0]-m1["rem"][0]}ms afterChain active={e["active"]}')
    start('ai','legendary'); click(5,0); click(4,1); th=S()['thinking']; c0=C(); pg.wait_for_function("!__cr.state().thinking",timeout=20000); c1=C()
    rec('K-06 وقت تفكير الكمبيوتر يُحتسب من وقته',th and c0['active']==-1 and c1['rem'][1]<c1['limit'] and c1['active']==1,f'thinking={th} activeDuringThink={c0["active"]} computerSpent={c1["limit"]-c1["rem"][1]}ms')
    f=pg.evaluate("[0,59000,599500,3600000,3600001,3661000].map(__crFmt)")
    start('pvp'); pg.evaluate("__crTest.setClock(19900,600000)"); pg.wait_for_timeout(60); lowa=pg.get_attribute('#redClock','class'); pg.evaluate("__crTest.setClock(20500,600000)"); pg.wait_for_timeout(60); lowb=pg.get_attribute('#redClock','class')
    rec('K-07 عرض الوقت والتنبيه الأحمر تحت 20 ثانية',f==['00:00','00:59','10:00','60:00','1:00:01','1:01:01'] and 'low' in lowa and 'low' not in lowb,f'fmt={f} 19.9s:{lowa} 20.5s:{lowb}')
    start('ai','easy'); pg.evaluate("__crTest.setClock(300,600000)"); pg.wait_for_timeout(800); s=S(); b0=s['board']; dclick(5,0); dclick(4,1); pg.evaluate("document.getElementById('undo').click()")
    rec('K-08 انتهاء وقت اللاعب البشري',s['gameOver'] and s['winner']==-1 and s['timeUp'] and s['endReason']=='time' and C()['active']==0 and S()['board']==b0 and pg.is_visible('#overlay') and 'الوقت' in pg.inner_text('#endSub'),f'gameOver={s["gameOver"]} winner={s["winner"]} clocksStopped={C()["active"]==0} noMoveAfter={S()["board"]==b0} sub={pg.inner_text("#endSub")}')
    start('ai','easy'); pg.evaluate("__crTest.slowAI(300)"); setpos({(5,0):1,(7,6):1,(1,2):-1,(0,5):-1}); pg.evaluate("__crTest.setClock(600000,150)"); click(5,0); click(4,1); after=S()['board']; pg.wait_for_timeout(1200); s=S()
    rec('K-09 انتهاء وقت الكمبيوتر أثناء التفكير: النقلة المتأخرة مرفوضة',s['gameOver'] and s['winner']==1 and s['endReason']=='time' and s['board']==after and not s['thinking'],f'winner={s["winner"]} boardUnchangedByLateAI={s["board"]==after} reason={s["endReason"]}')
    start('pvp'); setpos({(7,0):1,(6,1):-1,(4,3):-1,(0,3):-1}); pg.evaluate("__crTest.setClock(1500,600000)"); click(7,0); click(5,2); mid=S(); pg.wait_for_timeout(1900); s=S(); dclick(3,4); s2=S()
    rec('K-10 انتهاء الوقت أثناء سلسلة أسر: تجمّد الرقعة دون استعادة',mid['stepIndex']==1 and s['gameOver'] and s['winner']==-1 and s['endReason']=='time' and s['board']==mid['board'] and s['stepIndex']==0 and s['selected'] is None and s['captured']['black']==1 and s2['board']==s['board'],f'frozenEqualsMidChain={s["board"]==mid["board"]} selected={s["selected"]} step={s["stepIndex"]} clickAfterIgnored={s2["board"]==s["board"]}')
    a=S(); pg.evaluate("__crTest.flag(1);__crTest.flag(-1);__crTest.flag(1)"); pg.wait_for_timeout(500); b_=S()
    rec('K-11 معالجة انتهاء الوقت idempotent',a['winner']==b_['winner']==-1 and a['endReason']==b_['endReason']=='time' and a['board']==b_['board'],f'winner stays {b_["winner"]}')
    start('pvp'); setpos({(4,3):1,(3,4):-1}); pg.evaluate("__crTest.setClock(1500,600000)"); click(4,3); click(2,5); pg.wait_for_timeout(2200); s=S()
    rec('K-12 أولوية النتيجة الطبيعية قبل انتهاء الوقت',s['gameOver'] and s['winner']==1 and s['endReason']=='' and not s['timeUp'],f'winner={s["winner"]} reason={s["endReason"]!r} timeUp={s["timeUp"]}')
    pg.evaluate("document.getElementById('overlayNew').click()"); pg.wait_for_timeout(800); s=S(); c=C()
    rec('K-13 إعادة المباراة بساعتين جديدتين',not s['gameOver'] and not s['timeUp'] and c['active']==1 and c['rem'][1]==c['limit'] and c['rem'][0]>c['limit']-1500 and s['turn']==1,f'rem={c["rem"]} limit={c["limit"]}')
    start('pvp'); pg.evaluate("__crTest.setClock(500,500)"); pg.evaluate("document.getElementById('newGame').click()"); pg.wait_for_timeout(1000); s=S(); c=C()
    rec('K-14 المؤقتات القديمة لا تؤثر في مباراة جديدة (Match Token)',not s['gameOver'] and c['rem'][0]>c['limit']-2000,f'gameOver={s["gameOver"]} whiteRem={c["rem"][0]}')
    start('ai','hard'); click(5,0); click(4,1); pg.evaluate("document.getElementById('newGame').click()"); pg.wait_for_timeout(900); s=S()
    rec('K-15 نتيجة ذكاء اصطناعي قديمة لا تغيّر مباراة جديدة',s['board'][5][0]==1 and s['turn']==1 and not s['thinking'],f'turn={s["turn"]}')
    start('pvp'); pg.evaluate("window.__off=0;const o=Date.now.bind(Date);Date.now=()=>o()+window.__off"); pg.evaluate("window.__off=61000"); pg.wait_for_timeout(500); c=C()
    okb=538000<=c['rem'][0]<=539500
    pg.evaluate("window.__off=700000"); pg.wait_for_timeout(600); s=S()
    rec('K-16 الخلفية/التصغير: الوقت المنقضي يُحتسب بالساعة الفعلية',okb and s['gameOver'] and s['winner']==-1 and s['endReason']=='time',f'after +61s whiteRem={c["rem"][0]} (expected ~539000); after +11min flagged={s["endReason"]}')
    start('pvp'); a=C(); pg.click('#exitBtn'); pg.wait_for_timeout(1200); mid=C(); pg.click('#xStay'); 
    rec('K-17 نافذة الخروج لا توقف الساعة',a['rem'][0]-mid['rem'][0]>=1000 and pg.is_visible('#screen-game'),f'spent while dialog open={a["rem"][0]-mid["rem"][0]}ms')
    pg.click('#exitBtn'); pg.click('#xLeave'); c=C(); pg.wait_for_timeout(600)
    rec('K-18 الخروج إلى القائمة يوقف الساعة ويصفّرها',not c['live'] and c['active']==0 and pg.inner_text('#redClock')=='--:--' and not S()['gameOver'],f'live={c["live"]} display={pg.inner_text("#redClock")}')
    pg.click('#mStart'); pg.click('#timeChips .m-chip:nth-child(1)'); pg.click('#mPlay'); pg.wait_for_timeout(100); c=C()
    rec('K-19 بدء مباراة جديدة بعد الخروج بقيم صحيحة',c['live'] and c['limit']==180000 and c['active']==1 and c['rem'][1]==180000,f'limit={c["limit"]} rem={c["rem"]}')
    # languages/menus still work
    outs=[]
    for lang in ['ar','en','fr']:
        pg.evaluate("localStorage.clear()"); pg.reload(); pg.click('#mSettings'); pg.click(f'#langChips [data-l={lang}]'); pg.click('#s-settings [data-back]'); pg.click('#mStart'); outs.append((lang,pg.inner_text('#s-setup .m-h'),pg.inner_text('#timeChips .m-chip:nth-child(6)')))
    rec('G-01 القوائم واللغات الثلاث وخيارات الوقت',len({o[1] for o in outs})==3,str(outs))
    rec('G-02 أخطاء JavaScript',not errs,str(errs))
    br.close()
json.dump(R,open('/home/claude/CR2/tests/results_new.json','w'),ensure_ascii=False,indent=1)
print(sum(1 for r in R if r[1]=='ناجح عملياً'),'/',len(R))
