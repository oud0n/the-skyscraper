import {computeEnvScore,valuationModifier,fairMarketWtp,hasNoisyNeighbor} from './valuation.js';

export const waitLevel=seconds=>seconds>=90?3:seconds>=60?2:seconds>=30?1:0;
export const waitColor=seconds=>['#207572','#ffe444','#ff9637','#ed243d'][waitLevel(seconds)];

export function lines(sh,now) {
  const rows=new Map();
  for(const [key,list] of Object.entries(sh.queues||{})) {
    if(!list.length) continue;
    const [floor,dir]=key.split(':').map(Number);
    if(!rows.has(floor)) rows.set(floor,{floor,stopped:sh.stops.includes(floor),entries:[],icons:[],people:0,carts:0,max:0});
    const row=rows.get(floor);
    for(const a of list) {
      const wait=Math.max(0,now-a.joinTime);
      const cart=!!a.spec.hasCart;
      row.entries.push({a,dir,wait,cart});
      row.max=Math.max(row.max,wait);
      if(cart) row.carts++;
      else row.people+=a.size;
    }
  }
  for(const row of rows.values()) {
    row.entries.sort((a,b)=>a.a.joinTime-b.a.joinTime || b.dir-a.dir);
    for(const entry of row.entries) {
      for(let i=0;i<(entry.cart?1:entry.a.size) && row.icons.length<10;i++) row.icons.push(entry);
    }
  }
  return [...rows.values()];
}

export function queueText(sh,now) {
  return lines(sh,now).map(row=>{
    const directions=[1,-1].map(dir=>{
      const group=row.entries.filter(e=>e.dir===dir);
      if(!group.length) return '';
      const count=group.reduce((n,e)=>e.cart?n:n+e.a.size,0);
      return (dir===1?'↑':'↓')+count+'人・台車'+group.filter(e=>e.cart).length+'台 最長'+
        Math.floor(Math.max(...group.map(e=>e.wait)))+'秒';
    });
    return row.floor+'F '+(row.stopped?'':'停車外 ')+directions.join(' ');
  }).join('<br>');
}

export function signals(w,access) {
  const facts=w.buildCurrentFacts();
  const shopCount=w.units.filter(u=>u.use==='shop' && u.occupied).length;
  const securityRooms=w.units.filter(u=>u.use==='security').length;
  const waiting=new Map();
  for(const a of w.agents) {
    if(a.state!=='queue') continue;
    const id=a.spec.homeUnitId;
    if(!waiting.has(id) || a.joinTime<waiting.get(id).joinTime) waiting.set(id,a);
  }
  for(const info of access.values()) {
    const {u,inbound,outbound,needsCart,cart}=info;
    const alerts=[];
    const add=(icon,label,red=false,action={})=>alerts.push({icon,label,red,...action});
    if(!inbound || !outbound) add('↛',!inbound&&!outbound?'往復不可':!inbound?'行き不可':'帰り不可',true,{route:true});
    if(needsCart && !cart) add(u.use==='shop'?'bin':'✧',u.use==='shop'?'ゴミ回収経路なし':'清掃経路なし',false,{service:true});
    const a=waiting.get(u.id);
    if(a && w.timeSec-a.joinTime>=60) {
      const st=a.route.steps[a.stepIdx], wait=Math.floor(w.timeSec-a.joinTime);
      add('◷',st.fromFloor+'F '+(st.toFloor>st.fromFloor?'↑':'↓')+'待ち '+wait+'秒',wait>=90,{step:st});
    }
    const noisy=w.units.filter(other=>hasNoisyNeighbor(u,[other]));
    if(noisy.length) add('♫','騒音',false,{noisy});
    const mod=valuationModifier(computeEnvScore(u,facts[u.id],{isNoisy:!!noisy.length,shopCount,securityRooms,starRank:w.starRank}));
    if(Math.round(u.askPrice*mod)>fairMarketWtp(u,mod)) add('¥','価格が市場上限超過',false,{price:true});
    if(u.crimeDamagedQ>0) add('盾','盗難被害',true,{crime:true});
    info.alerts=alerts.sort((a,b)=>Number(b.red)-Number(a.red));
  }
}

export function drawLines(r,w) {
  const c=r.ctx, queued=new Set();
  c.save();
  c.beginPath(); c.rect(r.rulerW,0,r.viewW,r.viewH); c.clip();
  for(const sh of w.shafts) for(const row of lines(sh,w.timeSec)) {
    for(const {a} of row.entries) queued.add(a);
    const y=r.floorToBottomY(row.floor)-3, x=r.cellToX(sh.x+.5);
    if(y<0 || y>r.viewH+r.floorH) continue;
    let crowded=false;
    for(const dir of [1,-1]) {
      const icons=row.icons.filter(i=>i.dir===dir);
      const gaps=w.shafts.filter(s=>(sh.x-s.x)*dir>0).map(s=>Math.abs(sh.x-s.x)*r.cellW/2);
      const space=Math.min(90,...gaps)-r.cellW/2;
      const cols=Math.floor(space/6);
      if(!icons.length) continue;
      if(cols*(r.floorH>=34?2:1)<icons.length) { crowded=true; continue; }
      icons.forEach((item,i)=>{
        const px=x-dir*(r.cellW/2+4+6*(i%cols)),py=y-(i>=cols?10:0);
        c.fillStyle='#243043';c.fillRect(px-2,py-5,4,5);
        c.fillStyle='#f6c699';c.beginPath();c.arc(px,py-8,2,0,Math.PI*2);c.fill();
        c.fillStyle=waitColor(item.wait);c.fillRect(px-2,py-6,4,5);
        if(item.cart) c.fillRect(px-3,py-4,6,3);
      });
    }
    const count=(row.stopped?'':'×')+row.people+(row.carts?'+'+row.carts+'台':'');
    const time=(row.max>=60?'!':'')+Math.floor(row.max)+'s';
    const label=count+(row.max>=60||crowded?time:'');
    c.font='bold 10px sans-serif'; c.textAlign='center'; c.textBaseline='middle';
    const room=Math.min(120,...w.shafts.filter(s=>s!==sh).map(s=>Math.abs(sh.x-s.x)*r.cellW-1));
    const desired=c.measureText(label).width+5, width=Math.min(desired,room);
    const compact=desired>room;
    const top=y-r.floorH+3;
    c.fillStyle=row.max>=90?'#b01931':'#183c50';
    c.fillRect(x-width/2,top,width,compact?20:12);
    c.fillStyle='white';
    c.fillText(compact?count:label,x,top+(compact?5:6),width-2);
    if(compact) c.fillText(time,x,top+15,width-2);
  }
  c.restore();
  return queued;
}
