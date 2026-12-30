import {GRID_WIDTH_CELLS} from './constants.js';
import {quote} from './touch.js';

export function panAxis(dx,dy) {
  if (Math.hypot(dx,dy)<8) return null;
  return Math.abs(dx)>Math.abs(dy)?'x':'y';
}

export function spans(w,floor) {
  const groups=[];
  for (const cell of [...(w.floors[floor]||[])].sort((a,b)=>a-b)) {
    const last=groups.at(-1);
    if(last && last.right+1===cell) last.right=cell;
    else groups.push({floor,left:cell,right:cell});
  }
  return groups;
}

export function extension(w,span,dir,pixels,width) {
  const {floor,left,right}=span;
  if (!spans(w,floor).some(g=>g.left===left && g.right===right)) return {error:'床が変わりました'};
  const count=Math.round(pixels*dir/width);
  const edge=dir<0?left:right;
  const cell=edge+dir;
  let end=edge;
  for(let i=0;i<count;i++) {
    const next=end+dir;
    if(next<0 || next>=GRID_WIDTH_CELLS || w.floors[floor].has(next)) break;
    end=next;
  }
  if(end===edge) return {error:'外側へ引いて増築'};
  return quote(w,{tool:'floor',floor,cell,end});
}

export function handles(r,span) {
  const y=r.floorToTopY(span.floor)+r.floorH/2;
  const left=r.rulerW+20,right=r.viewW-21;
  const gap=Math.max(0,(46-(span.right-span.left+1)*r.cellW)/2);
  return [-1,1].map(dir=>{
    const at=r.cellToX(dir===-1?span.left:span.right+1)+dir*gap;
    const x=Math.max(left,Math.min(right,at));
    return {dir,x,y,at,off:x!==at};
  });
}

export function drawFloor(r,span,drag) {
  if (!span) return;
  const c=r.ctx, y=r.floorToTopY(span.floor);
  c.save();
  c.beginPath(); c.rect(r.rulerW,0,r.viewW-r.rulerW,r.viewH); c.clip();
  c.fillStyle='#008d9370';
  c.fillRect(r.cellToX(span.left),y+r.floorH-5,(span.right-span.left+1)*r.cellW,5);
  const preview=drag?.kind==='extend'?drag.pending:null;
  if(preview) {
    c.fillStyle='#008d9370';
    for(const [,cell] of preview.added||[]) c.fillRect(r.cellToX(cell),y,r.cellW,r.floorH);
    const label=preview.error || '離して増築　'+preview.added.length+'マス　¥'+preview.cost;
    c.font='bold 12px sans-serif';
    const bounds=drag.bounds;
    const width=Math.min(bounds.right-bounds.left,c.measureText(label).width+20);
    const preferred=y-38<bounds.top?y+r.floorH+8:y-38;
    const top=Math.max(bounds.top,Math.min(bounds.bottom-26,preferred));
    const x=Math.min(bounds.right-width,Math.max(bounds.left,drag.cx-width/2));
    c.fillStyle='#12374a'; c.fillRect(x,top,width,26);
    c.textAlign='center'; c.fillStyle='white'; c.textBaseline='middle';
    c.fillText(label,x+width/2,top+13,width-8);
    drag.label={x,top,width};
    drag.drawn=width>=120 && top+26<=bounds.bottom &&
      (top+26<=y+r.floorH/2-16 || top>=y+r.floorH/2+16)?preview:null;
  }
  for(const h of handles(r,span)) {
    const x=drag?.kind==='extend' && drag.dir===h.dir?drag.cx:h.x;
    c.fillStyle='#006970'; c.strokeStyle='#fff'; c.lineWidth=2;
    c.beginPath(); c.arc(x,h.y,15,0,Math.PI*2); c.fill(); c.stroke();
    c.textAlign='center'; c.textBaseline='middle'; c.fillStyle='white'; c.font='bold 17px sans-serif';
    c.fillText(h.off?(h.at<h.x?'←':'→'):'↔',x,h.y);
  }
  c.restore();
}
