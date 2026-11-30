/* Draws the app icon (a gold £ inside a clock face on deep navy) at 512, 192 and 180 pixels.
   Run: node tools/make-icons.js. The £ uses Fraunces from Google Fonts, falling back to a serif. */
const path=require('path');const {chromium}=require('playwright');
const root=path.join(__dirname,'..');
const ticks=[...Array(12)].map((_,i)=>{const big=i%3===0,a=i*30,r1=big?146:160,r2=178;
  return `<line x1="256" y1="${256-r1}" x2="256" y2="${256-r2}" stroke="#D8BA72" stroke-width="${big?14:7}" stroke-linecap="round" opacity="${big?1:.7}" transform="rotate(${a} 256 256)"/>`}).join('');
const svg=s=>`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="${s}" height="${s}">
<defs>
 <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1A3049"/><stop offset="1" stop-color="#0A1420"/></linearGradient>
 <linearGradient id="gold" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#F0D898"/><stop offset=".55" stop-color="#D8BA72"/><stop offset="1" stop-color="#B8923F"/></linearGradient>
 <radialGradient id="face" cx=".5" cy=".42" r=".6"><stop offset="0" stop-color="#1F3854"/><stop offset="1" stop-color="#0E1C2C"/></radialGradient>
</defs>
<rect width="512" height="512" fill="url(#bg)"/>
<circle cx="256" cy="256" r="196" fill="url(#face)"/>
<circle cx="256" cy="256" r="196" fill="none" stroke="url(#gold)" stroke-width="16"/>
${ticks}
<text x="256" y="262" text-anchor="middle" dominant-baseline="middle" font-family="Fraunces, 'DejaVu Serif', serif" font-weight="700" font-size="230" fill="url(#gold)">£</text>
</svg>`;
(async()=>{
  const b=await chromium.launch();const p=await b.newPage({deviceScaleFactor:1});
  for(const s of [512,192,180]){
    await p.setViewportSize({width:s,height:s});
    await p.setContent(`<html><head><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@24,700&display=block"></head><body style="margin:0">${svg(s)}</body></html>`,{waitUntil:'networkidle'});
    await p.evaluate(()=>document.fonts.ready);
    await p.screenshot({path:path.join(root,'icon-'+s+'.png')});
  }
  console.log('fraunces',await p.evaluate(()=>document.fonts.check('700 100px Fraunces')));
  await b.close();
})();
