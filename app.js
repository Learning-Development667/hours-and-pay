import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut, sendPasswordResetEmail } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore, doc, collection, onSnapshot, setDoc, addDoc, deleteDoc, query, orderBy, limit } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

/* A thin layer so the page talks to the database through four verbs only. */
function makeDb(fs){
  const wrap=s=>({id:s.id,exists:s.exists(),data:()=>s.data(),metadata:s.metadata});
  const docRef=path=>{const r=doc(fs,path);return {
    onSnapshot:(next,err)=>onSnapshot(r,s=>next(wrap(s)),err),
    set:d=>setDoc(r,d),
    delete:()=>deleteDoc(r)};};
  return {
    doc:docRef,
    collection:name=>{const c=collection(fs,name);return {
      add:d=>addDoc(c,d),
      doc:id=>docRef(name+"/"+id),
      orderBy:(field,dir)=>({limit:n=>({onSnapshot:(next,err)=>onSnapshot(query(c,orderBy(field,dir),limit(n)),s=>next({docs:s.docs.map(wrap),metadata:s.metadata}),err)})})};}
  };
}

/* Bump APP_VERSION and version.json together on every change to the app. */
const APP_VERSION=46, APP_DATE='24 December 2026';

(function(){
  const $=id=>document.getElementById(id);
  const GBP=new Intl.NumberFormat('en-GB',{style:'currency',currency:'GBP'});
  const money=n=>GBP.format(Math.abs(n)<0.005?0:n);
  const fmtDate=(s,o)=>new Intl.DateTimeFormat('en-GB',Object.assign({timeZone:'UTC'},o)).format(toDate(s));
  const dShort=s=>fmtDate(s,{day:'numeric',month:'short'});
  const ordinal=n=>n+(n%10===1&&n!==11?'st':n%10===2&&n!==12?'nd':n%10===3&&n!==13?'rd':'th');
  const moneyShort=v=>'\u00a3'+Math.round(v).toLocaleString('en-GB');
  const dLong=s=>fmtDate(s,{weekday:'short',day:'numeric',month:'short'});
  const dYear=s=>fmtDate(s,{day:'numeric',month:'short',year:'numeric'});
  const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function fmtH(mins){const h=Math.floor(mins/60),m=Math.round(mins%60);return h&&m?h+'h '+m+'m':h?h+'h':m+'m'}
  function fmtCompact(mins){const h=Math.floor(mins/60),m=Math.round(mins%60);return h?h+'h'+(m?pad(m):''):m+'m'}
  const dFull=s=>fmtDate(s,{weekday:'long',day:'numeric',month:'long'});
  const monShort=s=>fmtDate(s,{month:'short'});
  const when=d=>{const w=workingDayOnOrBefore(d);return (w<=todayYmd()?'Paid ':'Due ')+dLong(w)};
  /* all hours for each day: shifts, total, notes and the documents that hold them */
  function dayMap(){
    const m=new Map();
    for(const e of S.entries){
      let d=m.get(e.date); if(!d){d={date:e.date,mins:0,shifts:[],notes:[],ids:[],holiday:false};m.set(e.date,d)}
      if(e.holiday)d.holiday=true;
      d.mins+=e.mins; d.ids.push(e.id); if(e.note)d.notes.push(e.note); d.shifts.push(...e.shifts);
    }
    for(const d of m.values())d.shifts.sort((x,y)=>timeMins(x.start)-timeMins(y.start));
    return m;
  }
  const shiftText=sh=>sh.map(s=>s.start+' to '+s.end).join(', ');
  function todayYmd(){const d=new Date();return ymd(d.getFullYear(),d.getMonth(),d.getDate())}

  const DEFAULTS={salary:0,contractHours:37.5,salaryEstimated:false,target:0,maTaxCode:'1257L',pensionPct:0,
    ytdDate:'',ytdTaxable:null,ytdTax:null,mpGross:0,mpCode:'BR',mpActual:null,pipWeekly:0,pipDay:2,mpDay:22,sspDaily:0,sspFrom:'',mpTaxYtd:null,outgoings:[],holidayLeft:null,holidayAsOf:'',people:[]};
  const S={entries:[],plans:[],cfg:Object.assign({},DEFAULTS),hasCfg:false,got:{hours:false,cfg:false},status:'loading',
    view:null,canWrite:true,db:null,day:null,ledger:null};

  let toastTimer=null;
  function toast(msg){const t=$('toast');t.textContent=msg;t.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>{t.hidden=true},3200)}

  function fieldOf(input){return input.closest('.field')}
  function markBad(input,msg){const f=fieldOf(input),e=f.querySelector('.err');f.classList.add('bad');input.setAttribute('aria-invalid','true');if(e){e.textContent=msg;e.hidden=false}}
  function clearBad(input){const f=fieldOf(input);if(!f)return;const e=f.querySelector('.err');f.classList.remove('bad');input.removeAttribute('aria-invalid');if(e)e.hidden=true}
  document.addEventListener('input',ev=>{if(ev.target.matches&&ev.target.matches('.field input'))clearBad(ev.target)});

  /* ---------- render ---------- */
  function stat(label,value){return '<div><dt>'+esc(label)+'</dt><dd class="num">'+esc(value)+'</dd></div>'}
  /* Cycles after the current one that the arrow can open, for planning: three years. */
  const AHEAD=36;
  function render(){
    const today=todayYmd(), L=buildLedger(S.entries,S.cfg,today,S.plans,AHEAD);
    S.ledger=L;
    let cyc=L.cycles.find(c=>c.start===S.view);
    if(!cyc){S.view=L.current.start;cyc=L.cycles.find(c=>c.start===S.view)}
    const idx=L.cycles.indexOf(cyc), isCur=cyc.start===L.current.start, isFut=!!cyc.future, V=isFut&&cyc.projected?cyc.projected:cyc, past=L.cycles.filter(c=>!c.future);
    const ready=S.status==='ready'||S.got.hours;

    $('cycle-name').textContent=dShort(cyc.start)+' to '+dYear(cyc.end);
    $('cycle-note').textContent=isCur?'Current pay cycle':(cyc.start>L.current.start?'Coming pay cycle':'Earlier pay cycle');
    $('btn-prev').disabled=idx<=0; $('btn-next').disabled=idx>=L.cycles.length-1;

    /* notices */
    const n=$('notice'); let note='';
    if(S.status==='nodb')note='This app is not connected to its database yet.';
    else if(S.status==='slow')note='Your hours cannot be reached yet. Check the connection; the page will fill in by itself.';
    else if(S.status==='error')note='Your hours could not be loaded. Close the page and open it again.';
    else if(ready&&S.got.cfg&&!(L.rate>0))note='Add your salary and contracted hours in <button type="button" data-open-settings>Settings</button> to see your pay.';
    else if(ready&&!L.codeOk)note='The MA Group tax code is not one this page can read. Check it in <button type="button" data-open-settings>Settings</button>.';
    else if(ready&&L.stale)note='The payslip figures in Settings are older than the last pay day, so tax is worked out month by month. Put in your newest payslip in <button type="button" data-open-settings>Settings</button>.';
    else if(ready&&S.cfg.salaryEstimated)note='The salary in Settings is a round figure and other deductions may be missing, so pay is close but not exact. Put in your payslip figures in <button type="button" data-open-settings>Settings</button>.';
    if(!S.canWrite&&S.status!=='nodb')note='This sign-in is not allowed to see or change the ledger.';
    n.innerHTML=note; n.hidden=!note;

    /* pay card */
    const payOn=fmtDate(workingDayOnOrBefore(cyc.pay),{day:'numeric',month:'long'});
    $('hero-eyebrow').textContent=isCur?'Take-home for '+payOn+', so far':isFut?'Take-home for '+payOn+' '+cyc.pay.slice(0,4)+', estimated':cyc.pay<today?'Take-home paid '+payOn:'Take-home for '+payOn;
    $('hero-amount').textContent=money(V.net);
    $('hero-sub').textContent=isFut&&ready?'An estimate: '+fmtH(V.mins)+(cyc.planAhead?', from your planned hours and '+(S.cfg.target||0)+' hours a week on other days':' at '+(S.cfg.target||0)+' hours a week')+(cyc.paidOff&&cyc.paidOff.days?', with '+fmtDate(cyc.paidOff.ym+'-01',{month:'long'})+'’s '+cyc.paidOff.days+' day'+(cyc.paidOff.days===1?'':'s')+' of holiday and bank holiday pay':'')+'. Paid around '+dLong(workingDayOnOrBefore(cyc.pay))+'.':!ready?'Loading your hours.':
      (cyc.mins?fmtH(cyc.mins)+' at '+money(L.rate)+' an hour. ':'No hours logged yet. ')+(cyc.sspDays?'Sick pay for '+cyc.sspDays+(cyc.sspDays===1?' day. ':' days. '):'')+(cyc.paidOff&&cyc.paidOff.days?'Holiday and bank holiday pay for '+fmtDate(cyc.paidOff.ym+'-01',{month:'long'})+' ('+cyc.paidOff.days+(cyc.paidOff.days===1?' day). ':' days). '):'')+'Paid around '+dLong(workingDayOnOrBefore(cyc.pay))+'.';
    let split=(V.ssp>0||V.holPay>0?stat('Hours',money(V.hoursPay))+(V.ssp>0?stat('Sick pay',money(V.ssp)):'')+(V.holPay>0?stat(cyc.paidOff&&cyc.paidOff.days?'Holiday pay':'Salary',money(V.holPay)):''):'')+stat('Before tax',money(V.gross))+
      (V.tax<0?stat('Tax refund',money(-V.tax)):stat('Income tax',money(V.tax)))+
      stat('National Insurance',money(V.ni));
    if(V.pens>0)split+=stat('Workplace pension',money(V.pens));
    $('split').innerHTML=split;
    const mc=parseCode(S.cfg.maTaxCode), taxFree=mc&&mc.kind==='allow'?Math.max(0,mc.allowance/12):0, th=[];
    if(isCur&&L.rate>0&&cyc.gross<TAX.niLower)th.push('National Insurance starts once this cycle\u2019s pay passes '+money(TAX.niLower)+' ('+money(TAX.niLower-cyc.gross)+' to go)');
    if(isCur&&L.rate>0&&mc&&mc.kind==='allow'&&cyc.gross<taxFree)th.push('income tax once it passes '+money(taxFree));
    $('thresh').textContent=th.length?(th.length>1||cyc.tax<=0?'Nothing is taken yet: '+th.join(', and ')+'.':th[0].charAt(0).toUpperCase()+th[0].slice(1)+'.'):'';
    $('thresh').hidden=!th.length;
    const course=$('course'), target=S.cfg.target||0;
    if(isCur&&cyc.projected&&cyc.daysLeft>0&&L.rate>0){
      const pr=cyc.projected;
      course.innerHTML='On course for about <b>'+esc(money(pr.net))+'</b> take-home on '+esc(dLong(workingDayOnOrBefore(cyc.pay)))+' if you '+(cyc.planAhead?'work your planned hours and keep to '+esc(String(target))+' hours a week on other days':'keep to '+esc(String(target))+' hours a week from here')+' ('+esc(fmtH(pr.mins))+' in all): '+
        esc(money(pr.gross))+' before tax, '+esc(money(Math.max(0,pr.tax)))+' income tax, '+esc(money(pr.ni))+' National Insurance'+(pr.pens>0?', '+esc(money(pr.pens))+' workplace pension':'')+'.';
      course.hidden=false;
    }else course.hidden=true;
    $('basis').textContent=cyc.basis==='year'?'Tax worked out on the year so far, from your payslip totals.':
      cyc.basis==='flat'?'Tax taken at one flat rate, as your tax code says.':'Tax worked out for this month on its own.';

    /* this week */
    const ring=$('ring');
    if(isCur&&target>0){
      const mon=mondayOf(today), sun=addDays(mon,6);
      const wm=S.entries.reduce((a,e)=>a+(e.date>=mon&&e.date<=sun?e.mins:0),0);
      const frac=Math.min(1,wm/(target*60)), C=276.46;
      $('ring-fill').setAttribute('stroke-dashoffset',String(C*(1-frac)));
      $('ring-svg').setAttribute('aria-label',fmtH(wm)+' of '+target+' hours this week');
      $('ring-value').textContent=fmtH(wm);
      $('ring-label').textContent='of '+target+'h this week';
      $('ring-met').hidden=wm<target*60;
      ring.hidden=false;
    }else ring.hidden=true;

    /* income */
    const pipDayName=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'][S.cfg.pipDay==null?2:S.cfg.pipDay];
    const mpDay=Math.min(28,Math.max(1,Math.round(Number(S.cfg.mpDay))||22)), pipWd=S.cfg.pipDay==null?2:S.cfg.pipDay;
    let pDate='',pipFirst='',pipLast='';
    for(let d=cyc.start;d<=cyc.end;d=addDays(d,1)){
      if(parts(d).d===mpDay&&!pDate)pDate=d;
      if(weekday(d)===pipWd){if(!pipFirst)pipFirst=d;pipLast=d}
    }
    $('ledger-dates').textContent=dShort(cyc.start)+' to '+dShort(cyc.end);
    const LP=landingPay(S.cfg,cyc,L), cashTotal=round2(LP.amount+cyc.pension+cyc.pip+cyc.other);
    $('income').innerHTML=
      '<div class="row"><span class="rl">MA Group pay</span><span class="rv num">'+esc(money(LP.amount))+'</span><span class="rs">'+esc(when(LP.date)+', for hours from '+dShort(LP.from)+' to '+dShort(LP.to)+'. '+(LP.actual?'The amount on your payslip.':LP.known?'Estimate from the hours logged then.':'No hours were logged for those dates.'))+'</span></div>'+
      '<div class="row"><span class="rl">Military pension</span><span class="rv num">'+esc(money(cyc.pension))+'</span><span class="rs">'+esc((pDate?when(pDate)+'. ':'')+(cyc.pensionActual?'The monthly amount you entered':'Estimate after tax on code '+String(S.cfg.mpCode||'').toUpperCase()))+'</span></div>'+
      '<div class="row"><span class="rl">PIP</span><span class="rv num">'+esc(money(cyc.pip))+'</span><span class="rs">'+esc(cyc.pipCount+' '+pipDayName+(cyc.pipCount===1?'':'s')+' at '+money(S.cfg.pipWeekly||0)+(pipFirst?', '+dShort(pipFirst)+(pipLast!==pipFirst?' to '+dShort(pipLast):''):''))+'</span></div>'+
      cyc.others.map(o=>'<div class="row"><span class="rl">'+esc(o.name)+'</span><span class="rv num">'+esc(money(o.amount))+'</span><span class="rs">'+esc(when(o.date)+(o.date!==o.due?' (due '+dShort(o.due)+', a weekend or bank holiday)':'')+'. '+(o.last?'The last payment.':'Every month on the '+ordinal(parts(o.due).d)+'.'))+'</span></div>').join('')+
      '<div class="row"><span class="rl"><b>Total in</b></span><span class="rv num"><b>'+esc(money(cashTotal))+'</b></span></div>';

    /* monthly outgoings against this cycle's income */
    const LN=loanPlan(S.cfg,L,today,S.entries), monthName=k=>fmtDate(k+'-01',{month:'long',year:'numeric'}), LO=loanOutIn(LN,cyc);
    const outs=(Array.isArray(S.cfg.outgoings)?S.cfg.outgoings:[]).filter(o=>o&&typeof o.name==='string'&&Number(o.amount)>0).concat(LO?[{name:'Borrowed money, '+monthName(LO.month)+' repayment',amount:LO.amount,loan:true}]:[]);
    const outTotal=round2(outs.reduce((t,o)=>t+Number(o.amount),0)), left=round2(cashTotal-outTotal);
    $('out-rows').innerHTML=(outs.length?outs.map(o=>'<div class="row"><span class="rl">'+esc(o.name)+'</span><span class="rv num">'+esc(money(Number(o.amount)))+'</span>'+(o.loan?'<span class="rs">'+(LO.paid?'Paid back.':'From the borrowed money below.')+'</span>':'')+'</div>').join(''):'<p class="empty">No outgoings yet. Choose Change to add the amounts that leave your account each month.</p>')+
      '<div class="row"><span class="rl"><b>Total out</b></span><span class="rv num"><b>'+esc(money(outTotal))+'</b></span></div>';
    $('ledger-left').innerHTML='<div class="row total"><span class="rl">Left over</span><span class="rv num'+(left<0?' owe':'')+'">'+esc((left<0?'−':'')+money(Math.abs(left)))+'</span><span class="rs"><span class="pill '+(left>=0?'ok':'short')+'">'+(left>=0?'Covered':'Short by '+esc(money(-left)))+'</span> '+esc('Money in less money out, '+dShort(cyc.start)+' to '+dShort(cyc.end)+'.')+'</span></div>';
    $('out-edit').hidden=!S.canWrite;

    /* borrowed money: a plain summary, then the repayments as a table */
    const aimH=(S.cfg.target||0)+'h', monShortY=k=>fmtDate(k+'-01',{month:'short',year:'numeric'});
    $('loan-rows').innerHTML=LN?
      '<div class="row"><span class="rl">Borrowed</span><span class="rv num">'+esc(money(LN.amount))+'</span><span class="rs">'+esc('Paid back over '+LN.rows.length+' months'+(LN.skipped?' ('+LN.planned+' planned, plus '+LN.skipped+' for '+(LN.skipped===1?'a month':LN.skipped+' months')+' skipped)':'')+'. Each month\u2019s repayment is counted in that month\u2019s outgoings, so the hours bar under the calendar includes it.')+'</span></div>'+
      '<p class="sub">Repayments from your MA Group pay</p><div class="scroll"><table class="loan-table"><thead><tr><th scope="col">Month</th><th scope="col">Amount</th><th scope="col">Status</th></tr></thead><tbody>'+
      LN.rows.map(r=>'<tr><td>'+(S.canWrite?'<button type="button" data-loan-month="'+r.month+'" aria-label="'+esc('Change what you pay in '+monthName(r.month))+'">'+esc(monShortY(r.month))+'</button>':esc(monShortY(r.month)))+'</td><td class="num">'+esc(money(r.paid!==null?r.paid:r.due))+(r.paid!==null&&r.paid>r.share+0.005&&r.payDate>today?'<small class="extra">extra</small>':'')+'</td><td>'+(r.skipped?'<span class="pill skip">Skipped</span>':r.paid!==null&&r.payDate<=today?'<span class="pill ok">Paid</span>':(r.paid!==null||r.due>0)?esc(r.payDate<today?'Not marked paid':'Due '+dShort(r.payDate)):'Nothing due')+'</td></tr>').join('')+
      '</tbody><tfoot><tr><td>Paid so far</td><td class="num">'+esc(money(LN.paidSoFar))+'</td><td>'+esc(money(Math.max(0,LN.amount-LN.paidSoFar))+' left')+'</td></tr></tfoot></table></div>'+(S.canWrite?'<p class="hint loan-hint">Paying more one month? Tap the month to put in what you are paying. The rest is spread over the months left.</p>':'')
      :'<p class="empty">Nothing borrowed. Choose Change to add money you are paying back.</p>';
    $('loan-edit').hidden=!S.canWrite;

    /* running total: from minus the outgoings into the black */
    const R=runningTotal(S.entries,Object.assign({},S.cfg,{outgoings:outs}),today,cyc,L), rc=$('run-card');
    rc.hidden=!(R.outs>0);
    if(R.outs>0){
      const inBlack=R.today>=0, amt=$('run-amount');
      amt.textContent=(R.today<0?'\u2212':'+')+money(Math.abs(R.today));
      amt.className='run-amount num '+(inBlack?'black':'red');
      const pill=$('run-pill'); pill.textContent=inBlack?'In the black':'In the red'; pill.className='pill '+(inBlack?'ok':'short');
      let sub=inBlack?(isCur?'Your outgoings are covered for this cycle.':'Outgoings were covered.'):money(-R.today)+' to go before your outgoings are covered.';
      if(R.cross){sub+=' '+(R.cross<=today?'In the black since '+dLong(R.cross)+'.':'On course to be in the black on '+dLong(R.cross)+'.')}
      else sub+=' On course to finish the cycle '+money(-R.end)+' short.';
      $('run-sub').textContent=sub;
      const W=600,H=150,P=10, vals=R.days.map(x=>x.bal).concat([R.start,0]), lo=Math.min(...vals), hi=Math.max(...vals), span=(hi-lo)||1;
      const X=i=>P+i*(W-2*P)/Math.max(1,R.days.length), Y=v=>P+(hi-v)/span*(H-2*P), z=Y(0);
      const pts=[[X(0),Y(R.start)]]; R.days.forEach((x,i)=>{pts.push([X(i+1),Y(i?R.days[i-1].bal:R.start)]);pts.push([X(i+1),Y(x.bal)])});
      const lastPast=R.days.reduce((k,x,i)=>x.past?i:k,-1), cut=2*(lastPast+1)+1;
      const pathOf=a=>a.map((p,i)=>(i?'L':'M')+p[0].toFixed(1)+' '+p[1].toFixed(1)).join(' ');
      const pastPts=pts.slice(0,Math.max(1,cut)), futPts=pts.slice(Math.max(0,cut-1));
      const area=pathOf(pts)+' L'+X(R.days.length).toFixed(1)+' '+z.toFixed(1)+' L'+X(0).toFixed(1)+' '+z.toFixed(1)+' Z';
      const tp=lastPast>=0?[X(lastPast+1),Y(R.days[lastPast].bal)]:null;
      $('run-chart').innerHTML='<svg viewBox="0 0 '+W+' '+H+'" role="img" aria-label="'+esc('Running total from '+money(R.start)+' on '+dShort(cyc.start)+' to '+(R.today<0?'minus ':'')+money(Math.abs(R.today))+' today'+(R.cross?', crossing into the black on '+dShort(R.cross):'')+'. Forecast '+money(R.end)+' by '+dShort(cyc.end)+'.')+'">'+
        '<clipPath id="rc-below"><rect x="0" y="'+z.toFixed(1)+'" width="'+W+'" height="'+H+'"/></clipPath><clipPath id="rc-above"><rect x="0" y="0" width="'+W+'" height="'+z.toFixed(1)+'"/></clipPath>'+
        '<path d="'+area+'" fill="var(--run-red)" clip-path="url(#rc-below)"/><path d="'+area+'" fill="var(--run-black)" clip-path="url(#rc-above)"/>'+
        '<line x1="'+P+'" x2="'+(W-P)+'" y1="'+z.toFixed(1)+'" y2="'+z.toFixed(1)+'" class="run-zero"/>'+
        '<path d="'+pathOf(pastPts)+'" class="run-line"/>'+(futPts.length>1?'<path d="'+pathOf(futPts)+'" class="run-line fut"/>':'')+
        (tp?'<circle cx="'+tp[0].toFixed(1)+'" cy="'+tp[1].toFixed(1)+'" r="6" class="run-dot"/>':'')+'</svg>';
      $('run-start').textContent=money(R.start).replace('-','\u2212')+' on '+dShort(cyc.start);
      $('run-end').textContent=(R.end<0?'\u2212':'+')+money(Math.abs(R.end))+' by '+dShort(cyc.end)+' (forecast)';
      $('run-note').textContent='Money as it lands in your account: starts at minus your monthly outgoings, then adds your MA Group pay on '+dShort(R.land.date)+', the pension on its pay day and PIP each '+pipDayName+'. Solid line: so far. Dotted: still to come. The hours you work this cycle are paid on '+dShort(workingDayOnOrBefore(cyc.pay))+', in the next cycle.';
    }

    /* this tax year */
    const Y=yearForecast(S.entries,S.cfg,today);
    $('year-range').textContent=Y.ty+' to '+(Y.ty+1);
    const scale=Math.max(Y.income,BANDS.higher)*1.1||1, pct=v=>(Math.max(0,v)/scale*100).toFixed(2)+'%';
    $('ybar').innerHTML='<i class="ys-a" style="width:'+pct(Y.maSoFar)+'"></i><i class="ys-b" style="width:'+pct(Y.maAhead)+'"></i><i class="ys-c" style="width:'+pct(Y.mpGross)+'"></i>';
    $('ybar').setAttribute('aria-label','Forecast income '+money(Y.income)+': MA Group '+money(Y.maSoFar)+' so far and '+money(Y.maAhead)+' still to come, pension '+money(Y.mpGross)+'. 40% tax starts at '+money(BANDS.higher)+'.');
    $('ymarks').innerHTML='<b style="left:'+pct(BANDS.allowance)+'"><span>Tax-free to £12,570</span></b><b class="hi" style="left:'+pct(BANDS.higher)+'"><span>40% from £50,270</span></b>';
    $('ykey').innerHTML='<span><i class="ys-a"></i>MA Group so far</span><span><i class="ys-b"></i>MA Group to come</span><span><i class="ys-c"></i>Army pension</span>';
    const yr=(l,v,sub,cls)=>'<div class="row'+(cls?' '+cls:'')+'"><span class="rl">'+esc(l)+'</span><span class="rv num">'+esc(v)+'</span>'+(sub?'<span class="rs">'+esc(sub)+'</span>':'')+'</div>';
    $('year-rows').innerHTML=
      yr('Forecast income',money(Y.income),'MA Group '+money(Y.maPay)+' ('+money(Y.maSoFar)+' so far), pension '+money(Y.mpGross)+'. '+(Y.overLine>0?money(Y.overLine)+' over the 40% line.':money(-Y.overLine)+' under the 40% line.'))+
      yr('Tax due on that',money(Y.due),'Before any allowances or deductions in your tax code')+
      yr('Tax being taken',money(Y.taken),'MA Group '+money(Y.maTax)+', pension '+money(Y.mpTax))+
      yr(Y.diff>=0?'Likely refund after April':'Likely to owe after April',money(Math.abs(Y.diff)),'',' total');
    $('year-note').textContent=(Y.anchored?'':'Add your payslip\u2019s pay and tax to date in Settings to include the months before tracking began. ')+
      (Y.mpTaxKnown?'':'Add the pension tax paid so far in Settings for a closer figure. ')+
      'An estimate: it assumes your weekly aim from now until April, no more sick pay, and your current tax codes. Not tax advice.';

    /* weeks */
    $('weeks-aim').textContent=target>0?'Aim: '+target+' hours a week':'';
    $('weeks-key').hidden=!(target>0);
    const weeks=[]; let maxM=target*60*1.25;
    for(let mon=mondayOf(cyc.start);mon<=cyc.end;mon=addDays(mon,7)){
      const sun=addDays(mon,6), mins=S.entries.reduce((a,e)=>a+(e.date>=mon&&e.date<=sun?e.mins:0),0);
      weeks.push({mon:mon,sun:sun,mins:mins}); if(mins>maxM)maxM=mins;
    }
    if(!(maxM>0))maxM=60;
    $('weeks').innerHTML=weeks.map(w=>{
      const now=today>=w.mon&&today<=w.sun, future=w.mon>today;
      const label=dShort(w.mon)+' to '+dShort(w.sun), val=future&&!w.mins?'Not yet':fmtH(w.mins);
      return '<div class="week" title="'+esc(label+': '+fmtH(w.mins)+(target>0?' of '+target+'h':''))+'"><span class="wl">'+esc(label)+(now?'<em>This week</em>':'')+'</span><span class="wv num">'+esc(val)+'</span>'+
        '<div class="bar" role="img" aria-label="'+esc(label+', '+fmtH(w.mins)+(target>0?' of '+target+' hours':''))+'"><i style="width:'+(w.mins/maxM*100).toFixed(2)+'%"></i>'+(target>0?'<b style="left:'+(target*60/maxM*100).toFixed(2)+'%"></b>':'')+'</div></div>';
    }).join('');

    /* calendar and days */
    const dm=dayMap();
    const planOf=new Map(S.plans.map(p=>[p.date,p]));
    /* Monday to Friday only (Mark never works weekends), with each week's take-home and hours in the last column.
       Take-home for a week is its share of the cycle's pay (hours, sick pay and holiday pay at the cycle's
       take-home rate); weeks still to come show an estimate from planned hours, holiday or the weekly aim. */
    const P=cyc.projected||cyc, ratio=P.gross>0?P.net/P.gross:(cyc.gross>0?cyc.net/cyc.gross:0.76);
    const dRate=L.dayRate||0, sspD=S.cfg.sspDaily||0, aimDay=(S.cfg.target||0)*60/5;
    let cal='', firstShown=true, totMins=0, totNet=0, totEst=0;
    /* A cycle starting on a Saturday or Sunday folds those days into its first full week. */
    const firstMon=mondayOf(weekday(cyc.start)===6?addDays(cyc.start,2):weekday(cyc.start)===0?addDays(cyc.start,1):cyc.start);
    for(let mon=firstMon;mon<=cyc.end;mon=addDays(mon,7)){
      const from=mon===firstMon?cyc.start:mon, to=addDays(mon,6)<cyc.end?addDays(mon,6):cyc.end;
      let wMins=0, wGross=0, wEst=0, anyPast=false, anyFuture=false;
      for(let d=from;d<=to;d=addDays(d,1)){
        const x=dm.get(d), mins=x?x.mins:0, hol=!!(x&&x.holiday), sick=!mins&&L.sspSet.has(d), pl=!mins&&!hol?planOf.get(d):null, wd=weekday(d)>=1&&weekday(d)<=5;
        const paidOff=hol||!mins&&L.holSet.has(d);
        if(d<=today){anyPast=true;wMins+=mins;wGross+=mins/60*L.rate+(sick?sspD:0)}
        else{anyFuture=true;if(mins){wMins+=mins;wGross+=mins/60*L.rate}else if(paidOff){}else if(pl)wEst+=pl.mins/60*L.rate;else if(wd&&!L.holSet.has(d))wEst+=aimDay/60*L.rate}
      }
      for(let k=0;k<5;k++){
        const d=addDays(mon,k);
        if(d<cyc.start||d>cyc.end){cal+='<span class="cal-pad" aria-hidden="true"></span>';continue}
        const x=dm.get(d), mins=x?x.mins:0, hol=!!(x&&x.holiday), sick=!mins&&L.sspSet.has(d), pl=!mins&&!hol?planOf.get(d):null, p=parts(d);
        const mlab=firstShown||p.d<=5&&parts(addDays(d,-(k===0?3:1))).m!==p.m;
        firstShown=false;
        const bh=!mins&&!hol&&!pl&&BANK_HOLIDAYS.indexOf(d)>=0, off=!mins&&!hol&&!sick&&!pl&&!bh&&d<today;
        const cls='cal-day'+(bh?' bh':'')+(hol?' hol':'')+(mins?' has':'')+(pl?' plan':'')+(sick&&!pl?' ssp':'')+(off?' off':'')+(d===today?' today':'')+(d>today?' future':'');
        const label=dFull(d)+(d===today?', today':'')+(hol?', holiday':mins?', '+fmtH(mins)+' worked':bh?', bank holiday, paid at your day rate':pl?', '+fmtH(pl.mins)+' planned'+(d<today?', not yet confirmed':''):sick?', sick pay':off?', not worked':', no hours yet');
        cal+='<button type="button" class="'+cls+'" data-day="'+d+'" aria-label="'+esc(label)+'"><small>'+(mlab?esc(monShort(d)):'')+'</small><span class="cd-n">'+p.d+'</span><span class="cd-h'+(pl?' planl':sick?' sick':'')+(hol?' holl':'')+(bh?' bhl':'')+'">'+(hol?'Hol':mins?esc(fmtCompact(mins)):pl?esc(fmtCompact(pl.mins)):bh?'BH':sick?'SSP':'')+'</span></button>';
      }
      const net=wGross*ratio, est=(wGross+wEst)*ratio, future=!anyPast;
      totMins+=wMins; totNet+=net; totEst+=est;
      const sumLabel='Week of '+dShort(from)+': '+(future?'about '+money(est)+' take-home if you keep to plan':money(net)+' take-home, '+fmtH(wMins)+' worked'+(anyFuture&&wEst>0?', about '+money(est)+' by the end of the week':''));
      cal+='<div class="cal-sumcell'+(future?' est':'')+'" role="note" aria-label="'+esc(sumLabel)+'"><span class="cs-m num">'+esc((future?'\u2248':'')+moneyShort(future?est:net))+'</span><span class="cs-h num">'+esc(future?'est.':(fmtCompact(wMins)||'0h'))+'</span></div>';
    }
    /* The pay month's holiday and bank holiday pay (salary less unpaid days), paid with this cycle's pay day. */
    const PO=cyc.paidOff;
    if(PO&&PO.amount>0){
      const mName=fmtDate(PO.ym+'-01',{month:'long'}), poNet=PO.amount*ratio, poLabel=(PO.days?'Holiday and bank holiday pay, '+mName:'Rest of '+mName+'\u2019s salary');
      cal+='<div class="cal-total cal-po"><span>'+esc(poLabel)+(PO.days?' <small>'+esc(PO.days+' day'+(PO.days===1?'':'s')+' off, paid on '+dShort(workingDayOnOrBefore(cyc.pay)))+'</small>':'')+'</span></div><div class="cal-sumcell'+(isFut?' est':'')+'" role="note" aria-label="'+esc(poLabel+': about '+money(poNet)+' take-home')+'"><span class="cs-m num">'+esc((isFut?'\u2248':'')+moneyShort(poNet))+'</span><span class="cs-h num">'+esc(isFut?'est.':PO.days?PO.days+(PO.days===1?' day':' days'):'')+'</span></div>';
      totNet+=poNet; totEst+=poNet;
    }
    cal+=isFut?'<div class="cal-total"><span>Estimated total</span></div><div class="cal-sumcell tot est" role="note" aria-label="'+esc('Estimated total for this cycle: about '+money(totEst)+' take-home.')+'"><span class="cs-m num">'+esc('\u2248'+moneyShort(totEst))+'</span><span class="cs-h num">est.</span></div>'
      :'<div class="cal-total"><span>Total so far</span></div><div class="cal-sumcell tot" role="note" aria-label="'+esc('Total so far: '+money(totNet)+' take-home, '+fmtH(totMins)+' worked. About '+money(totEst)+' by '+dShort(cyc.end)+'.')+'"><span class="cs-m num">'+esc(moneyShort(totNet))+'</span><span class="cs-h num">'+esc(fmtCompact(totMins)||'0h')+'</span></div>';
    $('cal').innerHTML=cal;
    /* hours that cover next month's outgoings */
    const CV=hoursCover(S.cfg,L,cyc,today,loanPlan(S.cfg,L,today,S.entries)), cvEl=$('cover');
    cvEl.hidden=!CV||!ready;
    if(CV&&ready){
      const nm=CV.needMins, w=CV.worked, scale=Math.max(nm||0,w,CV.aimMins,60)*1.08, pc=m=>(Math.min(m,scale)/scale*100).toFixed(2);
      let bars='';
      if(nm===null){bars='<i class="b-below" style="left:0;width:'+pc(w)+'%"></i>'}
      else if(CV.covered){bars='<i class="b-cover" style="left:0;width:'+pc(nm)+'%"></i><i class="b-left" style="left:'+pc(nm)+'%;width:'+(pc(w)-pc(nm)).toFixed(2)+'%"></i>'}
      else bars='<i class="'+(CV.onPace?'b-cover':'b-below')+'" style="left:0;width:'+pc(w)+'%"></i>';
      const mpos=nm===null?0:Number(pc(nm)), lab=nm===null?'':(nm===0?'Covered without hours':fmtH(nm)+' covers outgoings');
      const span=dShort(CV.next.start)+' to '+dShort(CV.next.end);
      const aria=fmtH(w)+' worked. '+(nm===null?'Outgoings cannot be covered by hours alone.':nm===0?'Outgoings are covered without hours.':fmtH(nm)+' covers next month’s outgoings. '+(CV.covered?money(CV.leftOver)+' left over so far.':(CV.onPace?'On track.':'Behind.')+' '+fmtH(nm-w)+' still needed.'));
      let rows='<div class="row"><span class="rl">Outgoings '+esc(span)+'</span><span class="rv num">'+esc(money(CV.outs))+'</span>'+(CV.loan?'<span class="rs">'+esc('The '+money(CV.loan)+' loan repayment included.')+'</span>':'')+'</div>'+
        '<div class="row"><span class="rl">'+(CV.oth?'Covered by pension, PIP and other money in':'Covered by pension and PIP')+'</span><span class="rv num">'+esc(money(Math.min(CV.outs,round2(CV.pen+CV.pip+CV.oth))))+'</span><span class="rs">'+esc('Pension '+money(CV.pen)+', PIP '+money(CV.pip)+(CV.oth?', other money in '+money(CV.oth):'')+'.')+'</span></div>'+
        '<div class="row"><span class="rl"><b>Left for your hours</b></span><span class="rv num"><b>'+esc(money(CV.needNet))+'</b></span><span class="rs">'+esc(nm===null?'More than hours alone can cover.':nm===0?'Nothing: the pension and PIP cover it all.':'Covered at '+fmtH(nm)+' worked.')+'</span></div>'+
        '<div class="row"><span class="rl">Worked '+(CV.past?'':'so far')+'</span><span class="rv num">'+esc(fmtH(w))+'</span></div>';
      if(nm===null)rows+='<div class="row"><span class="rl redt">Outgoings</span><span class="rv num redt">Not covered by hours</span></div>';
      else if(CV.covered)rows+='<div class="row"><span class="rl green">Left over'+(CV.past?'':' so far')+'</span><span class="rv num green">'+esc(money(CV.leftOver))+'</span></div>';
      else rows+='<div class="row"><span class="rl'+(CV.onPace?'':' redt')+'">Still needed</span><span class="rv num'+(CV.onPace?'':' redt')+'">'+esc(fmtH(nm-w)+(CV.past?'':' by '+dShort(cyc.end)))+'</span><span class="rs">'+esc(CV.onPace?'On track for the days gone so far.':'Behind for the days gone so far.')+'</span></div>';
      cvEl.innerHTML='<h3>Covering next month’s outgoings</h3><p class="csub">'+esc('These hours are paid '+dShort(workingDayOnOrBefore(cyc.pay))+', for '+span+'.')+'</p>'+
        '<div class="cbar-wrap">'+(nm?'<span class="cmark-l'+(mpos>75?' end':mpos<25?' start':'')+'" style="left:'+mpos+'%">'+esc(lab)+'</span><span class="cmark" style="left:'+mpos+'%"></span>':'')+
        '<div class="cbar" role="img" aria-label="'+esc(aria)+'">'+bars+'</div></div>'+
        '<p class="ckey" aria-hidden="true"><span><i class="k1"></i>Below</span><span><i class="k2"></i>Covering outgoings</span><span><i class="k3"></i>Money left over</span></p>'+
        '<div class="rows">'+rows+'</div>'+
        '<p class="cnote">'+esc('Each hour after '+(nm?fmtH(nm):'that')+' leaves about '+money(CV.perHour)+'.')+'</p>';
    }
    const cycPlan=S.plans.filter(p=>p.date>=cyc.start&&p.date<=cyc.end&&!dm.has(p.date)).reduce((t,p)=>t+p.mins,0);
    $('cal-sum').textContent=fmtH(cyc.mins)+(isCur?' so far':'')+(cycPlan?', '+fmtH(cycPlan)+' planned':'');
    $('cal-hint').hidden=!S.canWrite;
    const hl=S.cfg.holidayLeft, hasLeft=hl!==null&&hl!==undefined&&hl!==''&&isFinite(Number(hl));
    const booked=S.entries.filter(e=>e.holiday&&(!isYmd(S.cfg.holidayAsOf)||e.date>=S.cfg.holidayAsOf)).length;
    $('cal-hol').textContent=hasLeft?'Holiday: '+booked+' day'+(booked===1?'':'s')+' marked, '+Math.max(0,Number(hl)-booked)+' left of '+Number(hl)+'. Paid at '+money(L.dayRate)+' a day.':(booked?booked+' holiday day'+(booked===1?'':'s')+' marked, paid at '+money(L.dayRate)+' a day.':'');
    $('cal-hol').hidden=!$('cal-hol').textContent;
    const days=[...dm.values()].filter(x=>x.date>=cyc.start&&x.date<=cyc.end).sort((x,y)=>x.date<y.date?1:-1);
    $('entries-sum').textContent=days.length?fmtH(cyc.mins)+' over '+days.length+(days.length===1?' day':' days'):'';
    $('entries').innerHTML=days.length?days.map(x=>{
      const sub=[x.shifts.length?shiftText(x.shifts):'',...x.notes].filter(Boolean).join('. ');
      const inner='<span class="rl">'+esc(dLong(x.date))+'</span><span class="rv num">'+esc(x.holiday?'Holiday':fmtH(x.mins))+'</span>'+(sub?'<span class="rs">'+esc(sub)+'</span>':'');
      return S.canWrite?'<button type="button" class="row" data-day="'+x.date+'" aria-label="'+esc('Change '+dFull(x.date)+', '+fmtH(x.mins))+'">'+inner+'</button>':'<div class="row">'+inner+'</div>';
    }).join(''):'<p class="empty">'+(ready?(isCur?'No hours logged in this cycle yet.'+(S.canWrite?' Tap a day on the calendar to add them.':''):'No hours were logged in this cycle.'):'Loading.')+'</p>';

    /* running totals */
    const sum=rows=>rows.reduce((a,r)=>({mins:a.mins+r.mins,gross:a.gross+r.gross,net:a.net+r.net,total:a.total+r.total}),{mins:0,gross:0,net:0,total:0});
    const tyNow=taxYearOf(L.current.pay), tyRows=past.filter(c=>c.ty===tyNow), ty=sum(tyRows), all=sum(past);
    $('ty-label').textContent='Tax year '+tyNow+' to '+(tyNow+1)+', as tracked here';
    $('totals-note').textContent='from '+dYear(L.cycles[0].start);
    const trio=t=>stat('Hours',fmtH(t.mins))+stat('Before tax',money(t.gross))+stat('Take-home',money(t.net));
    $('ty-stats').innerHTML=trio(ty); $('all-stats').innerHTML=trio(all);
    $('hist').innerHTML=past.slice().reverse().map(c=>
      '<tr><td><button type="button" data-view="'+c.start+'">'+esc(dShort(c.start)+' to '+dShort(c.end))+'</button></td><td class="num">'+esc(fmtH(c.mins))+'</td><td class="num">'+esc(money(c.net))+'</td><td class="num">'+esc(money(c.total))+'</td></tr>').join('');
    $('hist-foot').innerHTML='<tr><td>All cycles</td><td class="num">'+esc(fmtH(all.mins))+'</td><td class="num">'+esc(money(all.net))+'</td><td class="num">'+esc(money(all.total))+'</td></tr>';

  }

  /* ---------- actions ---------- */
  function writeFailed(e){
    if(e&&e.code==='permission-denied'){S.canWrite=false;render();toast('This sign-in is not allowed to change the ledger.')}
    else if(e&&e.code==='unavailable')toast('No connection. It will save when you are back online.');
    else if(e&&e.code==='resource-exhausted')toast('The ledger is busy. Try again in a minute.');
    else toast('That did not save. Try again.');
  }
  document.addEventListener('click',ev=>{
    const t=ev.target.closest('button'); if(!t)return;
    if(t.dataset.view){S.view=t.dataset.view;render();window.scrollTo({top:0,behavior:'smooth'})}
    else if(t.dataset.day){openDay(t.dataset.day)}
    else if(t.dataset.removeOut!==undefined){const r=readOuts();r.splice(Number(t.dataset.removeOut),1);drawOuts(r.length?r:[{name:'',amount:''}])}
    else if(t.dataset.removeShift!==undefined){const rows=readRows();rows.splice(Number(t.dataset.removeShift),1);drawShifts(rows);const f=document.querySelector('#shifts [data-k="start"]');if(f)f.focus()}
    else if(t.dataset.loanMonth){$('loan-edit').click();const f=$('lp-'+t.dataset.loanMonth);if(f){f.focus();f.select()}}
    else if(t.dataset.openSettings!==undefined){openSettings()}
    else if(t.dataset.close!==undefined){t.closest('dialog').close()}
  });
  $('btn-prev').addEventListener('click',()=>{const L=S.ledger,i=L.cycles.findIndex(c=>c.start===S.view);if(i>0){S.view=L.cycles[i-1].start;render()}});
  $('btn-next').addEventListener('click',()=>{const L=S.ledger,i=L.cycles.findIndex(c=>c.start===S.view);if(i<L.cycles.length-1){S.view=L.cycles[i+1].start;render()}});

  /* Hours logged folds away; each phone remembers whether it was open. */
  /* ---------- sections: fold away and arrange (Mark, 27 November 2026) ----------
     Each person has their own order and folds: kept on the phone and in config/layout-{uid}, so they follow
     the sign-in to the iPhone, the Duo and the Mac. Arranging is its own mode, so a scroll never moves a section. */
  const PANELS=[...document.querySelectorAll('#panels > .panel')], DEFAULT_ORDER=PANELS.map(p=>p.dataset.panel);
  const LAYOUT={order:DEFAULT_ORDER.slice(),collapsed:['entries'],at:0};
  const CHEV='<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';
  const UP='<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"/></svg>';
  const DOWN='<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14M6 13l6 6 6-6"/></svg>';
  const GRIP='<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg>';
  PANELS.forEach(p=>{
    const t=p.dataset.title, c=document.createElement('div'); c.className='pctl';
    c.innerHTML='<button type="button" class="pbtn ptog" aria-expanded="true" aria-label="'+esc('Hide '+t)+'" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown">'+CHEV+'</button>';
    p.querySelector('.phead').appendChild(c);
  });
  function cleanLayout(x){
    if(!x||!Array.isArray(x.order))return null;
    const order=x.order.filter(k=>DEFAULT_ORDER.includes(k)).filter((k,i,a)=>a.indexOf(k)===i);
    DEFAULT_ORDER.forEach(k=>{if(!order.includes(k))order.push(k)});
    return {order:order,collapsed:Array.isArray(x.collapsed)?x.collapsed.filter(k=>DEFAULT_ORDER.includes(k)):[],at:Number(x.at)||0};
  }
  function applyLayout(){
    const box=$('panels');
    const now=[...box.children].filter(x=>x.classList.contains('panel')).map(x=>x.dataset.panel);
    if(now.join()!==LAYOUT.order.join())LAYOUT.order.forEach(k=>{const p=box.querySelector(':scope > [data-panel="'+k+'"]');if(p)box.appendChild(p)});
    PANELS.forEach(p=>{const c=LAYOUT.collapsed.includes(p.dataset.panel), b=p.querySelector('.ptog');p.classList.toggle('collapsed',c);b.setAttribute('aria-expanded',String(!c));b.setAttribute('aria-label',(c?'Show ':'Hide ')+p.dataset.title)});
  }
  let layoutTimer=null;
  function saveLayout(){
    LAYOUT.at=Date.now();
    try{localStorage.setItem('hp-layout',JSON.stringify(LAYOUT))}catch(e){}
    clearTimeout(layoutTimer);
    layoutTimer=setTimeout(()=>{if(S.db&&S.user&&S.user.uid)S.db.doc('config/layout-'+S.user.uid).set({order:LAYOUT.order,collapsed:LAYOUT.collapsed,at:LAYOUT.at}).catch(()=>{})},600);
  }
  function takeLayout(x){const c=cleanLayout(x);if(c&&c.at>LAYOUT.at&&!drag){Object.assign(LAYOUT,c);applyLayout()}}
  try{
    const saved=JSON.parse(localStorage.getItem('hp-layout')||'null');
    if(saved)takeLayout(saved);
    else if(localStorage.getItem('hp-fold-entries')==='1'){LAYOUT.collapsed=[];}
  }catch(e){}
  applyLayout();
  S.watchLayout=db=>{if(S.user&&S.user.uid)return db.doc('config/layout-'+S.user.uid).onSnapshot(snap=>{if(snap.exists)takeLayout(snap.data())},()=>{})};
  function moveBy(key,step){
    const vis=LAYOUT.order.filter(k=>{const p=document.querySelector('#panels > [data-panel="'+k+'"]');return p&&!p.hidden});
    const i=vis.indexOf(key), j=i+step; if(i<0||j<0||j>=vis.length)return;
    const other=vis[j], a=LAYOUT.order.indexOf(key), b=LAYOUT.order.indexOf(other);
    LAYOUT.order[a]=other; LAYOUT.order[b]=key; applyLayout(); saveLayout();
  }
  $('panels').addEventListener('click',ev=>{
    const b=ev.target.closest('.ptog'); if(!b)return;
    const k=b.closest('.panel').dataset.panel, i=LAYOUT.collapsed.indexOf(k);
    if(i>=0)LAYOUT.collapsed.splice(i,1);else LAYOUT.collapsed.push(k);
    applyLayout(); saveLayout();
  });
  /* Keyboard: Alt and the up or down arrow on a section's fold button moves the section. */
  $('panels').addEventListener('keydown',ev=>{
    const b=ev.target.closest&&ev.target.closest('.ptog'); if(!b||!ev.altKey||(ev.key!=='ArrowUp'&&ev.key!=='ArrowDown'))return;
    ev.preventDefault(); moveBy(b.closest('.panel').dataset.panel,ev.key==='ArrowUp'?-1:1); b.focus(); toast(b.closest('.panel').dataset.title+' moved');
  });
  /* Like moving apps on an iPhone: press and hold a section's heading until it lifts, then drag it.
     While one is lifted, every section shows just its heading so the list is short; letting go opens them again. */
  let drag=null, hold=null;
  const HOLD_MS=420;
  function startDrag(p,y){
    const off=Math.max(8,Math.min(y-p.getBoundingClientRect().top,40));
    document.body.classList.add('reordering');
    const top=p.getBoundingClientRect().top; window.scrollBy(0,top-(y-off));
    drag={p:p,off:off,t:0,y:y}; p.classList.add('lifted');
    if(navigator.vibrate)try{navigator.vibrate(12)}catch(e){}
  }
  function moveDrag(y){
    const p=drag.p, box=$('panels'); drag.y=y;
    const r=p.getBoundingClientRect(), mid=y-drag.off+r.height/2;
    const others=[...box.children].filter(x=>x!==p&&x.classList.contains('panel')&&!x.hidden);
    const before=others.find(x=>{const q=x.getBoundingClientRect();return mid<q.top+q.height/2});
    if(before){if(p.nextElementSibling!==before)box.insertBefore(p,before)}else if(box.lastElementChild!==p)box.appendChild(p);
    p.style.transform=''; const nat=p.getBoundingClientRect().top;
    drag.t=(y-drag.off)-nat; p.style.transform='translateY('+drag.t+'px)';
    const vh=window.visualViewport?window.visualViewport.height:window.innerHeight;
    if(y<80)window.scrollBy(0,-12); else if(y>vh-80)window.scrollBy(0,12);
  }
  function endDrag(){
    const p=drag.p, y=drag.y, off=drag.off; drag=null;
    p.style.transform=''; p.classList.remove('lifted'); document.body.classList.remove('reordering');
    LAYOUT.order=[...$('panels').children].filter(x=>x.classList.contains('panel')).map(x=>x.dataset.panel);
    applyLayout(); saveLayout();
    window.scrollBy(0,p.getBoundingClientRect().top-(y-off));
  }
  $('panels').addEventListener('pointerdown',ev=>{
    if(drag||ev.button>0)return;
    const h=ev.target.closest('.phead'); if(!h||ev.target.closest('button,a,input,select,label'))return;
    const p=h.closest('.panel'), x0=ev.clientX, y0=ev.clientY, id=ev.pointerId;
    clearTimeout(hold&&hold.timer);
    hold={id:id,x0:x0,y0:y0,y:y0,p:p,timer:setTimeout(()=>{if(!hold)return;startDrag(p,hold.y);try{h.setPointerCapture(id)}catch(e){}hold=null},HOLD_MS)};
  });
  document.addEventListener('pointermove',ev=>{
    if(hold&&ev.pointerId===hold.id){hold.y=ev.clientY;if(Math.abs(ev.clientX-hold.x0)>8||Math.abs(ev.clientY-hold.y0)>8){clearTimeout(hold.timer);hold=null}}
    else if(drag){ev.preventDefault();moveDrag(ev.clientY)}
  });
  const stopHold=ev=>{if(hold&&ev.pointerId===hold.id){clearTimeout(hold.timer);hold=null}else if(drag)endDrag()};
  document.addEventListener('pointerup',stopHold); document.addEventListener('pointercancel',stopHold);
  /* While a section is lifted the page must not scroll under the finger (iPhone). */
  document.addEventListener('touchmove',ev=>{if(drag)ev.preventDefault()},{passive:false});
  document.addEventListener('contextmenu',ev=>{if(drag||hold&&ev.target.closest('.phead'))ev.preventDefault()});

  /* ---------- a day's shifts ---------- */
  const X_ICON='<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
  function readRows(){return [...document.querySelectorAll('#shifts .shift')].map(r=>({start:normTime(r.querySelector('[data-k="start"]').value),end:normTime(r.querySelector('[data-k="end"]').value)}))}
  const CLOCK='<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
  function timeField(id,k,label,val){
    return '<div class="field"><label for="'+id+'">'+label+'</label><div class="tbox"><input id="'+id+'" data-k="'+k+'" type="text" inputmode="numeric" autocomplete="off" maxlength="5" placeholder="hh:mm" value="'+esc(val)+'">'+
      '<span class="wheel">'+CLOCK+'<input type="time" data-wheel="'+id+'" aria-label="'+esc(label+' on a wheel')+'"></span></div><span class="err" hidden></span></div>';
  }
  /* The wheel opens on the typed time, or the shift before it, never on the clock time (which crept a minute each time). */
  function syncWheels(){
    let prev='09:00';
    document.querySelectorAll('#shifts [data-k]').forEach(t=>{
      const v=normTime(t.value), ok=timeMins(v)!==null, w=document.querySelector('[data-wheel="'+t.id+'"]');
      if(w)w.value=ok?v:prev; if(ok)prev=v;
    });
  }
  function drawShifts(rows){
    $('shifts').innerHTML=rows.map((r,i)=>'<div class="shift"><p class="shift-n">Shift '+(i+1)+'</p>'+
      timeField('sh'+i+'s','start','Start',r.start)+timeField('sh'+i+'e','end','Finish',r.end)+
      (rows.length>1?'<button class="icon-btn" type="button" data-remove-shift="'+i+'" aria-label="Remove shift '+(i+1)+'">'+X_ICON+'</button>':'<span></span>')+'</div>').join('');
    $('add-shift').hidden=rows.length>=6;
    syncWheels(); showDayTotal();
  }
  function showDayTotal(){$('day-total').textContent=fmtH(shiftMins(readRows()))}
  function wheelPicked(ev){
    const w=ev.target; if(!w.dataset||!w.dataset.wheel||!w.value)return;
    const t=$(w.dataset.wheel); t.value=w.value; clearBad(t);
  }
  $('shifts').addEventListener('input',ev=>{wheelPicked(ev);syncWheels();showDayTotal()});
  $('shifts').addEventListener('change',ev=>{wheelPicked(ev);syncWheels();showDayTotal()});
  $('shifts').addEventListener('focusout',ev=>{const t=ev.target;if(t.dataset&&t.dataset.k){const v=normTime(t.value);if(v!==t.value)t.value=v}});
  $('shifts').addEventListener('click',ev=>{const w=ev.target.closest&&ev.target.closest('[data-wheel]');if(w&&w.showPicker){try{w.showPicker()}catch(e){}}});
  $('add-shift').addEventListener('click',()=>{
    const rows=readRows(); rows.push({start:'',end:''}); drawShifts(rows);
    const all=document.querySelectorAll('#shifts [data-k="start"]'); all[all.length-1].focus();
  });
  function openDay(date){
    if(!S.db||!isYmd(date))return;
    if(!S.canWrite){toast('This sign-in is not allowed to change the ledger.');return}
    const x=dayMap().get(date), pl=S.plans.find(p=>p.date===date)||null;
    S.day={date:date,ids:(x?x.ids:[]).concat(pl&&!(x&&x.ids.includes(pl.id))?[pl.id]:[]),plan:pl};
    const planMode=!x&&(pl||date>todayYmd());
    $('d-worked').checked=!planMode; $('d-planned').checked=!!planMode;
    $('d-plan-note').hidden=!(pl&&!x);
    $('dlg-day-title').textContent=dFull(date);
    $('d-hol').checked=!!(x&&x.holiday); $('d-hol-rate').textContent='('+money(dayRate(S.cfg))+')';
    const untimed=x&&!x.shifts.length&&!x.holiday;
    $('day-legacy').textContent=untimed?'This day has '+fmtH(x.mins)+' logged without times. Saving shifts replaces it.':'';
    $('day-legacy').hidden=!untimed;
    $('d-note').value=x?x.notes.join('. ').slice(0,140):'';
    const src=x&&x.shifts.length?x.shifts:(!x&&pl&&pl.shifts.length?pl.shifts:null);
    drawShifts(src?src.map(s=>({start:s.start,end:s.end})):[{start:'',end:''}]);
    if(!x&&pl&&pl.note)$('d-note').value=pl.note;
    const clr=$('d-clear'); clr.hidden=!x&&!pl; clr.textContent='Clear day'; clr.dataset.armed='';
    syncHol();
    $('dlg-day').showModal();
  }
  function syncMode(){const pm=$('d-planned').checked&&!$('d-hol').checked;$('d-save').textContent=pm?'Save plan':'Save';$('d-mode').hidden=$('d-hol').checked}
  document.querySelectorAll('input[name="d-mode"]').forEach(r=>r.addEventListener('change',syncMode));
  $('d-confirm').addEventListener('click',()=>{$('d-worked').checked=true;syncMode();$('day-form').requestSubmit()});
  function syncHol(){syncMode();const on=$('d-hol').checked;$('shifts').hidden=on;$('add-shift').hidden=on||document.querySelectorAll('#shifts .shift').length>=6;if(on)$('day-total').textContent='Holiday';else showDayTotal()}
  $('d-hol').addEventListener('change',syncHol);
  $('day-form').addEventListener('submit',async ev=>{
    ev.preventDefault(); const day=S.day; if(!day||!S.db)return;
    if($('d-hol').checked){
      const note=$('d-note').value.trim().slice(0,140), btn=$('d-save'); btn.disabled=true;
      try{
        await S.db.collection('hours').doc(day.date).set({date:day.date,mins:0,shifts:[],holiday:true,note:note,at:Date.now()});
        for(const id of day.ids)if(id!==day.date)await S.db.collection('hours').doc(id).delete();
        $('dlg-day').close(); S.view=cycleOf(day.date).start; render(); toast('Holiday marked for '+dLong(day.date));
      }catch(e){writeFailed(e)}
      btn.disabled=false; return;
    }
    const rowsEl=[...document.querySelectorAll('#shifts .shift')]; let firstBad=null; const good=[];
    const bad=(el,msg)=>{markBad(el,msg);if(!firstBad)firstBad=el};
    rowsEl.forEach(r=>{
      const si=r.querySelector('[data-k="start"]'), ei=r.querySelector('[data-k="end"]');
      clearBad(si);clearBad(ei);
      si.value=normTime(si.value); ei.value=normTime(ei.value);
      if(!si.value&&!ei.value)return;
      const s=timeMins(si.value), e=timeMins(ei.value);
      if(s===null&&si.value){bad(si,'Check this: a time like 0630 or 17:03');}
      if(e===null&&ei.value){bad(ei,'Check this: a time like 0630 or 17:03');}
      if(s===null&&!si.value)bad(si,'Missing information');
      if(e===null&&!ei.value)bad(ei,'Missing information');
      else if(s!==null&&e<=s)bad(ei,'Check this: finish after the start');
      if(s!==null&&e!==null&&e>s)good.push({start:si.value,end:ei.value,s:s,e:e,el:si});
    });
    good.sort((x,y)=>x.s-y.s);
    for(let i=1;i<good.length;i++)if(good[i].s<good[i-1].e)bad(good[i].el,'Check this: overlaps another shift');
    if(!firstBad&&!good.length){const f=rowsEl[0].querySelector('[data-k="start"]');bad(f,'Missing information');}
    if(firstBad){firstBad.focus();return}
    const shifts=good.map(g=>({start:g.start,end:g.end})), mins=shiftMins(shifts), note=$('d-note').value.trim().slice(0,140);
    const btn=$('d-save'); btn.disabled=true;
    try{
      const planned=$('d-planned').checked;
      await S.db.collection('hours').doc(day.date).set({date:day.date,mins:mins,shifts:shifts,note:note,planned:planned,at:Date.now()});
      for(const id of day.ids)if(id!==day.date)await S.db.collection('hours').doc(id).delete();
      $('dlg-day').close(); S.view=cycleOf(day.date).start; render();
      toast((planned?'Planned ':day.plan?'Confirmed ':'Saved ')+fmtH(mins)+' for '+dLong(day.date));
    }catch(e){writeFailed(e)}
    btn.disabled=false;
  });
  $('d-clear').addEventListener('click',async()=>{
    const clr=$('d-clear'), day=S.day; if(!day||!S.db)return;
    if(!clr.dataset.armed){clr.dataset.armed='1';clr.textContent='Tap again to clear';return}
    clr.disabled=true;
    try{for(const id of day.ids)await S.db.collection('hours').doc(id).delete();$('dlg-day').close();toast('Cleared '+dLong(day.date))}catch(e){writeFailed(e)}
    clr.disabled=false;
  });

  /* ---------- monthly outgoings ---------- */
  const X2='<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
  function readOuts(){return [...document.querySelectorAll('#outs .out')].map(r=>({name:r.querySelector('[data-k="name"]').value,amount:r.querySelector('[data-k="amount"]').value}))}
  function drawOuts(rows){
    $('outs').innerHTML=rows.map((r,i)=>'<div class="out">'+
      '<div class="field"><label for="on'+i+'">What</label><input id="on'+i+'" data-k="name" type="text" maxlength="40" autocomplete="off" value="'+esc(r.name)+'"><span class="err" hidden></span></div>'+
      '<div class="field"><label for="oa'+i+'">£ a month</label><input id="oa'+i+'" data-k="amount" type="text" inputmode="decimal" autocomplete="off" value="'+esc(r.amount)+'"><span class="err" hidden></span></div>'+
      '<button class="icon-btn" type="button" data-remove-out="'+i+'" aria-label="Remove '+esc(r.name||'this outgoing')+'">'+X2+'</button></div>').join('');
    $('out-add').hidden=rows.length>=30;
  }
  /* a link ending #outgoings=<base64url JSON list> opens this sheet filled in, for checking before Save */
  function readOutLink(){
    const m=/^#outgoings=([A-Za-z0-9_-]+)$/.exec(location.hash||''); if(!m)return;
    try{
      const txt=new TextDecoder().decode(Uint8Array.from(atob(m[1].replace(/-/g,'+').replace(/_/g,'/')),ch=>ch.charCodeAt(0)));
      const list=JSON.parse(txt);
      if(Array.isArray(list))S.pendingOuts=list.filter(o=>o&&typeof o.name==='string'&&Number(o.amount)>0).slice(0,30).map(o=>({name:o.name.slice(0,40),amount:String(Number(o.amount))}));
    }catch(e){}
    try{history.replaceState(null,'',location.pathname+location.search)}catch(e){}
    applyOutLink();
  }
  function applyOutLink(){
    if(!S.pendingOuts||!S.db||!S.got.cfg||!S.canWrite)return;
    const merged=(Array.isArray(S.cfg.outgoings)?S.cfg.outgoings:[]).map(x=>({name:x.name||'',amount:String(x.amount)}));
    for(const n of S.pendingOuts){const i=merged.findIndex(x=>x.name.trim().toLowerCase()===n.name.trim().toLowerCase());if(i>=0)merged[i]=n;else merged.push(n)}
    S.pendingOuts=null;
    document.querySelectorAll('dialog[open]').forEach(d=>d.close());
    drawOuts(merged); $('dlg-out').showModal(); toast('Check the list, then tap Save');
  }
  window.addEventListener('hashchange',readOutLink);

  /* a link ending #update=<base64url JSON {settings..., outgoings:[...]}> shows each change for checking, then Apply */
  const UPD={salary:['Full-time salary','money'],contractHours:['Contracted hours a week','num'],target:['Weekly aim (hours)','num'],
    maTaxCode:['MA Group tax code','code'],pensionPct:['Workplace pension %','num'],ytdDate:['Payslip pay date','date'],ytdTaxable:['Taxable pay to date','money'],
    ytdTax:['Tax paid to date','money'],mpGross:['Pension a year','money'],mpCode:['Pension tax code','code'],mpActual:['Pension that arrives each month','money'],
    mpDay:['Pension paid on day','num'],mpTaxYtd:['Pension tax paid so far','money'],pipWeekly:['PIP each week','money'],pipDay:['PIP paid on','weekday'],
    sspDaily:['Sick pay a day','money'],holidayLeft:['Holiday days left','num'],holidayAsOf:['Holiday left counted from','date'],sspFrom:['Sick pay started on','date'],salaryEstimated:['Salary marked as estimated','bool']};
  const WD=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
  function showVal(k,v){const t=UPD[k][1];if(v===null||v===undefined||v==='')return 'not set';
    if(t==='money')return money(Number(v));if(t==='date')return isYmd(v)?dYear(v):String(v);if(t==='weekday')return WD[v]||String(v);if(t==='bool')return v?'Yes':'No';return String(v)}
  function cleanUpd(k,v){const t=UPD[k][1];
    if(t==='money'||t==='num'){const n=Number(v);return isFinite(n)&&n>=0&&n<10000000?n:undefined}
    if(t==='code')return typeof v==='string'&&parseCode(v)?v.trim().toUpperCase():undefined;
    if(t==='date')return isYmd(v)?v:undefined; if(t==='weekday'){const n=Number(v);return n>=0&&n<=6?n:undefined}
    if(t==='bool')return !!v; return undefined}
  function readUpdateLink(){
    const m=/^#update=([A-Za-z0-9_-]+)$/.exec(location.hash||''); if(!m)return;
    try{S.pendingUpdate=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(m[1].replace(/-/g,'+').replace(/_/g,'/')),ch=>ch.charCodeAt(0))))}catch(e){S.pendingUpdate=null}
    try{history.replaceState(null,'',location.pathname+location.search)}catch(e){}
    applyUpdateLink();
  }
  function applyUpdateLink(){
    const u=S.pendingUpdate; if(!u||typeof u!=='object'||!S.db||!S.got.cfg||!S.canWrite)return;
    S.pendingUpdate=null;
    const changes={}, rows=[];
    Object.keys(UPD).forEach(k=>{if(!(k in u))return;const v=cleanUpd(k,u[k]);if(v===undefined)return;if(String(S.cfg[k])===String(v))return;
      changes[k]=v;rows.push('<div class="row"><span class="rl">'+esc(UPD[k][0])+'</span><span class="rv num">'+esc(showVal(k,v))+'</span><span class="rs">Was '+esc(showVal(k,S.cfg[k]))+'</span></div>')});
    if(Array.isArray(u.outgoings)){
      const merged=(Array.isArray(S.cfg.outgoings)?S.cfg.outgoings:[]).map(x=>({name:x.name,amount:Number(x.amount)}));
      u.outgoings.filter(o=>o&&typeof o.name==='string'&&Number(o.amount)>0).slice(0,30).forEach(o=>{const n={name:o.name.slice(0,40),amount:Number(o.amount)};const i=merged.findIndex(x=>x.name.trim().toLowerCase()===n.name.trim().toLowerCase());if(i>=0)merged[i]=n;else merged.push(n)});
      changes.outgoings=merged;
      rows.push('<div class="row"><span class="rl">Monthly outgoings</span><span class="rv num">'+esc(money(merged.reduce((t,o)=>t+o.amount,0)))+'</span><span class="rs">'+esc(merged.map(o=>o.name+' '+money(o.amount)).join(', '))+'</span></div>');
    }
    if(Array.isArray(u.incomes)){
      const merged=(Array.isArray(S.cfg.incomes)?S.cfg.incomes:[]).slice();
      u.incomes.filter(o=>o&&typeof o.name==='string'&&Number(o.amount)>0&&Number(o.day)>=1&&Number(o.day)<=28).slice(0,12).forEach(o=>{const n=Object.assign({name:o.name.slice(0,40),amount:Number(o.amount),day:Math.round(Number(o.day))},isYmd(o.until)?{until:o.until}:{},isYmd(o.from)?{from:o.from}:{});const i=merged.findIndex(x=>x.name.trim().toLowerCase()===n.name.trim().toLowerCase());if(i>=0)merged[i]=n;else merged.push(n)});
      changes.incomes=merged;
      rows.push('<div class="row"><span class="rl">Other money in</span><span class="rv num">'+esc(merged.length+' payment'+(merged.length===1?'':'s'))+'</span><span class="rs">'+esc(merged.map(o=>o.name+' '+money(o.amount)+' on the '+ordinal(o.day)+(o.until?', last '+dShort(o.until)+' '+o.until.slice(0,4):'')).join('; '))+'</span></div>');
    }
    if(!rows.length){toast('Your settings already match the link');return}
    S.updateChanges=changes;
    document.querySelectorAll('dialog[open]').forEach(d=>d.close());
    $('update-rows').innerHTML=rows.join(''); $('dlg-update').showModal();
  }
  $('update-form').addEventListener('submit',async ev=>{
    ev.preventDefault(); if(!S.db||!S.updateChanges)return;
    const btn=$('update-apply'); btn.disabled=true;
    try{await S.db.doc('config/main').set(Object.assign({},S.cfg,S.updateChanges));S.updateChanges=null;$('dlg-update').close();toast('Settings updated')}catch(e){writeFailed(e)}
    btn.disabled=false;
  });
  window.addEventListener('hashchange',readUpdateLink);

  /* figures.json: Mark's figures kept in the repository at his request. When its stamp is new, merge it into config/main once. */
  let figuresAt=0;
  async function applyFigures(){
    if(!S.db||!S.got.cfg||!S.canWrite||Date.now()-figuresAt<60000)return; figuresAt=Date.now();
    try{
      const r=await fetch('figures.json?t='+Date.now(),{cache:'no-store'}); if(!r.ok)return;
      const f=await r.json(); if(!f||typeof f.stamp!=='string'||!f.stamp||f.stamp===S.cfg.figuresStamp)return;
      const changes={figuresStamp:f.stamp}, set=f.settings&&typeof f.settings==='object'?f.settings:{};
      Object.keys(UPD).forEach(k=>{if(k in set){const v=cleanUpd(k,set[k]);if(v!==undefined)changes[k]=v}});
      if(Array.isArray(f.outgoings)){
        const merged=(Array.isArray(S.cfg.outgoings)?S.cfg.outgoings:[]).map(x=>({name:x.name,amount:Number(x.amount)}));
        f.outgoings.filter(o=>o&&typeof o.name==='string'&&Number(o.amount)>0).slice(0,30).forEach(o=>{const n={name:o.name.slice(0,40),amount:Number(o.amount)};const i=merged.findIndex(x=>x.name.trim().toLowerCase()===n.name.trim().toLowerCase());if(i>=0)merged[i]=n;else merged.push(n)});
        changes.outgoings=merged;
      }
      if(f.loan&&typeof f.loan==='object'&&Number(f.loan.amount)>0&&/^\d{4}-\d{2}$/.test(f.loan.first||'')){const was=S.cfg.loan&&S.cfg.loan.paid||{};changes.loan={amount:Number(f.loan.amount),months:Math.min(36,Math.max(1,Math.round(Number(f.loan.months)||1))),first:f.loan.first,from:isYmd(f.loan.from)?f.loan.from:f.loan.first+'-15',paid:Object.assign({},was,f.loan.paid&&typeof f.loan.paid==='object'?f.loan.paid:{})}}
      if(f.netPaid&&typeof f.netPaid==='object'){const np=Object.assign({},S.cfg.netPaid||{});Object.keys(f.netPaid).forEach(k=>{if(/^\d{4}-\d{2}$/.test(k)&&Number(f.netPaid[k])>=0)np[k]=Number(f.netPaid[k])});changes.netPaid=np}
      await S.db.doc('config/main').set(Object.assign({},S.cfg,changes));
      toast('Figures updated'+(typeof f.note==='string'&&f.note?': '+f.note.slice(0,80):''));
    }catch(e){}
  }
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')applyFigures()});

  $('out-edit').addEventListener('click',()=>{
    const o=(Array.isArray(S.cfg.outgoings)?S.cfg.outgoings:[]).map(x=>({name:x.name||'',amount:x.amount!=null?String(x.amount):''}));
    drawOuts(o.length?o:[{name:'',amount:''}]); $('dlg-out').showModal();
  });
  $('out-add').addEventListener('click',()=>{const r=readOuts();r.push({name:'',amount:''});drawOuts(r);const all=document.querySelectorAll('#outs [data-k="name"]');all[all.length-1].focus()});
  $('out-form').addEventListener('submit',async ev=>{
    ev.preventDefault(); if(!S.db)return;
    let firstBad=null; const bad=(el,m)=>{markBad(el,m);if(!firstBad)firstBad=el}; const list=[];
    document.querySelectorAll('#outs .out').forEach(r=>{
      const n=r.querySelector('[data-k="name"]'), a=r.querySelector('[data-k="amount"]'); clearBad(n);clearBad(a);
      if(!n.value.trim()&&!a.value.trim())return;
      const v=parseMoney(a.value);
      if(!n.value.trim())bad(n,'Missing information');
      if(!a.value.trim())bad(a,'Missing information'); else if(v===null||v<=0||v>100000)bad(a,'Check this');
      if(n.value.trim()&&v>0&&v<=100000)list.push({name:n.value.trim().slice(0,40),amount:v});
    });
    if(firstBad){firstBad.focus();return}
    const btn=$('out-save'); btn.disabled=true;
    try{await S.db.doc('config/main').set(Object.assign({},S.cfg,{outgoings:list}));$('dlg-out').close();toast('Outgoings saved')}catch(e){writeFailed(e)}
    btn.disabled=false;
  });

  /* ---------- other money in ---------- */
  function readIncs(){return [...document.querySelectorAll('#incs .inc')].map(r=>({name:r.querySelector('[data-k="name"]').value,amount:r.querySelector('[data-k="amount"]').value,day:r.querySelector('[data-k="day"]').value,until:r.querySelector('[data-k="until"]').value}))}
  function drawIncs(rows){
    $('incs').innerHTML=rows.map((r,i)=>'<div class="inc">'+
      '<div class="field wide"><label for="in'+i+'">Who or what</label><input id="in'+i+'" data-k="name" type="text" maxlength="40" autocomplete="off" value="'+esc(r.name)+'"><span class="err" hidden></span></div>'+
      '<div class="field"><label for="ia'+i+'">£ a month</label><input id="ia'+i+'" data-k="amount" type="text" inputmode="decimal" autocomplete="off" value="'+esc(r.amount)+'"><span class="err" hidden></span></div>'+
      '<div class="field"><label for="id'+i+'">Day (1 to 28)</label><input id="id'+i+'" data-k="day" type="text" inputmode="numeric" maxlength="2" autocomplete="off" value="'+esc(r.day)+'"><span class="err" hidden></span></div>'+
      '<div class="field"><label for="iu'+i+'">Last payment (if it ends)</label><input id="iu'+i+'" data-k="until" type="date" value="'+esc(r.until)+'"><span class="err" hidden></span></div>'+
      '<button class="icon-btn" type="button" data-remove-inc="'+i+'" aria-label="Remove '+esc(r.name||'this payment')+'">'+X2+'</button></div>').join('');
    $('inc-add').hidden=rows.length>=12;
  }
  $('inc-edit').addEventListener('click',()=>{
    const l=(Array.isArray(S.cfg.incomes)?S.cfg.incomes:[]).map(x=>({name:x.name||'',amount:x.amount!=null?String(x.amount):'',day:x.day!=null?String(x.day):'',until:isYmd(x.until)?x.until:''}));
    const c=S.cfg; $('i-mp').value=c.mpActual?numBox(c.mpActual):''; $('i-mp-day').value=String(c.mpDay==null?22:c.mpDay);
    $('i-pip').value=c.pipWeekly?numBox(c.pipWeekly):''; $('i-pip-day').value=String(c.pipDay==null?2:c.pipDay);
    ['i-mp','i-mp-day','i-pip'].forEach(id=>clearBad($(id)));
    drawIncs(l.length?l:[{name:'',amount:'',day:'',until:''}]); $('dlg-inc').showModal();
  });
  $('inc-add').addEventListener('click',()=>{const r=readIncs();r.push({name:'',amount:'',day:'',until:''});drawIncs(r);const a=document.querySelectorAll('#incs [data-k="name"]');a[a.length-1].focus()});
  $('incs').addEventListener('click',ev=>{const b=ev.target.closest('[data-remove-inc]');if(!b)return;const r=readIncs();r.splice(Number(b.dataset.removeInc),1);drawIncs(r.length?r:[{name:'',amount:'',day:'',until:''}])});
  $('inc-form').addEventListener('submit',async ev=>{
    ev.preventDefault(); if(!S.db)return;
    let firstBad=null; const bad=(el,m)=>{markBad(el,m);if(!firstBad)firstBad=el}; const list=[];
    document.querySelectorAll('#incs .inc').forEach(r=>{
      const n=r.querySelector('[data-k="name"]'), a=r.querySelector('[data-k="amount"]'), d=r.querySelector('[data-k="day"]'), u=r.querySelector('[data-k="until"]');
      [n,a,d,u].forEach(clearBad);
      if(!n.value.trim()&&!a.value.trim()&&!d.value.trim()&&!u.value)return;
      const v=parseMoney(a.value), day=Number(d.value.trim());
      if(!n.value.trim())bad(n,'Missing information');
      if(!a.value.trim())bad(a,'Missing information'); else if(v===null||v<=0||v>100000)bad(a,'Check this');
      if(!d.value.trim())bad(d,'Missing information'); else if(!/^\d{1,2}$/.test(d.value.trim())||day<1||day>28)bad(d,'Check this: a day from 1 to 28');
      if(u.value&&!isYmd(u.value))bad(u,'Check this');
      if(n.value.trim()&&v>0&&v<=100000&&day>=1&&day<=28)list.push(Object.assign({name:n.value.trim().slice(0,40),amount:v,day:day},isYmd(u.value)?{until:u.value}:{}));
    });
    const fixed={};
    const mpEl=$('i-mp'), mpv=mpEl.value.trim(); clearBad(mpEl);
    if(mpv){const v=parseMoney(mpv);if(v===null||v>100000)bad(mpEl,'Check this');else fixed.mpActual=v}else fixed.mpActual=null;
    const mdEl=$('i-mp-day'), md=Number(mdEl.value.trim()); clearBad(mdEl);
    if(!/^\d{1,2}$/.test(mdEl.value.trim())||md<1||md>28)bad(mdEl,mdEl.value.trim()?'Check this: a day from 1 to 28':'Missing information'); else fixed.mpDay=md;
    const pEl=$('i-pip'), pv=pEl.value.trim(); clearBad(pEl);
    if(pv){const v=parseMoney(pv);if(v===null||v>10000)bad(pEl,'Check this');else fixed.pipWeekly=v}else fixed.pipWeekly=0;
    fixed.pipDay=Number($('i-pip-day').value);
    if(firstBad){firstBad.focus();return}
    const btn=$('inc-save'); btn.disabled=true;
    try{await S.db.doc('config/main').set(Object.assign({},S.cfg,fixed,{incomes:list}));$('dlg-inc').close();toast('Money in saved')}catch(e){writeFailed(e)}
    btn.disabled=false;
  });
  $('inc-edit').hidden=false;

  /* ---------- borrowed money ---------- */
  const monthLabel=k=>fmtDate(k+'-01',{month:'long',year:'numeric'});
  function drawLoanPaid(){
    const keep={}; document.querySelectorAll('#l-paid input').forEach(i=>{keep[i.dataset.m]=i.value});
    const n=Math.round(Number($('l-months').value)), first=$('l-first').value;
    const merged=Object.assign({},S.loanPaid); Object.keys(keep).forEach(k=>{const v=keep[k].trim();if(!v)delete merged[k];else{const x=parseMoney(v);if(x!==null)merged[k]=x}});
    const months=n>=1&&n<=36&&/^\d{4}-\d{2}$/.test(first)?loanSchedule(first,n,merged):[];
    const LP=S.ledger&&S.cfg.loan?loanPlan(S.cfg,S.ledger,todayYmd(),S.entries):null, shares={}; if(LP)LP.rows.forEach(r=>{shares[r.month]=r.share});
    $('l-paid').innerHTML=months.length?months.map(k=>'<div class="field"><label for="lp-'+k+'">'+esc(monthLabel(k))+' (£)'+(shares[k]?', share '+esc(money(shares[k])):'')+'</label><input id="lp-'+k+'" data-m="'+k+'" type="text" inputmode="decimal" autocomplete="off" value="'+esc(keep[k]!==undefined?keep[k]:(S.loanPaid[k]!=null?String(S.loanPaid[k]):''))+'"><span class="err" hidden></span></div>').join(''):'<p class="hint">Put in the months first.</p>';
  }
  $('loan-edit').addEventListener('click',()=>{
    const ln=S.cfg.loan||{}, curStart=S.ledger?S.ledger.current.start:todayYmd(), cur=curStart.slice(0,7), opts=[];
    S.loanPaid=Object.assign({},ln.paid||{});
    let k=loanMonths(cur,1)[0]; const y=Number(k.slice(0,4)), m=Number(k.slice(5,7)), back=m>6?(y)+'-'+String(m-6).padStart(2,'0'):(y-1)+'-'+String(m+6).padStart(2,'0');
    loanMonths(back,19).forEach(x=>opts.push(x));
    const first=/^\d{4}-\d{2}$/.test(ln.first||'')?ln.first:cur; if(opts.indexOf(first)<0)opts.unshift(first);
    $('l-first').innerHTML=opts.map(x=>'<option value="'+x+'"'+(x===first?' selected':'')+'>'+esc(monthLabel(x))+'</option>').join('');
    $('l-amount').value=ln.amount>0?String(ln.amount):''; $('l-months').value=ln.months>=1?String(ln.months):'3';
    ['l-amount','l-months'].forEach(id=>clearBad($(id)));
    document.querySelectorAll('#l-paid input').forEach(i=>i.remove());
    $('l-paid').innerHTML=''; drawLoanPaid();
    const rm=$('loan-remove'); rm.hidden=!S.cfg.loan; rm.textContent='Remove borrowed money'; rm.dataset.armed='';
    $('dlg-loan').showModal();
  });
  $('l-months').addEventListener('input',drawLoanPaid); $('l-paid').addEventListener('change',ev=>{if(ev.target.matches('input')){const id=ev.target.id;drawLoanPaid();const f=$(id);if(f)f.focus()}}); $('l-first').addEventListener('change',drawLoanPaid);
  $('loan-form').addEventListener('submit',async ev=>{
    ev.preventDefault(); if(!S.db)return;
    let firstBad=null; const bad=(el,m)=>{markBad(el,m);if(!firstBad)firstBad=el};
    const a=$('l-amount'), mo=$('l-months'), amt=parseMoney(a.value), n=Number(mo.value);
    clearBad(a);clearBad(mo);
    if(!a.value.trim())bad(a,'Missing information'); else if(amt===null||amt<=0||amt>1000000)bad(a,'Check this');
    if(!mo.value.trim())bad(mo,'Missing information'); else if(!/^\d{1,2}$/.test(mo.value.trim())||n<1||n>36)bad(mo,'Check this: 1 to 36 months');
    const paid={};
    document.querySelectorAll('#l-paid input').forEach(i=>{clearBad(i);const t=i.value.trim();if(!t)return;const v=parseMoney(t);if(v===null||v>1000000)bad(i,'Check this');else if(v>=0)paid[i.dataset.m]=v});
    if(firstBad){firstBad.focus();return}
    const btn=$('loan-save'); btn.disabled=true;
    try{await S.db.doc('config/main').set(Object.assign({},S.cfg,{loan:{amount:amt,months:n,first:$('l-first').value,from:isYmd((S.cfg.loan||{}).from)?S.cfg.loan.from:$('l-first').value+'-15',paid:paid}}));$('dlg-loan').close();toast('Borrowed money saved')}catch(e){writeFailed(e)}
    btn.disabled=false;
  });
  $('loan-remove').addEventListener('click',async()=>{
    const rm=$('loan-remove'); if(!S.db)return;
    if(!rm.dataset.armed){rm.dataset.armed='1';rm.textContent='Tap again to remove';return}
    rm.disabled=true;
    try{const c=Object.assign({},S.cfg);c.loan=null;await S.db.doc('config/main').set(c);$('dlg-loan').close();toast('Borrowed money removed')}catch(e){writeFailed(e)}
    rm.disabled=false;
  });

  /* ---------- settings ---------- */
  const numBox=v=>v===null||v===undefined?'':String(v);
  function showRate(){
    const s=parseMoney($('s-salary').value), h=parseMoney($('s-contract').value);
    $('s-rate').textContent=s>0&&h>0?money(s/52/h)+' an hour':'not set';
    $('s-hol-rate').textContent=s>0?'Holiday pay: '+money(Math.round(s/260*100)/100)+' a day (salary divided by 260 working days).':'';
  }
  function showSspEnd(){const used=S.ledger?S.ledger.sspSet.size:0;$('s-ssp-end').textContent=isYmd($('s-ssp-from').value)?'Sick pay days counted so far: '+used+' of '+(SSP_WEEKS*5)+' (28 weeks).':''}
  $('s-ssp-from').addEventListener('input',showSspEnd);$('s-ssp-from').addEventListener('change',showSspEnd);
  $('s-salary').addEventListener('input',showRate); $('s-contract').addEventListener('input',showRate);
  function openSettings(){
    const c=S.cfg;
    $('s-salary').value=c.salary?numBox(c.salary):'';
    $('s-contract').value=numBox(c.contractHours);
    $('s-target').value=numBox(c.target);
    $('s-code').value=c.maTaxCode||'';
    $('s-pens').value=numBox(c.pensionPct||0);
    $('s-ytd-date').value=isYmd(c.ytdDate)?c.ytdDate:'';
    $('s-ytd-pay').value=c.ytdTaxable==null?'':numBox(c.ytdTaxable);
    $('s-ytd-tax').value=c.ytdTax==null?'':numBox(c.ytdTax);
    $('s-mp-gross').value=c.mpGross?numBox(c.mpGross):'';
    $('s-mp-code').value=c.mpCode||'';
    $('s-ssp-day').value=c.sspDaily?numBox(c.sspDaily):'';
    $('s-ssp-from').value=isYmd(c.sspFrom)?c.sspFrom:'';
    showSspEnd();
    $('s-hol-left').value=c.holidayLeft==null?'':numBox(c.holidayLeft);
    $('s-mp-taxytd').value=c.mpTaxYtd==null?'':numBox(c.mpTaxYtd);
    $('set-form').querySelectorAll('.field input').forEach(clearBad);
    $('s-save').hidden=!S.canWrite;
    $('s-version').textContent='Version '+APP_VERSION+', '+APP_DATE+'.';
    $('s-user').textContent=S.user&&S.user.email?'Signed in as '+S.user.email:'';
    showRate();
    $('dlg-settings').showModal();
  }
  $('btn-settings').addEventListener('click',openSettings);
  $('set-form').addEventListener('submit',async ev=>{
    ev.preventDefault(); if(!S.db)return;
    let firstBad=null;
    const bad=(el,msg)=>{markBad(el,msg);if(!firstBad)firstBad=el};
    const need=(id,max)=>{const el=$(id),v=parseMoney(el.value);if(v===null||v>max){bad(el,el.value.trim()?'Check this':'Missing information');return null}return v};
    const opt=(id)=>{const el=$(id);if(!el.value.trim())return null;const v=parseMoney(el.value);if(v===null){bad(el,'Check this');return undefined}return v};
    const codeOf=id=>{const el=$(id),v=el.value.trim().toUpperCase();if(!v){bad(el,'Missing information');return null}if(!parseCode(v)){bad(el,'Check this: copy the code as it is on the payslip');return null}return v};
    const next=Object.assign({},S.cfg);
    next.salary=need('s-salary',10000000); next.contractHours=need('s-contract',168);
    if(next.contractHours===0)bad($('s-contract'),'Check this');
    next.target=need('s-target',168); next.maTaxCode=codeOf('s-code'); next.pensionPct=need('s-pens',100);
    const yd=$('s-ytd-date').value, yp=opt('s-ytd-pay'), yt=opt('s-ytd-tax');
    const some=!!yd||yp!==null||yt!==null;
    if(some){
      if(!isYmd(yd))bad($('s-ytd-date'),'Missing information');
      if(yp===null)bad($('s-ytd-pay'),'Missing information');
      if(yt===null)bad($('s-ytd-tax'),'Missing information');
    }
    next.ytdDate=some?yd:''; next.ytdTaxable=some?yp:null; next.ytdTax=some?yt:null;
    next.mpGross=need('s-mp-gross',10000000); next.mpCode=codeOf('s-mp-code');
    const sdEl=$('s-ssp-day'), sd=opt('s-ssp-day'), sfEl=$('s-ssp-from');
    if(sd!==undefined){next.sspDaily=sd||0;
      if(next.sspDaily>0&&!isYmd(sfEl.value))bad(sfEl,'Missing information'); else next.sspFrom=next.sspDaily>0?sfEl.value:'';
      if(next.sspDaily>200)bad(sdEl,'Check this: the amount for one day');}
    const hlv=opt('s-hol-left'); if(hlv!==undefined){if(hlv!==S.cfg.holidayLeft)next.holidayAsOf=todayYmd();next.holidayLeft=hlv}
    const mty=opt('s-mp-taxytd'); if(mty!==undefined)next.mpTaxYtd=mty;
    if(firstBad){firstBad.focus();return}
    if(next.salary!==S.cfg.salary||next.contractHours!==S.cfg.contractHours||some)next.salaryEstimated=false;
    const btn=$('s-save'); btn.disabled=true;
    try{await S.db.doc('config/main').set(next);$('dlg-settings').close();toast('Settings saved')}catch(e){writeFailed(e)}
    btn.disabled=false;
  });

  /* ---------- data ---------- */
  function cleanEntry(id,d){
    if(!d||!isYmd(d.date))return null;
    const hol=d.holiday===true, mins=hol?0:Math.round(Number(d.mins));
    if(!hol&&(!(mins>0)||mins>1440))return null;
    const shifts=Array.isArray(d.shifts)?d.shifts.filter(s=>s&&timeMins(s.start)!==null&&timeMins(s.end)!==null&&timeMins(s.end)>timeMins(s.start)).slice(0,10).map(s=>({start:s.start,end:s.end})):[];
    return {id:id,date:d.date,mins:mins,holiday:hol,planned:!hol&&d.planned===true,shifts:hol?[]:shifts,note:typeof d.note==='string'?d.note.slice(0,140):'',at:Number(d.at)||0};
  }
  /* ---------- sign-in and live data ---------- */
  let auth=null, store=null, unsubs=[], slow=null;
  function show(view){['view-wait','view-signin','view-app'].forEach(v=>{$(v).hidden=v!==view})}
  function stopData(){
    unsubs.forEach(u=>{try{u()}catch(e){}}); unsubs=[]; clearTimeout(slow);
    S.entries=[];S.plans=[];S.cfg=Object.assign({},DEFAULTS);S.hasCfg=false;S.got={hours:false,cfg:false};S.view=null;S.db=null;S.canWrite=true;S.setupShown=false;
  }
  function startData(){
    const db=S.db=makeDb(store);
    if(S.watchLayout){const u=S.watchLayout(db);if(u)unsubs.push(u)}
    S.status='loading';
    slow=setTimeout(()=>{if(S.status==='loading'){S.status='slow';render()}},10000);
    const settle=()=>{if(S.got.hours&&S.got.cfg){clearTimeout(slow);S.status='ready'}render()};
    const fail=e=>{clearTimeout(slow);if(e&&e.code==='permission-denied'){S.canWrite=false;S.status='ready'}else S.status='error';render()};
    unsubs.push(db.doc('config/main').onSnapshot(snap=>{
      if(snap.exists){S.cfg=Object.assign({},DEFAULTS,snap.data());S.hasCfg=true}
      if(!snap.metadata.fromCache||snap.exists)S.got.cfg=true;
      if(snap.exists)setTimeout(()=>{applyOutLink();applyUpdateLink();applyFigures()},0);
      if(!snap.exists&&!snap.metadata.fromCache&&!S.setupShown){S.setupShown=true;const d=$('dlg-setup');if(!d.open)d.showModal()}
      settle();
    },fail));
    unsubs.push(db.collection('hours').orderBy('date','desc').limit(1000).onSnapshot(snap=>{
      const all=snap.docs.map(d=>cleanEntry(d.id,d.data())).filter(Boolean)
        .sort((a,b)=>a.date<b.date?1:a.date>b.date?-1:b.at-a.at);
      /* Planned hours are kept apart: nothing that counts pay, sick pay or the loan sees them. */
      S.entries=all.filter(e=>!e.planned); S.plans=all.filter(e=>e.planned);
      if(!snap.metadata.fromCache||snap.docs.length)S.got.hours=true;
      settle();
    },fail));
  }

  $('signin-form').addEventListener('submit',async ev=>{
    ev.preventDefault(); if(!auth)return;
    const em=$('si-email'),pw=$('si-pass'); let bad=null;
    if(!em.value.trim()){markBad(em,'Missing information');bad=em}
    if(!pw.value){markBad(pw,'Missing information');bad=bad||pw}
    if(bad){bad.focus();return}
    const btn=$('si-go'); btn.disabled=true;
    try{await signInWithEmailAndPassword(auth,em.value.trim(),pw.value);pw.value=''}
    catch(e){
      const c=e&&e.code||'';
      if(c==='auth/too-many-requests')toast('Too many tries. Wait a few minutes, then try again.');
      else if(c==='auth/network-request-failed')toast('No connection. Try again.');
      else{markBad(pw,'Check this: the email or password is not right');pw.focus()}
    }
    btn.disabled=false;
  });
  $('si-reset').addEventListener('click',async()=>{
    if(!auth)return;
    const em=$('si-email');
    if(!em.value.trim()){markBad(em,'Missing information: type your email first');em.focus();return}
    try{await sendPasswordResetEmail(auth,em.value.trim())}catch(e){}
    toast('If that email has a sign-in here, a reset link is on its way.');
  });
  $('btn-signout').addEventListener('click',async()=>{$('dlg-settings').close();try{await signOut(auth)}catch(e){toast('Could not sign out. Try again.')}});

  /* first run: load the pay details from a set-up code */
  $('su-manual').addEventListener('click',()=>{$('dlg-setup').close();openSettings()});
  $('setup-form').addEventListener('submit',async ev=>{
    ev.preventDefault(); if(!S.db)return;
    const box=$('su-code'); let pack=null;
    if(!box.value.trim()){markBad(box,'Missing information');box.focus();return}
    try{
      const bytes=Uint8Array.from(atob(box.value.replace(/\s+/g,'')),ch=>ch.charCodeAt(0));
      pack=JSON.parse(new TextDecoder().decode(bytes));
    }catch(e){}
    if(!pack||typeof pack.config!=='object'||!pack.config){markBad(box,'Check this: paste the whole code, with nothing added');box.focus();return}
    const btn=$('su-go'); btn.disabled=true;
    try{
      const cfg=Object.assign({},DEFAULTS);
      Object.keys(DEFAULTS).forEach(k=>{if(pack.config[k]!==undefined)cfg[k]=pack.config[k]});
      await S.db.doc('config/main').set(cfg);
      const rows=Array.isArray(pack.hours)?pack.hours.map((h,i)=>cleanEntry('x'+i,h)).filter(Boolean).slice(0,200):[];
      for(const r of rows)await S.db.collection('hours').add({date:r.date,mins:r.mins,shifts:r.shifts,note:r.note,at:r.at||Date.now()});
      box.value=''; $('dlg-setup').close(); toast('Your details are loaded');
    }catch(e){writeFailed(e)}
    btn.disabled=false;
  });

  /* ---------- version: show it, and offer the newer one once it is live ---------- */
  let liveVersion=0;
  async function checkVersion(){
    try{
      const r=await fetch('version.json?t='+Date.now(),{cache:'no-store'}); if(!r.ok)return;
      const j=await r.json(), v=Number(j.version)||0;
      if(v>APP_VERSION){liveVersion=v;$('update-text').textContent='Version '+v+' is live. You are on version '+APP_VERSION+'.';$('update').hidden=false}
    }catch(e){}
  }
  $('update-go').addEventListener('click',()=>{location.replace(location.pathname+'?v='+(liveVersion||Date.now()))});
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')checkVersion()});
  setInterval(checkVersion,10*60*1000);

  function start(){
    readOutLink();
    readUpdateLink();
    $('app-version').textContent='Version '+APP_VERSION+'.';
    checkVersion();
    render();
    const conf=window.FIREBASE_CONFIG;
    if(!conf||!conf.apiKey){
      S.status='nodb'; $('gate-note').textContent='This app is not connected to its database yet.'; $('gate-note').hidden=false;
      $('signin-form').hidden=true; show('view-signin'); return;
    }
    const app=initializeApp(conf); auth=getAuth(app); store=getFirestore(app);
    onAuthStateChanged(auth,user=>{
      stopData(); S.user=user||null;
      if(user){show('view-app');startData();render()}
      else{document.querySelectorAll('dialog[open]').forEach(d=>d.close());show('view-signin')}
    });
  }
  start();
})();
