/* ---- dates: plain YYYY-MM-DD strings, arithmetic in UTC so clocks changing never moves a day ---- */
function pad(n){return String(n).padStart(2,'0')}
function ymd(y,m,d){const t=new Date(Date.UTC(y,m,d));return t.getUTCFullYear()+'-'+pad(t.getUTCMonth()+1)+'-'+pad(t.getUTCDate())}
function parts(s){const a=s.split('-').map(Number);return {y:a[0],m:a[1]-1,d:a[2]}}
function toDate(s){const p=parts(s);return new Date(Date.UTC(p.y,p.m,p.d))}
function addDays(s,n){const p=parts(s);return ymd(p.y,p.m,p.d+n)}
function daysBetween(a,b){return Math.round((toDate(b)-toDate(a))/864e5)}
function weekday(s){return toDate(s).getUTCDay()}
function mondayOf(s){return addDays(s,-((weekday(s)+6)%7))}
function isYmd(s){return typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&!isNaN(toDate(s))}

/* Pay cycle: the 14th to the 13th, paid around the 25th of the month it ends in. */
/* Hours from the 15th to the 14th are paid on the 25th of the month the cycle ends in (MA Group payroll, October 2026). */
var CYCLE_START=15, PAY_DAY=25;
function cycleOf(s){
  const p=parts(s), sm=p.d>=CYCLE_START?p.m:p.m-1;
  const start=ymd(p.y,sm,CYCLE_START), sp=parts(start);
  const end=ymd(sp.y,sp.m+1,CYCLE_START-1), ep=parts(end);
  return {start:start,end:end,pay:ymd(ep.y,ep.m,PAY_DAY)};
}
function taxYearOf(s){const p=parts(s);return (p.m>3||(p.m===3&&p.d>=6))?p.y:p.y-1}
function taxMonthOf(s){const p=parts(s);let m=((p.m-3+12)%12)+1;if(p.d<6)m=m===1?12:m-1;return m}

/* ---- 2026 to 2027 rates, England, Wales and Northern Ireland ---- */
var TAX={basicBand:37700,higherLimit:125140,niLower:1048,niUpper:4189};
function floor2(n){return Math.floor(n*100+1e-6)/100}
function round2(n){return Math.round(n*100)/100}

function parseCode(raw){
  let c=String(raw==null?'':raw).toUpperCase().replace(/\s+/g,''), cumulative=true;
  const nc=c.match(/(WEEK1\/MONTH1|W1\/M1|W1M1|W1|M1|X)$/);
  if(nc){cumulative=false;c=c.slice(0,-nc[0].length)}
  c=c.replace(/^[SC](?=[0-9KBD])/,'');
  if(c==='BR')return {kind:'flat',rate:.2};
  if(c==='D0')return {kind:'flat',rate:.4};
  if(c==='D1')return {kind:'flat',rate:.45};
  if(c==='NT')return {kind:'flat',rate:0};
  if(c==='0T')return {kind:'allow',allowance:0,cumulative:cumulative};
  let m=c.match(/^K(\d{1,5})$/);
  if(m)return {kind:'allow',allowance:-(Number(m[1])*10),cumulative:cumulative};
  m=c.match(/^(\d{1,5})[LMNT]$/);
  if(m)return {kind:'allow',allowance:Number(m[1])*10+9,cumulative:cumulative};
  return null;
}
/* Tax due on pay over `months` tax months (1 = one month on its own). */
function taxDue(pay,months,code){
  if(!code)code={kind:'allow',allowance:12579};
  if(code.kind==='flat')return floor2(Math.max(0,pay)*code.rate);
  const f=months/12, t=Math.max(0,Math.floor(pay-code.allowance*f+1e-6));
  const b1=TAX.basicBand*f, b2=TAX.higherLimit*f;
  return floor2(.2*Math.min(t,b1)+.4*Math.max(0,Math.min(t,b2)-b1)+.45*Math.max(0,t-b2));
}
function niDue(gross){
  return round2(.08*Math.max(0,Math.min(gross,TAX.niUpper)-TAX.niLower)+.02*Math.max(0,gross-TAX.niUpper));
}
/* Payroll rounds the hourly rate to the penny. */
function hourlyRate(cfg){return cfg.salary>0&&cfg.contractHours>0?round2(cfg.salary/52/cfg.contractHours):0}

