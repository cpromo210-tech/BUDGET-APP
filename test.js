// Tests for the public Getby build. Run: node public/test.js <built index.html>
const fs=require('fs');
const file=process.argv[2]||'/tmp/getby.html';
const html=fs.readFileSync(file,'utf8');
const src=[...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(x=>x[1]).join('\n').replace(/\nboot\(\);\n/,'\n');
const mk=()=>({style:{setProperty(){}},classList:{contains:()=>false,toggle(){}},addEventListener(){},getAttribute:()=>null,setAttribute(){},removeAttribute(){},textContent:'',innerHTML:'',value:'',className:'',dataset:{}});
let fails=0; const ok=(c,m)=>{ console.log((c?'PASS ':'FAIL ')+m); if(!c) fails++; };
function fresh(seed){
  const store=Object.assign({},seed||{});
  global.window={addEventListener(){},matchMedia:()=>({matches:false}),devicePixelRatio:1,innerWidth:390,innerHeight:844,scrollTo(){},requestAnimationFrame(){}};
  global.document={getElementById:()=>mk(),querySelectorAll:()=>[],querySelector:()=>null,addEventListener(){},body:mk(),documentElement:mk(),hidden:false,activeElement:null};
  global.localStorage={getItem:k=>store[k]??null,setItem:(k,v)=>{store[k]=String(v)},removeItem:k=>{delete store[k]}};
  global.btoa=s=>Buffer.from(s,'binary').toString('base64'); global.atob=s=>Buffer.from(s,'base64').toString('binary');
  const mod={exports:{}}; new Function('module',src)(mod); const A=mod.exports; A.store=store;
  A.ui.now='2026-12-08T10:00:00';
  A.click=(act,key)=>A.onClick({target:{disabled:false,getAttribute:n=>n==='data-act'?act:n==='data-key'?key:null}});
  A.type=(f,val)=>A.onInput({target:{value:val,getAttribute:n=>n==='data-f'?f:null}});
  A.sclick=(a,k)=>A.pubClick({target:{disabled:false,getAttribute:n=>n==='data-sa'?a:n==='data-sk'?(k==null?'':String(k)):null}});
  A.stype=(f,v)=>A.pubInput({target:{value:v,getAttribute:n=>n==='data-sf'?f:null}});
  A.live=()=>{const S=A.getS();return A.liveBalance(S,A.calc(S));};
  return A;
}
const names=a=>a.map(x=>x.n+':'+x.a).join(', ');

// ---- privacy and safety of the file itself ----
const body=html.replace(/base64,[A-Za-z0-9+/=]+/g,'base64,X');
ok(!/niw_tracker/.test(html)&&/getby_data_v1/.test(html)&&/getby_prefs_v1/.test(html)&&/getby_history_v1/.test(html),'storage keys are getby_*, the private keys are not in the file');
ok(!/mariah|fidelity|woodard|child support|student loan/i.test(body),'no personal names or bills in the file');
ok(!/\b(confirm|alert|prompt)\(/.test(body.replace(/twoTap|msgHTML/g,'')),'no browser dialogs');
ok(!/https?:\/\/(?!www\.w3\.org)/.test(body)&&!/fetch\(|XMLHttpRequest|sendBeacon|WebSocket/.test(body),'no network calls');
ok(/<title>Getby<\/title>/.test(html),'title is Getby');

// ---- first run: questions, not an app ----
let A=fresh();
ok(A.getS().setupDone===false&&A.getS().months.length===1&&A.live()===0,'fresh phone starts blank with the questions');
A.ui.w=A.gsLoad();
ok(/Get by\. Then get ahead\./.test(A.gsHTML())&&/I have a backup code/.test(A.gsHTML()),'welcome screen shows the line and the backup code link');
A.sclick('go','q0'); ok(/where does payday find you/.test(A.gsHTML()),'question 1');
A.sclick('ans','0:0'); A.sclick('go','q1'); A.sclick('ans','1:1'); A.sclick('go','q2'); A.sclick('ans','2:0'); A.sclick('go','res');
ok(A.ui.w.level===0&&/Stay afloat/.test(A.gsHTML()),'answers place a tight month in Stay afloat');
A.sclick('go','s1'); A.stype('bal','280.57'); A.sclick('go','s2');
ok(A.ui.w.pay.how==='2w','pay frequency is taken from the earlier answer');
A.stype('pay.amt','903'); A.stype('pay.next','2026-12-11'); A.sclick('go','s3');
const bill=(n,a,d,rep,left,apr)=>{A.stype('d.n',n);A.stype('d.a',a);A.stype('d.d',d||'');A.sclick('rep',rep);if(left){A.sclick('debt');A.stype('d.left',left);A.stype('d.apr',apr||'');}A.sclick('badd');};
bill('Rent','600','2027-01-01','m'); bill('Phone','134','2026-12-30','m'); bill('Car loan','605','2026-12-20','m','21800','23.5'); bill('Gas','50','','w'); bill('Tire','150','2027-02-10','1');
ok(A.ui.w.bills.length===5&&/21,800 left/.test(A.gsHTML()),'five bills added, the debt shows what is left');
A.sclick('badd'); ok(/Type a name and an amount/.test(A.gsHTML()),'empty bill is refused with a plain message');
ok(JSON.parse(A.store.getby_setup_v1).bills.length===5,'answers are kept if the app is closed halfway');
A.stype('d.n','<img src=x onerror=1>'); A.stype('d.a','5'); A.sclick('go','s4');
ok(A.ui.w.bills.length===6&&A.ui.w.step==='s4','a typed bill is added when Next is tapped');
A.sclick('go','s3'); ok(!/<img/.test(A.gsHTML()),'bill names are escaped on the questions screen');
A.sclick('go','s4'); A.stype('every','310'); A.sclick('finish');
let S=A.getS();
ok(S.setupDone&&S.level===0&&S.sy===2026&&S.sm===11&&A.meta(0).label==='December 2026','plan starts the month they start: December 2026');
ok(A.live()===280.57&&S.junEnd===280.57,'balance is exactly what they typed: '+A.live());
console.log('  Dec in :',names(S.months[0].income)); console.log('  Dec out:',names(S.months[0].bills));
ok(S.months[0].income.length===2&&S.months[0].income[0].a===903,'December has the 2 paydays left (Dec 11, Dec 25)');
ok(!S.months[0].bills.some(b=>b.n==='Rent')&&S.months[0].bills.some(b=>b.n==='Phone')&&S.months[0].bills.some(b=>b.n==='Car loan'),'December only has bills still due this month');
const gas=S.months[0].bills.find(b=>b.n==='Gas'); ok(gas&&gas.a===200,'weekly bill counts the weeks left this month: '+(gas&&gas.a));
const evd=S.months[0].bills.find(b=>b.n===A.EVERY); ok(evd&&evd.a===240,'everyday spending is prorated for the days left: '+(evd&&evd.a));
ok(S.months.length===6,'Stay afloat plans 6 months: '+S.months.length);
ok(S.months[1].income.length===2&&S.months[4].income.length===3&&S.months[4].income[2].n==='Paycheck 3','a month with 3 paydays gets 3 paychecks (April 2027)');
ok(S.months[2].bills.some(b=>b.n==='Tire'&&b.on==='2027-02-10')&&!S.months[1].bills.some(b=>b.n==='Tire'),'one-time bill lands in its month');
ok(S.months[1].bills.find(b=>b.n==='Rent').a===600&&S.months[1].bills.find(b=>b.n==='Gas').a===200&&S.months[1].bills.find(b=>b.n===A.EVERY).a===310,'months ahead are filled from the usual month');
ok(S.due.rent.d===1&&S.due.phone.d===30&&S.due['car loan'].d===20&&S.due['+paycheck'].w===2&&S.due.gas.t==='w'&&S.due.gas.a===50,'due dates are set from the calendar picks');
ok(S.debts.length===1&&S.debts[0].bal===21800&&S.debts[0].apr===23.5&&S.debts[0].pay===605,'the bill flagged as debt is listed as a debt');
ok(A.tabsAvailable().map(t=>t.label).join('|')==='Home|Dec|Plan|Bills|Debt|Settings','Stay afloat tabs: '+A.tabsAvailable().map(t=>t.label).join('|'));
let M=A.dueModel();
ok(M.nextPay&&A.isoOf(M.nextPay.dn)==='2026-12-11'&&M.nextPay.a===903,'next money in is Dec 11, $903');
ok(M.safe===275.57,'safe to spend holds back the undated $5 bill but not the everyday budget: '+M.safe);
const rows=A.calc(S); console.log('  chain:',rows.map(r=>r.total).join(' '));
ok(rows.every(r=>Number.isFinite(r.total)),'no NaN in any month');
for(const t of ['home','month','plan','due','grow','more']){A.ui.tab=t;const h=A.buildHTML();ok(h.length>200&&!/<img|undefined|NaN/.test(h),'tab '+t+' builds clean');}
A.ui.tab='plan';A.ui.year='life';ok(/<h3>Every month<\/h3>/.test(A.buildHTML())&&/<h3>Plan ahead<\/h3>/.test(A.buildHTML())&&/>Every month</.test(A.buildHTML()),'Plan has Every month with the usual month');
A.ui.tab='grow';ok(/Debt to income/.test(A.buildHTML())&&!/What you have/.test(A.buildHTML()),'Stay afloat sees Debt, not Wealth');
const d=A.dtiInfo(); ok(d.pct===Math.round(605/1806*100),'debt to income is payments over usual income: '+d.pct+'%');
A.ui.tab='more';ok(/My level/.test(A.buildHTML())&&/Appearance/.test(A.buildHTML()),'Settings lists My level and Appearance');

// ---- logging ----
A.ui.quick='40';A.ui.cat='Food';A.click('quick','spend');S=A.getS();
ok(A.live()===240.57&&S.months[0].bills.find(b=>b.n===A.EVERY).a===200&&S.spend[0].Food===40,'I spent $40: balance down, everyday budget shrinks, category kept');
A.ui.quick='25';A.ui.kdir='in';A.click('quick','got');S=A.getS();
ok(A.live()===265.57&&S.months[0].income.some(l=>l.n==='Extra money'&&l.done),'I got $25: balance up');
ok(A.getHist().length>=2,'both changes are in Activity with undo');

// ---- usual month drives the months ahead; hand changes stay ----
A.type('m.3.bills.0.a','999'); S=A.getS(); const handSig=JSON.stringify(S.months[3]);
const ri=S.life.bills.findIndex(b=>b.n==='Rent'); A.type('l.bills.'+ri+'.a','650'); S=A.getS();
ok(S.months[1].bills.find(b=>b.n==='Rent').a===650&&S.months[5].bills.find(b=>b.n==='Rent').a===650,'change rent in the usual month and the months ahead change');
ok(JSON.stringify(S.months[3])===handSig&&S.autoM[3]===false,'a month changed by hand keeps the change');
ok(S.months[0].bills.every(b=>b.n!=='Rent'),'the current month is never rewritten');

// ---- dates and start/end months from the usual month ----
A.ui.tab='plan';A.ui.year='life';let uh=A.buildHTML();
ok(/data-act="uopen"/.test(uh)&&/Every 2 weeks/.test(uh)&&/Day 1 every month/.test(uh),'Usual shows each line\'s date under it');
const ci=S.life.bills.findIndex(b=>b.n==='Car loan'); A.click('uopen','bills.'+ci); uh=A.buildHTML();
ok(/Same day every month/.test(uh)&&/Starts later or ends/.test(uh)&&!/>Starts</.test(uh),'tap it: date choices, Starts and Ends wait behind a toggle');
A.click('uwin','bills.'+ci); uh=A.buildHTML();
ok(/>Starts</.test(uh)&&/>Ends</.test(uh)&&/type="month"/.test(uh),'open the toggle: Starts and Ends month pickers');
A.type('l.bills.'+ci+'.to','2027-02'); S=A.getS();
ok(S.months[2].bills.some(b=>b.n==='Car loan')&&!S.months[4].bills.some(b=>b.n==='Car loan')&&!S.months[5].bills.some(b=>b.n==='Car loan'),'Ends Feb 2027: the car loan is in February and gone from April on');
ok(JSON.stringify(S.months[3])===handSig,'the hand-changed month is still left alone');
A.click('uopen','');ok(/ends Feb 2027/.test(A.buildHTML()),'the line says when it ends');
A.type('l.bills.'+ci+'.to',''); S=A.getS(); ok(S.months[5].bills.some(b=>b.n==='Car loan'),'clear the end month and it comes back');
const p1=S.life.income.findIndex(b=>b.n==='Paycheck 1'); A.type('l.income.'+p1+'.from','2027-02'); A.type('l.income.'+(p1+1)+'.from','2027-02'); S=A.getS();
ok(S.months[1].income.length===0&&S.months[2].income.length===2,'income that starts in February is not counted in January');
A.type('l.income.'+p1+'.from',''); A.type('l.income.'+(p1+1)+'.from',''); S=A.getS(); ok(S.months[1].income.length===2,'cleared: January has its paychecks again');
A.ui.tab='due';A.ui.dseg='set';A.ui.rlater=false;let sh=A.buildHTML();
ok(/Bills due this month/.test(sh)&&/Starts later/.test(sh)&&!/<b>Rent<\/b>/.test(sh)&&/<b>Phone<\/b>/.test(sh),'Set dates lists this month only; Rent (next due Jan 1) is folded under Starts later');
A.click('rlater');sh=A.buildHTML();ok(/<b>Rent<\/b>/.test(sh)&&/Comes up in Jan 2027/.test(sh),'open it: Rent, comes up in Jan 2027');
A.click('rlater');A.ui.tab='home';

// ---- month close keeps 6 months ahead ----
A.ui.close='500';A.ui.armed='close:0';A.click('go','close:0');S=A.getS();
ok(S.currentMonthIdx===1&&S.months.length===7&&A.tabsAvailable()[1].label==='Jan','sealing December moves to Jan and adds a month: '+S.months.length);
ok(A.live()===500,'new month starts from the sealed balance');

// ---- the app follows the calendar ----
A.ui.now='2027-02-02T09:00:00'; const janLive=A.live();
ok(A.autoRoll()===true&&A.getS().currentMonthIdx===2&&A.tabsAvailable()[1].label==='Feb'&&A.live()===janLive,'February comes by itself: January sealed at the live balance, tab says Feb');
S=A.getS(); ok(S.months.length===8,'and the plan still reaches 6 months ahead: '+S.months.length);
A.ui.tab='home'; ok(/It is February/.test(A.buildHTML()),'Home says it is February and asks about the balance');
A.click('rollok'); ok(!/It is February/.test(A.buildHTML()),'Continue clears the card');
A.ui.now='2027-01-15T09:00:00';
// ---- backup code ----
const code=A.exportCode(S); const back=A.decodeCode(code);
ok(back.sy===2026&&back.sm===11&&back.months.length===8&&back.setupDone&&back.debts.length===1,'backup code restores the same plan');
let threw='';try{A.decodeCode(Buffer.from(JSON.stringify({months:[{income:[],bills:[]}]})).toString('base64'))}catch(e){threw=e.message}
ok(/different app/.test(threw),'a code from another app is refused');
const saved=JSON.parse(A.store.getby_data_v1); ok(saved.setupDone&&saved.months.length===8&&!A.store.niw_tracker_autosave_v1,'saved under getby_data_v1 only');

// ---- level change ----
A.click('level','1');S=A.getS();
ok(S.level===1&&A.tabsAvailable()[4].label==='Wealth'&&A.meta(S.months.length-1).label==='December 2029','Get ahead: Wealth tab, plan runs at least 2 years, to a December ('+S.months.length+' months)');
A.click('level','2');S=A.getS();const n0=S.months.length;
for(let k=0;k<4;k++){A.ui.armed='addyear';A.click('go','addyear');}
S=A.getS();ok(S.months.length>n0&&S.months.length===A.maxMonths()&&A.meta(S.months.length-1).y===2032,'Build: add years up to 5 years out, ends '+A.meta(S.months.length-1).label);
ok(A.calc(S).every(r=>Number.isFinite(r.total)),'5 years, no NaN');

// ---- start over ----
A.ui.armed='reset';A.click('go','reset');
ok(A.getS().setupDone===false,'Start over goes back to the questions');

// ---- Get ahead path: weekly pay ----
A=fresh();A.ui.w=A.gsBlank();Object.assign(A.ui.w,{level:1,bal:'1200',pay:{how:'w',amt:'500',next:'2026-12-11',usual:'',more:''},every:'',bills:[{n:'Rent',a:'900',d:'2026-12-28',rep:'m',debt:false,left:'',apr:''},{n:'Card',a:'60',d:'2026-12-15',rep:'m',debt:true,left:'1800',apr:'27'}]});
A.sclick('finish');S=A.getS();
ok(S.months.length===25&&A.meta(24).label==='December 2028'&&S.months[0].income.length===3,'Get ahead: 25 months to December 2028, 3 weekly paydays left in December');
ok(S.months[1].income.length===5&&S.months[2].income.length===4,'weekly pay: January has 5 Fridays, February 4');
ok(A.tabsAvailable()[4].label==='Wealth'&&S.debts[0].n==='Card','Get ahead has Wealth and keeps the debt');
A.ui.tab='grow';const gh=A.buildHTML();ok(/What you have/.test(gh)&&/Debt to income/.test(gh)&&!/Fidelity|Roth/.test(gh),'Wealth page builds with generic account names');

// ---- Build path: income changes ----
A=fresh();A.ui.w=A.gsBlank();Object.assign(A.ui.w,{level:2,bal:'5000',pay:{how:'x',amt:'',next:'',usual:'3200',more:'1400'},every:'600',bills:[{n:'Rent',a:'1100',d:'2027-01-01',rep:'m',debt:false,left:'',apr:''}]});
A.sclick('finish');S=A.getS();
ok(S.months[0].income[0].n===A.GUESS&&S.months[0].income[0].a===1400&&S.months[1].income[0].a===3200,'changing income: a guess for this month and for a usual month');
A.ui.quick='300';A.ui.kdir='in';A.click('quick','got');S=A.getS();
ok(A.live()===5300&&S.months[0].income[0].a===1100,'I got $300: balance up, the guess shrinks so nothing is counted twice');
ok(A.tabsAvailable()[4].label==='Wealth'&&S.months.length===25,'Build starts with 2 years and can add more');

// ---- twice a month and once a month ----
A=fresh();A.ui.w=A.gsBlank();Object.assign(A.ui.w,{level:0,bal:'50',pay:{how:'2m',amt:'800',next:'2026-12-15',usual:'',more:''},bills:[]});A.sclick('finish');S=A.getS();
ok(S.months[0].income.length===2&&S.months[1].income.length===2&&S.due['+paycheck (15th)'].d===15&&S.due['+paycheck (30th)'].d===30,'twice a month: the 15th and the 30th');
M=A.dueModel();ok(M.nextPay&&A.isoOf(M.nextPay.dn)==='2026-12-15','next payday Dec 15');
A=fresh();A.ui.w=A.gsBlank();Object.assign(A.ui.w,{level:0,bal:'5',pay:{how:'m',amt:'2000',next:'2027-01-01',usual:'',more:''},bills:[]});A.sclick('finish');S=A.getS();
ok(S.months[0].income.length===0&&S.months[1].income.length===1&&A.live()===5,'paid monthly on the 1st: nothing more this month, even with $5');
for(const t of ['home','month','plan','due','grow','more']){A.ui.tab=t;ok(!/undefined|NaN/.test(A.buildHTML()),'$5 start, tab '+t+' builds clean');}

// ---- someone who used the first test version ----
A=fresh({afloat_test_v1:JSON.stringify({step:'app',stage:1,ans:[2,1,2],bal:412.5,pay:{amt:700,every:'2w',next:'2026-12-18'},daily:10,bills:[{id:1,n:'Phone',a:80,d:'2026-12-20',rep:'m'},{id:2,n:'Old',a:5,d:'2026-12-01',rep:'',paid:true}]})});
A.ui.w=A.gsLoad();
ok(A.ui.w.kept&&A.ui.w.step==='res'&&A.ui.w.bal==='412.5'&&A.ui.w.bills.length===1&&A.ui.w.pay.amt==='700'&&A.ui.w.level===1,'answers from the first test version are filled in');
ok(/We kept your numbers/.test(A.gsHTML())&&!!A.store.afloat_test_v1,'they are told, and the old data is not deleted');

// ---- welcome tour ----
A=fresh();A.ui.w=A.gsBlank();Object.assign(A.ui.w,{level:1,bal:'800',pay:{how:'2w',amt:'900',next:'2026-12-11',usual:'',more:''},every:'',bills:[{n:'Rent',a:'700',d:'2026-12-28',rep:'m',debt:false,left:'',apr:''}]});
A.sclick('finish');S=A.getS();
let th=A.tourHTML();
ok(S.tourOff===false&&S.tipOff===true&&/1 of 10/.test(th)&&/<h3>Your money<\/h3>/.test(th)&&/>Skip</.test(th)&&/>Next</.test(th),'after the questions the tour opens on Home with Skip and Next');
ok(!/You are set/.test(A.buildHTML()),'the old tip card is gone when the tour runs');
const want=[['plus','home','The plus button'],['month','month','This month'],['up','due','Bills'],['cal','due','Calendar'],['set','due','Set dates'],['split','due','Split a bill'],['life','plan','Every month'],['plan','plan','Plan ahead'],['menu',null,'More']];
for(let q=0;q<want.length;q++){A.click('tour','next');th=A.tourHTML();ok(new RegExp('<h3>'+want[q][2].replace('+','\\+')+'</h3>').test(th)&&(want[q][1]===null||A.ui.tab===want[q][1])&&new RegExp((q+2)+' of 10').test(th),'step '+(q+2)+': '+want[q][2]);}
ok(A.ui.drw===true&&/>Done</.test(th)&&!/>Skip</.test(th),'last step opens the More menu, with Done');
A.click('tour','next');S=A.getS();ok(S.tourOff===true&&A.tourHTML()===''&&A.ui.tab==='home'&&!A.ui.drw,'Done closes it and lands on Home');
ok(JSON.parse(A.store.getby_data_v1).tourOff===true,'closed tour is saved');
A.ui.tab='more';ok(/Show the tour again/.test(A.buildHTML()),'Settings can show the tour again');
ok(A.drwItems().some(x=>x[1]==='Show the tour again'),'the More menu can show the tour again');
A.click('more','tour');ok(/1 of 10/.test(A.tourHTML())&&A.ui.tab==='home','and it starts from Home');
A.click('tour','skip');ok(A.getS().tourOff===true&&A.tourHTML()==='','Skip closes it');
{ const o=JSON.parse(A.store.getby_data_v1); delete o.tour1; delete o.tourOff;
  const B=fresh({getby_data_v1:JSON.stringify(o)}); ok(B.getS().setupDone&&B.getS().tourOff===true&&B.tourHTML()==='','people already using Getby do not get the tour'); }
// ---- what if in Getby: keeping it lands exactly where the preview said ----
{ A.ui.tab='home'; let T=A.getS(); const c0=T.currentMonthIdx, before=A.calc(T).map(r=>r.total);
  A.ui.wi=null; const W=A.wiState(); W.pay='250'; W.add='40'; W.addn='Gym'; W.one='300'; W.odir='in';
  const d=A.wiDelta(); let cum=0; const proj=before.map((v,k)=>{ if(k<c0) return v; cum+=d[k]; return Math.round((v+cum)*100)/100; });
  A.click('wikeep'); T=A.getS(); const after=A.calc(T).map(r=>Math.round(r.total*100)/100);
  ok(after.slice(c0).join()===proj.slice(c0).join(),'Getby what if: kept plan matches the preview month for month');
  ok(T.life.income.some(l=>l.n==='Raise'&&l.a===250)&&T.life.bills.some(l=>l.n==='Gym'&&l.a===40)&&T.life.income.some(l=>l.n==='One time money'&&l.from===l.to),'raise, new bill and one-time money are in Every month');
  A.ui.tab='more'; A.ui.more='help'; ok(/shared Getby with you/.test(A.buildHTML())&&!/Claude/.test(A.buildHTML()),'help page points to the person who shared Getby');
  ok(A.drwItems()[0][1]===(T.level===0?'Debt':'Wealth'),'the menu names Debt or Wealth by level'); A.ui.more=''; A.ui.tab='home'; }
// ---- months ahead count weekly bills and split parts on the real calendar ----
{ let T=A.getS(); const c0=T.currentMonthIdx; const gi=T.life.bills.findIndex(b=>b.n==='Gas');
  if(gi<0){T.life.bills.push({n:'Gas',a:200});}
  T.due.gas={t:'w',w:1,lp:'2026-12-04',a:50}; A.save(); T=A.getS();
  let good=true, rows=[];
  for(let i=c0+1;i<T.months.length;i++){ const mt=A.meta(i), g=T.months[i].bills.find(b=>b.n==='Gas'); if(!g) continue;
    let fr=0; for(let d=1;d<=A.dimOf(mt.y,mt.m);d++) if(A.dparts(A.dnum(mt.y,mt.m,d)).w===5) fr++;
    if(g.a!==50*fr) good=false; if(rows.length<6) rows.push(mt.name.slice(0,3)+' $'+g.a); }
  console.log('  gas ahead: '+rows.join(', '));
  ok(good,'Getby: $50 gas every Friday costs $50 times the Fridays in each month ahead');
  T.due.rent={t:'p',parts:[{n:'Rent',a:600,o:false,d:1,on:''},{n:'Parking',a:40,o:false,d:15,on:''}],pd:{}}; A.save(); T=A.getS();
  ok(T.months[c0+1].bills.find(b=>b.n==='Rent').a===640,'Getby: Rent split into $600 and $40 is $640 in the months ahead');
  T.due.rent.parts.push({n:'Storage',a:25,o:false,d:20,on:''}); A.save(); T=A.getS();
  ok(T.months[c0+1].bills.find(b=>b.n==='Rent').a===665&&T.autoM[c0+1]===true,'Getby: add a $25 part and the months ahead go to $665, still following Every month');
  delete T.due.rent; delete T.due.gas; A.save(); T=A.getS();
  ok(T.months[c0+1].bills.find(b=>b.n==='Rent').a===700,'Getby: take the split away and Rent is back to $700'); }

// ---- leftover money in Getby ----
A.ui.tab='plan';A.ui.year='life';ok(/Move leftover money each month/.test(A.buildHTML()),'Getby has the leftover money switch');
// ---- a private tracker save sitting on the same web address is never read ----
A=fresh({niw_tracker_autosave_v1:JSON.stringify({junEnd:999,months:[{income:[{n:'X',a:1}],bills:[]}]})});
ok(A.getS().setupDone===false&&A.getS().junEnd===0&&A.store.niw_tracker_autosave_v1.includes('999'),'private tracker data on the same address is not read or changed');

console.log(fails?('\n'+fails+' FAILED'):'\nALL PASS'); process.exit(fails?1:0);
