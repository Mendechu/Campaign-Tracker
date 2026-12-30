// Small SVG charts. Every chart shows named values on hover, touch and arrow keys.
window.Chart=(()=>{
const S=new Map();let n=0;const esc=t=>String(t??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';'),tip=()=>document.getElementById('tip');
const nice=m=>{if(!(m>0))return[0,1];const p=10**Math.floor(Math.log10(m/3)),s=[1,2,2.5,5,10].map(k=>k*p).find(k=>m/k<=4),o=[];for(let v=0;v<m+s*.999;v+=s)o.push(v);return o};
// o: {x:[label], tx:[full label], s:[{n,v,c,t:'bar'|'line',ax:0|1,f}], h, mini, label}
const html=o=>{const id='c'+(++n);S.set(id,o);return `<div class="chart ${o.mini?'spark':''}" id="${id}" style="${o.h?`height:${o.h}px`:''}"></div>`};
function draw(e,o){const W=e.clientWidth,H=e.clientHeight;if(!W||!H)return;const m=o.mini,L=m?0:48,R=o.s.some(s=>s.ax)?46:m?0:6,T=m?2:20,B=m?2:24,N=o.x.length,iw=W-L-R,ih=H-T-B,bw=iw/N,X=i=>L+bw*(i+.5);
const bars=o.s.filter(s=>s.t!=='line'),st=o.stack,mx=a=>Math.max(0,...o.x.map((_,i)=>{const q=o.s.filter(s=>(s.ax||0)===a);return st&&!a?q.filter(s=>s.t!=='line').reduce((t,s)=>t+(s.v[i]||0),0):Math.max(0,...q.map(s=>s.v[i]||0))}));
const tk=[nice(mx(0)),nice(mx(1))],Y=(v,a=0)=>T+ih-(v/(m?mx(a)||1:tk[a].at(-1)))*ih;let g='';
if(!m)tk[0].forEach(v=>g+=`<line x1="${L}" x2="${W-R}" y1="${Y(v)}" y2="${Y(v)}" stroke="${v?'#eceff5':'#cfd5e2'}"/><text x="${L-8}" y="${Y(v)+4}" text-anchor="end">${esc(bars.length||!o.s[0]?(bars[0]||o.s[0]).ff?.(v)??v:o.s[0].ff(v))}</text>`);
if(R>10&&!m){const s=o.s.find(q=>q.ax);tk[1].forEach(v=>g+=`<text x="${W-R+8}" y="${Y(v,1)+4}">${esc(s.ff(v))}</text>`)}
g+=`<rect class="hv" x="0" y="${T}" width="${bw}" height="${ih}" fill="#2465f2" opacity="0"/>`;
const k=st?1:bars.length||1,gap=m?1:Math.min(6,bw*.28),w=Math.max(1,Math.min(34,(bw-gap)/k));
o.x.forEach((_,i)=>{let up=0;bars.forEach((s,j)=>{const v=s.v[i]||0;if(!v)return;const y0=Y(st?up:0),y1=Y((st?up:0)+v),h=Math.max(1,y0-y1);g+=`<rect x="${X(i)-w*k/2+(st?0:j*w)}" y="${y0-h}" width="${st?w:w-(k>1?1:0)}" height="${h}" rx="${Math.min(m?1:2.5,h/2)}" fill="${s.c}"/>`;up+=v})});
o.s.filter(s=>s.t==='line').forEach(s=>{const P=s.v.map((v,i)=>v==null?null:[X(i),Y(v,s.ax||0)]);let d='',pen=0;P.forEach(p=>{if(!p){pen=0;return}d+=(pen?'L':'M')+p[0].toFixed(1)+' '+p[1].toFixed(1);pen=1});g+=`<path d="${d}" fill="none" stroke="${s.c}" stroke-width="${m?1.6:2}" stroke-linejoin="round" stroke-linecap="round" ${s.dash?'stroke-dasharray="5 5"':''}/>`+(m||s.dash?'':P.map(p=>p?`<circle cx="${p[0]}" cy="${p[1]}" r="2.6" fill="#fff" stroke="${s.c}" stroke-width="1.6"/>`:'').join(''))});
if(!m&&bars.length===1&&!st){const s=bars[0],q=s.v.map(v=>v?String((s.ff||s.f)(v)):'');if(Math.max(...q.map(t=>t.length))*6.4<bw)q.forEach((t,i)=>{if(t)g+=`<text class="vl" x="${X(i)}" y="${Y(s.v[i])-6}" text-anchor="middle">${esc(t)}</text>`})}
if(!m){const ev=Math.max(1,Math.ceil(N/Math.max(2,Math.floor(iw/(o.xw||44)))));o.x.forEach((t,i)=>{if((N-1-i)%ev===0)g+=`<text x="${X(i)}" y="${H-5}" text-anchor="middle">${esc(t)}</text>`})}
e.innerHTML=`<svg role="img" tabindex="0" aria-label="${esc(o.label||'Chart')}. Use the arrow keys to read values.">${g}</svg>`;const svg=e.firstChild,hv=svg.querySelector('.hv');let at=-1;
const show=(i,cx,cy)=>{at=Math.max(0,Math.min(N-1,i));hv.setAttribute('x',X(at)-bw/2);hv.setAttribute('opacity','.08');const t=tip(),tot=o.total&&o.s.length>1;t.innerHTML=`<b>${esc((o.tx||o.x)[at])}</b>`+o.s.map(s=>`<p style="--k:${s.c}"><i></i>${esc(s.n)}<span>${s.v[at]==null?'None':esc(s.f(s.v[at]))}</span></p>`).join('')+(tot?`<p><i style="background:none"></i>Total<span>${esc(o.s[0].f(o.s.reduce((a,s)=>a+(s.v[at]||0),0)))}</span></p>`:'');t.hidden=false;const r=t.getBoundingClientRect();let x=cx+16;if(x+r.width>innerWidth-8)x=cx-r.width-16;t.style.left=Math.max(8,x)+'px';t.style.top=Math.max(8,Math.min(innerHeight-r.height-8,cy-r.height/2))+'px'};
const hide=()=>{hv.setAttribute('opacity','0');tip().hidden=true};
const mv=ev=>{const r=svg.getBoundingClientRect();show(Math.floor((ev.clientX-r.left-L)/bw),ev.clientX,ev.clientY)};
svg.addEventListener('pointermove',mv);svg.addEventListener('pointerdown',mv);svg.addEventListener('pointerleave',hide);svg.addEventListener('blur',hide);
svg.addEventListener('keydown',ev=>{const d={ArrowRight:1,ArrowLeft:-1}[ev.key];if(!d)return;ev.preventDefault();const r=svg.getBoundingClientRect(),i=at<0?N-1:Math.max(0,Math.min(N-1,at+d));show(i,r.left+X(i),r.top+T+ih/2)})}
const ro=new ResizeObserver(E=>E.forEach(q=>{const o=S.get(q.target.id);if(o)draw(q.target,o)}));
return{html,mount(){ro.disconnect();tip().hidden=true;document.querySelectorAll('.chart').forEach(e=>ro.observe(e));for(const k of S.keys())if(!document.getElementById(k))S.delete(k)}}})();