/* One cycle's pay. `base` is the year so far before this pay day, when it is known. */
/* Statutory Sick Pay: since 6 April 2026 it is paid from the first day of sickness (no waiting days and no
   four-day rule; Employment Rights Act 2025). Paid for each weekday with no hours at all, from the start date,
   for at most 28 weeks of 5 days. A day with any hours is not a sick day; a holiday day or a bank holiday is not either.
   Only days already passed are counted (not today, which may still be worked). MA Group's November 2026 payroll paid SSP for single days off. */
var SSP_WEEKS=28;
/* Holiday pay: a full day at the contracted rate (salary / 52 weeks / 5 days), as MA Group's payroll uses. */
function dayRate(cfg){return cfg.salary>0?round2(cfg.salary/260):0}
function sspDaySet(cfg,today,worked,hol){
  const set=new Set();
  if(!(cfg.sspDaily>0)||!isYmd(cfg.sspFrom))return set;
  const cap=SSP_WEEKS*5;
  for(let d=cfg.sspFrom;d<today&&set.size<cap;d=addDays(d,1)){const wd=weekday(d);if(wd>=1&&wd<=5&&!worked.has(d)&&!(hol&&hol.has(d))&&BANK_HOLIDAYS.indexOf(d)<0)set.add(d)}
  return set;
}
/* The workplace pension is taken after tax (relief at source), so it does not lower taxable pay. */
function payFor(mins,rate,cfg,code,base,month,ssp,hol){
  ssp=ssp||0; hol=hol||0;
  const hoursPay=round2(mins/60*rate), gross=round2(hoursPay+ssp+hol), pens=round2(gross*(cfg.pensionPct||0)/100), taxable=gross;
  let tax,basis,cumAfter=0,paidAfter=0;
  if(base){cumAfter=base.cum+taxable;paidAfter=taxDue(cumAfter,month,code);tax=round2(paidAfter-base.paid);basis='year'}
  else{tax=taxDue(taxable,1,code);basis=code&&code.kind==='flat'?'flat':'month'}
  const ni=niDue(gross);
  return {mins:mins,hoursPay:hoursPay,ssp:ssp,holPay:hol,gross:gross,pens:pens,tax:tax,ni:ni,net:round2(gross-pens-tax-ni),basis:basis,cumAfter:cumAfter,paidAfter:paidAfter};
}
function pensionNet(cfg){
  if(cfg.mpActual>0)return {net:round2(cfg.mpActual),actual:true};
  const g=(cfg.mpGross||0)/12;
  return {net:round2(g-taxDue(g,1,parseCode(cfg.mpCode))),actual:false};
}
function countWeekday(start,end,wd){let n=0;for(let d=start;d<=end;d=addDays(d,1))if(weekday(d)===wd)n++;return n}

/* Salary for a month's paid days off, as MA Group's payroll works it (checked against the November and
   December 2026 payslips; Mark, 24 December 2026): the month's salary (a year / 12) is paid on that month's 25th,
   less a day's rate for every weekday that is neither holiday nor a bank holiday ("unpaid sickness"); hours and
   sick pay are paid on top. So holiday and bank holiday pay arrive with the pay day of the month the days fall in,
   in full, even for days later in that month. Never below 0. */
function monthPaidOff(cfg,ym,holDates){
  const y=Number(ym.slice(0,4)), m=Number(ym.slice(5,7))-1; let W=0, bh=0, h=0;
  for(let d=ymd(y,m,1);d.slice(0,7)===ym;d=addDays(d,1)){const wd=weekday(d);if(wd<1||wd>5)continue;W++;if(BANK_HOLIDAYS.indexOf(d)>=0)bh++;else if(holDates&&holDates.has(d))h++}
  const amount=cfg.salary>0?Math.max(0,round2(cfg.salary/12-(W-bh-h)*dayRate(cfg))):0;
  return {ym:ym,days:bh+h,bh:bh,hol:h,amount:amount};
}
/* Days the weekly aim is worked on: Monday to Friday (Mark never works weekends), not holiday or bank holiday
   (both in holSet) and not a day with planned hours. The aim is spread evenly over them: aim / 5 a day. */
function aimDays(from,to,holSet,plans){
  const planned=new Set((plans||[]).map(p=>p.date)); let n=0;
  for(let d=from;d<=to;d=addDays(d,1)){const wd=weekday(d);if(wd>=1&&wd<=5&&!holSet.has(d)&&!planned.has(d))n++}
  return n;
}
/* `ahead`: how many cycles after the current one to include, for planning (rows marked future, with an estimate). */
function buildLedger(entries,cfg,today,plans,ahead){
  const rate=hourlyRate(cfg), code=parseCode(cfg.maTaxCode), cur=cycleOf(today);
  const byCycle=new Map(), worked=new Set(), holSet=new Set(), holDates=new Set(); let first=cur.start,last=cur.start;
  if(cfg.sspDaily>0&&isYmd(cfg.sspFrom)&&cfg.sspFrom<=today){const k=cycleOf(cfg.sspFrom).start;if(k<first)first=k}
  for(const e of entries){
    if(e.mins>0)worked.add(e.date);
    if(e.holiday){holSet.add(e.date);holDates.add(e.date)}
    const k=cycleOf(e.date).start;
    byCycle.set(k,(byCycle.get(k)||0)+e.mins);
    if(k<first)first=k; if(k>last)last=k;
  }
  /* Bank holidays are paid days off on Mark's full-time contract (Mark, 1 December 2026): a weekday bank holiday
     with no hours worked pays a full day, like a holiday. It does not come off the holiday balance. */
  for(const d of BANK_HOLIDAYS){const wd=weekday(d);if(wd>=1&&wd<=5&&!worked.has(d))holSet.add(d)}
  if(ahead>0){let c=cycleOf(cur.start);for(let i=0;i<ahead;i++)c=cycleOf(addDays(c.end,1));if(c.start>last)last=c.start}
  let anchor=null;
  if(isYmd(cfg.ytdDate)&&cfg.ytdTaxable>=0&&cfg.ytdTax>=0&&cfg.ytdTaxable!==null&&cfg.ytdTax!==null)
    anchor={payDate:cfg.ytdDate,cum:cfg.ytdTaxable,paid:cfg.ytdTax,ty:taxYearOf(cfg.ytdDate),m:taxMonthOf(cfg.ytdDate)};
  const pn=pensionNet(cfg), target=cfg.target||0, sspSet=sspDaySet(cfg,today,worked,holSet), dr=dayRate(cfg);
  const cycles=[]; let chain=null, stale=false;
  for(let c=cycleOf(first);c.start<=last;c=cycleOf(addDays(c.end,1))){
    const mins=byCycle.get(c.start)||0, ty=taxYearOf(c.pay), m=taxMonthOf(c.pay);
    let base=null;
    if(code&&code.kind==='allow'&&code.cumulative){
      if(anchor&&anchor.ty===ty&&c.pay>anchor.payDate&&!(chain&&chain.ty===ty&&chain.fromAnchor)){
        if(m===anchor.m+1)chain={ty:ty,cum:anchor.cum,paid:anchor.paid,fromAnchor:true};
        else{chain={ty:ty,broken:true,fromAnchor:true};stale=true}
      }else if(!chain||chain.ty!==ty){
        chain=m===1?{ty:ty,cum:0,paid:0}:{ty:ty,broken:true};
      }
      if(!chain.broken)base={cum:chain.cum,paid:chain.paid};
    }
    let sspDays=0;
    for(let d=c.start;d<=c.end;d=addDays(d,1))if(sspSet.has(d))sspDays++;
    const ssp=round2(sspDays*(cfg.sspDaily||0));
    /* Holiday and bank holiday pay: the pay month's paid days off (monthPaidOff), not this cycle's dates. */
    const off=monthPaidOff(cfg,c.pay.slice(0,7),holDates);
    const pay=payFor(mins,rate,cfg,code,base,m,ssp,off.amount);
    const row=Object.assign({start:c.start,end:c.end,pay:c.pay,ty:ty,sspDays:sspDays,holDays:off.days,holBooked:off.days,paidOff:off},pay);
    if(c.start===cur.start&&target>0){
      const left=Math.max(0,daysBetween(today,c.end));
      row.daysLeft=left;
      /* Planned hours stand in for the weekly aim on the days they are planned for (after today). */
      let planMins=0, planDays=0;
      for(const p of plans||[])if(p.date>today&&p.date<=c.end&&!holSet.has(p.date)){planMins+=p.mins;planDays++}
      row.planAhead=planMins;
      row.projected=payFor(Math.round(mins+planMins+target*60/5*aimDays(addDays(today,1),c.end,holSet,plans)),rate,cfg,code,base,m,ssp,off.amount);
    }
    if(c.start>cur.start){
      /* A cycle still to come: planned hours where planned, holiday where booked, the weekly aim on other days. */
      const days=daysBetween(c.start,c.end)+1; let planMins=0, planDays=0;
      for(const p of plans||[])if(p.date>=c.start&&p.date<=c.end&&!holSet.has(p.date)){planMins+=p.mins;planDays++}
      row.future=true; row.planAhead=planMins; row.daysLeft=days;
      row.projected=payFor(Math.round(mins+planMins+target*60/5*aimDays(c.start,c.end,holSet,plans)),rate,cfg,code,base,m,0,off.amount);
    }
    if(base){chain.cum=pay.cumAfter;chain.paid=pay.paidAfter}
    row.pension=pn.net; row.pensionActual=pn.actual;
    row.pipCount=countWeekday(c.start,c.end,cfg.pipDay==null?2:cfg.pipDay);
    row.pip=round2(row.pipCount*(cfg.pipWeekly||0));
    row.others=otherIncomeIn(cfg,c.start,c.end); row.other=round2(row.others.reduce((t,o)=>t+o.amount,0));
    row.total=round2(row.net+row.pension+row.pip+row.other);
    cycles.push(row);
  }
  return {cycles:cycles,current:cur,rate:rate,codeOk:!!code,stale:stale,worked:worked,sspSet:sspSet,holSet:holSet,holDates:holDates,dayRate:dr};
}
/* Borrowed money (config/main.loan: amount, months, first 'YYYY-MM', paid {'YYYY-MM': amount}).
   What is left is shared equally over the months not yet paid. Each month's repayment comes out of the
   MA Group pay landing that month, so its extra hours are worked in the cycle ending on the 14th of it,
   on top of the weekly aim. */
function loanMonths(first,n){const out=[];let y=Number(first.slice(0,4)),m=Number(first.slice(5,7));for(let i=0;i<n;i++){out.push(y+'-'+(m<10?'0':'')+m);m++;if(m>12){m=1;y++}}return out}
function extraMinsFor(due,B,rate,cfg,code,hol){
  if(!(due>0)||!(rate>0))return null;
  const base=payFor(B,rate,cfg,code,null,1,0,hol).net;
  for(let x=15;x<=300*60;x+=15)if(payFor(B+x,rate,cfg,code,null,1,0,hol).net-base>=due-0.005)return x;
  return null;
}
/* Borrowed money is earned back by hours worked above the weekly aim, from `from` (Mark, 21 November 2026).
   The aim is never lowered for holiday and holiday pay never counts: only hours worked pay the loan.
   Each cycle: extra = hours logged from `from` to today (or the cycle's end) less the aim for those days;
   its value is the take-home it adds on top of the aim's pay. Repayments (rows) are the money leaving with
   the MA Group pay on the 25th: what is not yet paid is shared over the months left. */
/* Repayment months: the planned number, plus one more at the end for every month marked 0 (skipped; Mark,
   27 November 2026). An added month marked 0 adds another. */
function loanSchedule(first,n,paid){
  let months=loanMonths(first,n);
  for(let i=0;i<36;i++){const z=months.filter(k=>paid&&paid[k]!==null&&paid[k]!==undefined&&paid[k]!==''&&Number(paid[k])===0).length;if(months.length>=n+z||months.length>=72)break;months=loanMonths(first,n+z)}
  return months;
}
function loanPlan(cfg,L,today,entries){
  const ln=cfg.loan;
  if(!ln||!(Number(ln.amount)>0)||!(ln.months>=1)||!/^\d{4}-\d{2}$/.test(ln.first||''))return null;
  const amount=round2(Number(ln.amount)), paid=ln.paid&&typeof ln.paid==='object'?ln.paid:{}, months=loanSchedule(ln.first,Math.min(36,Math.round(ln.months)),paid);
  const pd=k=>paid[k]!==null&&paid[k]!==undefined&&paid[k]!==''&&Number(paid[k])>=0?Number(paid[k]):null;
  const paidTotal=round2(months.reduce((t,k)=>t+(pd(k)||0),0)), owed=round2(Math.max(0,amount-paidTotal));
  const unpaid=months.filter(k=>pd(k)===null), share=unpaid.length?Math.floor(owed/unpaid.length*100)/100:0;
  const evenShare=round2(amount/Math.max(1,months.filter(k=>pd(k)!==0).length));
  const rows=months.map(k=>{const p=pd(k), due=p!==null||!owed?0:(k===unpaid[unpaid.length-1]?round2(owed-share*(unpaid.length-1)):share);return {month:k,paid:p,skipped:p===0,due:due,share:p!==null?evenShare:due,payDate:workingDayOnOrBefore(k+'-25')}});
  const paidSoFar=round2(rows.reduce((t,r)=>t+(r.paid!==null&&r.payDate<=today?r.paid:0),0));
  const from=isYmd(ln.from)?ln.from:ln.first+'-15', code=parseCode(cfg.maTaxCode), target=cfg.target||0, rate=L.rate;
  let extraMins=0, earned=0;
  for(const c of L.cycles){
    if(c.end<from||c.start>today)continue;
    const s=c.start>from?c.start:from, e=c.end<today?c.end:today;
    let logged=0; for(const x of entries||[])if(x.date>=s&&x.date<=e&&x.mins>0)logged+=x.mins;
    const aim=Math.round(target*60/7*(daysBetween(s,e)+1)), ex=Math.max(0,logged-aim);
    if(ex>0&&rate>0){extraMins+=ex;earned+=payFor(aim+ex,rate,cfg,code,null,1,c.ssp,c.holPay).net-payFor(aim,rate,cfg,code,null,1,c.ssp,c.holPay).net}
  }
  earned=round2(Math.min(amount,earned));
  const left=round2(Math.max(0,amount-earned));
  const by=cycleOf(months[months.length-1]+'-14').end, deadline=by>today?by:L.current.end;
  const needMins=left>0?extraMinsFor(left,Math.round(target*60/7*30),rate,cfg,code,0):0;
  const daysLeft=Math.max(1,daysBetween(today,deadline));
  return {amount:amount,from:from,extraMins:extraMins,earned:earned,left:left,needMins:needMins,weekly:needMins?needMins/(daysLeft/7):0,deadline:deadline,paidTotal:paidTotal,paidSoFar:paidSoFar,owed:owed,rows:rows,planned:Math.round(ln.months),skipped:rows.filter(r=>r.skipped).length};
}
/* The repayment that leaves with the MA Group pay landing in a cycle (the 25th of the month the cycle starts in). */
function loanOutIn(plan,cyc){
  if(!plan)return null;
  const k=cyc.start.slice(0,7), r=plan.rows.find(x=>x.month===k);
  if(!r)return null;
  const amount=r.paid!==null?r.paid:r.due;
  return amount>0?{month:k,amount:amount,paid:r.paid!==null}:null;
}
function parseHours(str){
  const s=String(str||'').trim().toLowerCase().replace(',','.');
  if(!s)return null;
  let m=s.match(/^(\d{1,2}):([0-5]\d)$/), h=null;
  if(m)h=Number(m[1])+Number(m[2])/60;
  else if(/^\d{1,2}(\.\d{1,2})?$/.test(s))h=Number(s);
  else{
    m=s.match(/^(?:(\d{1,2}(?:\.\d{1,2})?)\s*h(?:ours?|rs?)?)?\s*(?:(\d{1,3})\s*m(?:ins?|inutes?)?)?$/);
    if(m&&(m[1]||m[2]))h=Number(m[1]||0)+Number(m[2]||0)/60;
  }
  if(h===null||!(h>0)||h>24)return null;
  return Math.round(h*60);
}
function parseMoney(str){
  const s=String(str==null?'':str).replace(/[£,\s]/g,'');
  if(!/^\d+(\.\d{1,2})?$/.test(s))return null;
  return Number(s);
}

/* Shifts: "HH:MM" start and finish on the same day. */
function timeMins(t){const m=/^([01]\d|2[0-3]):([0-5]\d)$/.exec(t||'');return m?Number(m[1])*60+Number(m[2]):null}
/* A typed time: 0630, 630, 6, 17, 6:30, 6.30 or 6 30 become 06:30 style; anything else is returned as typed. */
function normTime(t){const v=String(t||'').trim();let m=/^(\d{1,2})[:.\s]?(\d{2})$/.exec(v)||/^(\d{1,2})$/.exec(v);if(!m)return v;const h=Number(m[1]),mi=m[2]===undefined?0:Number(m[2]);if(h>23||mi>59)return v;return (h<10?'0':'')+h+':'+(mi<10?'0':'')+mi}
function shiftMins(shifts){return (shifts||[]).reduce((a,s)=>{const x=timeMins(s.start),y=timeMins(s.end);return a+(x!==null&&y!==null&&y>x?y-x:0)},0)}

/* A pay date that lands on a weekend or an England bank holiday is paid on the working day before. */
var BANK_HOLIDAYS=['2026-12-25','2026-12-28','2027-01-01','2027-03-26','2027-03-29','2027-05-03','2027-05-31','2027-08-30','2027-12-27','2027-12-28',
  '2028-01-03','2028-04-14','2028-04-17','2028-05-01','2028-05-29','2028-08-28','2028-12-25','2028-12-26',
  '2029-01-01','2029-03-30','2029-04-02','2029-05-07','2029-05-28','2029-08-27','2029-12-25','2029-12-26'];
function workingDayOnOrBefore(s){let d=s;while(weekday(d)===0||weekday(d)===6||BANK_HOLIDAYS.indexOf(d)>=0)d=addDays(d,-1);return d}

/* ---- The tax year as a whole: forecast income against the bands, tax due against tax being taken ---- */
var BANDS={allowance:12570,higher:50270};
function annualTaxDue(income){
  const t=Math.max(0,income-BANDS.allowance), basic=TAX.basicBand, top=TAX.higherLimit-BANDS.allowance;
  return round2(.2*Math.min(t,basic)+.4*Math.max(0,Math.min(t,top)-basic)+.45*Math.max(0,t-top));
}
function yearForecast(entries,cfg,today){
  const ty=taxYearOf(today), end=ymd(ty+1,3,5), L=buildLedger(entries,cfg,today), rate=L.rate, code=parseCode(cfg.maTaxCode), target=cfg.target||0;
  const anchored=isYmd(cfg.ytdDate)&&taxYearOf(cfg.ytdDate)===ty&&cfg.ytdTaxable!=null&&cfg.ytdTax!=null;
  const fromMonth=anchored?taxMonthOf(cfg.ytdDate):0;
  let soFarPay=anchored?cfg.ytdTaxable:0, soFarTax=anchored?cfg.ytdTax:0, aheadPay=0, aheadTax=0;
  const add=(pay,gross,tax)=>{if(workingDayOnOrBefore(pay)<=today){soFarPay+=gross;soFarTax+=tax}else{aheadPay+=gross;aheadTax+=tax}};
  for(const cy of L.cycles){
    if(taxYearOf(cy.pay)!==ty||taxMonthOf(cy.pay)<=fromMonth)continue;
    const use=cy.start===L.current.start&&cy.projected?cy.projected:cy;
    add(cy.pay,use.gross,Math.max(0,use.tax));
  }
  for(let cy=cycleOf(addDays(L.current.end,1));cy.pay<=end;cy=cycleOf(addDays(cy.end,1))){
    if(taxMonthOf(cy.pay)<=fromMonth)continue;
    const p=payFor(Math.round(target*60/5*aimDays(cy.start,cy.end,L.holSet,[])),rate,cfg,code,null,taxMonthOf(cy.pay),0,monthPaidOff(cfg,cy.pay.slice(0,7),L.holDates).amount);
    add(cy.pay,p.gross,Math.max(0,p.tax));
  }
  const mpGross=round2(cfg.mpGross||0), monthly=mpGross/12, mpDay=Math.min(28,Math.max(1,Math.round(Number(cfg.mpDay))||22));
  let paidCount=0;
  for(let i=0;i<12;i++){const d=ymd(ty,3+i,mpDay);if(workingDayOnOrBefore(d)<=today)paidCount++}
  const monthTax=round2(monthly-pensionNet(cfg).net);
  const mpTaxSoFar=cfg.mpTaxYtd>=0&&cfg.mpTaxYtd!==null&&cfg.mpTaxYtd!==undefined&&cfg.mpTaxYtd!==''?Number(cfg.mpTaxYtd):round2(paidCount*monthTax);
  const mpTaxAhead=round2((12-paidCount)*monthTax);
  const maPay=round2(soFarPay+aheadPay), income=round2(maPay+mpGross), due=annualTaxDue(income);
  const taken=round2(soFarTax+aheadTax+mpTaxSoFar+mpTaxAhead);
  return {ty:ty,anchored:anchored,maSoFar:round2(soFarPay),maAhead:round2(aheadPay),maPay:maPay,maTax:round2(soFarTax+aheadTax),
    mpGross:mpGross,mpTax:round2(mpTaxSoFar+mpTaxAhead),mpTaxKnown:cfg.mpTaxYtd!=null&&cfg.mpTaxYtd!=='',income:income,due:due,taken:taken,diff:round2(taken-due),
    overLine:round2(income-BANDS.higher)};
}

/* ---- MA Group pay that lands in a cycle: the pay for the previous cycle's hours, paid on the 25th inside this one ---- */
/* Hours that cover next month's outgoings (Mark, 21 November 2026). A cycle's hours are paid on the 25th, which
   lands in the next cycle; with the pension and PIP landing there too, how many hours does it take to cover that
   cycle's outgoings (the loan repayment included)? Sick pay and holiday pay in this cycle count, as real money. */
function hoursCover(cfg,L,cyc,today,loanPlanned){
  const rate=L.rate; if(!(rate>0))return null;
  const next=cycleOf(addDays(cyc.end,1)), code=parseCode(cfg.maTaxCode);
  const outs0=(Array.isArray(cfg.outgoings)?cfg.outgoings:[]).reduce((t,o)=>t+(Number(o&&o.amount)>0?Number(o.amount):0),0);
  const lo=loanOutIn(loanPlanned,next), outs=round2(outs0+(lo?lo.amount:0));
  const pip=round2(countWeekday(next.start,next.end,cfg.pipDay==null?2:cfg.pipDay)*(cfg.pipWeekly||0)), pen=pensionNet(cfg).net;
  const oth=round2(otherIncomeIn(cfg,next.start,next.end).reduce((t,o)=>t+o.amount,0));
  const needNet=round2(Math.max(0,outs-pen-pip-oth));
  const row=L.cycles.find(r=>r.start===cyc.start), ssp=row?row.ssp:0, hol=row?row.holPay:0, worked=row?row.mins:0;
  const net=m=>payFor(m,rate,cfg,code,null,1,ssp,hol).net;
  let needMins=0; if(net(0)<needNet){needMins=null;for(let m=15;m<=300*60;m+=15)if(net(m)>=needNet){needMins=m;break}}
  const days=daysBetween(cyc.start,cyc.end)+1, gone=today<cyc.start?0:today>cyc.end?days:daysBetween(cyc.start,today)+1;
  const covered=needMins!==null&&worked>=needMins, onPace=needMins!==null&&(covered||worked>=needMins*gone/days);
  return {next:next,outs:outs,loan:lo?lo.amount:0,pen:pen,pip:pip,oth:oth,needNet:needNet,needMins:needMins,worked:worked,covered:covered,onPace:onPace,
    leftOver:covered?round2(net(worked)-needNet):0,perHour:round2(net(Math.max(worked,needMins||0)+60)-net(Math.max(worked,needMins||0))),aimMins:Math.round((cfg.target||0)*60/7*days),past:cyc.end<today};
}
function landingPay(cfg,cyc,L){
  const prev=cycleOf(addDays(cyc.start,-1)), date=workingDayOnOrBefore(prev.pay), ym=prev.pay.slice(0,7);
  const paid=cfg.netPaid&&typeof cfg.netPaid==='object'&&Number(cfg.netPaid[ym])>=0&&cfg.netPaid[ym]!==null&&cfg.netPaid[ym]!==''?Number(cfg.netPaid[ym]):null;
  const row=L.cycles.find(r=>r.start===prev.start);
  const est=row?(row.start>=L.current.start&&row.projected?row.projected.net:row.net):0;
  return {date:date,amount:round2(paid!==null?paid:est),actual:paid!==null,known:paid!==null||!!row,from:prev.start,to:prev.end};
}
/* ---- Running total through a cycle, as money lands in the account: starts at minus the monthly outgoings,
   then adds the MA Group pay on its pay day, the pension on its pay day and PIP on its weekday ---- */
/* Other money in (config/main.incomes: {name, amount, day 1 to 28, from, until}; Mark, 1 December 2026): regular
   monthly payments that are not taxed here, such as a family member's standing order. One due on a weekend or a
   bank holiday lands on the next working day. `until` is the date of the last payment, `from` the first. */
function workingDayOnOrAfter(s){let d=s;while(weekday(d)===0||weekday(d)===6||BANK_HOLIDAYS.indexOf(d)>=0)d=addDays(d,1);return d}
function cleanIncomes(cfg){return (Array.isArray(cfg.incomes)?cfg.incomes:[]).filter(i=>i&&typeof i.name==='string'&&i.name.trim()&&Number(i.amount)>0&&Number(i.day)>=1&&Number(i.day)<=28)}
function otherIncomeIn(cfg,from,to){
  const out=[];
  for(const i of cleanIncomes(cfg)){
    const a=parts(from); let y=a.y, m=a.m-1;
    for(let k=0;k<40;k++,m++){
      const due=ymd(y,m,Number(i.day)); if(due>to)break;
      if(isYmd(i.from)&&due<i.from)continue; if(isYmd(i.until)&&due>i.until)continue;
      const date=workingDayOnOrAfter(due);
      if(date>=from&&date<=to)out.push({name:i.name.trim(),amount:round2(Number(i.amount)),date:date,due:due,last:isYmd(i.until)&&ymd(parts(due).y,parts(due).m+1,Number(i.day))>i.until});
    }
  }
  return out.sort((x,y)=>x.date<y.date?-1:1);
}
function runningTotal(entries,cfg,today,cyc,L){
  const outs=(Array.isArray(cfg.outgoings)?cfg.outgoings:[]).reduce((t,o)=>t+(Number(o&&o.amount)>0?Number(o.amount):0),0);
  const land=landingPay(cfg,cyc,L);
  const mpDay=Math.min(28,Math.max(1,Math.round(Number(cfg.mpDay))||22)), pipWd=cfg.pipDay==null?2:cfg.pipDay;
  let pDate=''; for(let d=cyc.start;d<=cyc.end;d=addDays(d,1))if(parts(d).d===mpDay){pDate=workingDayOnOrBefore(d);break}
  const oth=otherIncomeIn(cfg,cyc.start,cyc.end), othSum=round2(oth.reduce((t,o)=>t+o.amount,0));
  const days=[]; let bal=-outs, cross='', crossed=false, todayBal=null;
  for(let d=cyc.start;d<=cyc.end;d=addDays(d,1)){
    let inc=0;
    if(d===land.date)inc+=land.amount;
    if(d===pDate)inc+=cyc.pension;
    if(weekday(d)===pipWd)inc+=cfg.pipWeekly||0;
    for(const o of oth)if(o.date===d)inc+=o.amount;
    bal=round2(bal+inc);
    if(!crossed&&bal>=0){crossed=true;cross=d}
    if(d===today)todayBal=bal;
    days.push({d:d,bal:bal,past:d<=today});
  }
  if(todayBal===null)todayBal=today<cyc.start?-outs:bal;
  return {outs:round2(outs),days:days,today:todayBal,end:bal,cross:cross,start:-round2(outs),land:land,total:round2(land.amount+cyc.pension+cyc.pip+othSum)};
}
