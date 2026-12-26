import type { Point, Scene } from "@/lib/strategy/scene";

export type Progress = "waiting"|"active"|"done";
export type Light = {
  mode:"welcome"|"plan"|"done";
  scene?:Scene;
  /** Position of the scene inside the canvas. */
  offset:Point;
  /** What each disc holds right now, as a share of the starting balance. */
  holds:Map<number,number>;
  progress:Map<number,Progress>;
  /** Shares found in the sentence while it is still being typed. */
  rays:number[];
  busy:boolean;
  hot?:number;
};

const FLAME="#FF5A00", AMBER="#FF9500", SUN="#FFC21A", GLOW="#FFE27A";
const tones=[FLAME,AMBER,SUN];
// Money that has not moved yet is a paler tint of where it is going.
const pales=["#FF8A24","#FFA62B","#FFC93F"];
export const toneFor=(id:number)=>(id-1)%tones.length;
type Disc={x:number;y:number;r:number;fill:number;tone:number;gone:boolean};
type Ribbon={from:number;to:number;points:Point[];width:number;grow:number;fill:number;tone:number;seen:number};

function alpha(hex:string,a:number) {
  const n=parseInt(hex.slice(1),16);
  return "rgba("+(n>>16)+","+(n>>8&255)+","+(n&255)+","+a+")";
}
const noise=(n:number)=>{const v=Math.sin(n*127.1)*43758.5453;return v-Math.floor(v);};

/** Paints one continuous picture. Every change is eased from the last frame. */
export function createSunlight(canvas:HTMLCanvasElement,still:boolean) {
  const ctx=canvas.getContext("2d");
  let light:Light|undefined, width=0, height=0, frame=0, last=0, time=0, charge=0, held=false, flood=0, key="", settled=0;
  const discs=new Map<number,Disc>(), ribbons=new Map<number,Ribbon>(), rays:number[]=[];

  function horizon():Disc {
    const narrow=width<760, r=narrow ? Math.min(width*.92,height*.5) : Math.min(width*.62,height*.74,620);
    return {x:width/2,y:height+r*(narrow ? .3 : .52),r,fill:1,tone:0,gone:false};
  }

  function advance(dt:number) {
    if (!light) return;
    const ease=(speed:number)=>still ? 1 : 1-Math.exp(-dt*speed);
    const {scene,offset,mode}=light;
    charge+=((held ? 1 : 0)-charge)*ease(held ? 2.6 : 7);
    const targets=new Map<number,Disc>();
    if (mode==="welcome" || !scene) targets.set(0,horizon());
    else for (const spot of scene.spots) {
      const full=light.progress.get(spot.id)==="done" || !spot.id;
      const share=full ? light.holds.get(spot.id)??spot.share : spot.share;
      targets.set(spot.id,{x:spot.x+offset[0],y:spot.y+offset[1],r:spot.id && share>0 ? Math.max(9,Math.sqrt(share)*scene.scale) : Math.sqrt(Math.max(0,share))*scene.scale,
        fill:full ? 1 : 0,tone:spot.id ? toneFor(spot.id) : 0,gone:false});
    }
    for (const [id,to] of targets) {
      const disc=discs.get(id);
      if (!disc) { discs.set(id,{...to,r:id && !still ? 0 : to.r,fill:id && !still ? 0 : to.fill});continue; }
      disc.gone=false;disc.tone=to.tone;
      const k=ease(id ? 6 : 4.2);
      disc.x+=(to.x-disc.x)*(id ? ease(12) : k);disc.y+=(to.y-disc.y)*(id ? ease(12) : k);
      const flow=ribbons.get(id);
      if (id && !still && flow && flow.grow<.86) continue;
      disc.r+=(to.r-disc.r)*k;
      if (!to.fill || !flow || flow.fill>.9) disc.fill+=(to.fill-disc.fill)*ease(9);
    }
    for (const [id,disc] of discs) if (!targets.has(id)) {
      disc.gone=true;disc.r-=disc.r*ease(9);
      if (disc.r<.6) discs.delete(id);
    }
    const wanted=mode==="welcome" ? [] : scene?.streams??[];
    const sun=discs.get(0), home=targets.get(0);
    const ready=!!sun && !!home && Math.hypot(sun.x-home.x,sun.y-home.y)<Math.max(24,home.r*.25);
    for (const id of ribbons.keys()) if (!wanted.some(s=>s.to===id)) ribbons.delete(id);
    for (const stream of wanted) {
      const points=stream.points.map(([x,y]):Point=>[x+offset[0],y+offset[1]]);
      const ribbon=ribbons.get(stream.to);
      if (!ribbon) {
        ribbons.set(stream.to,{...stream,points,grow:still ? 1 : 0,fill:0,tone:toneFor(stream.to),seen:0});
        continue;
      }
      const k=ease(14), parent=ribbons.get(stream.from);
      ribbon.points=ribbon.points.map(([x,y],i):Point=>[x+(points[i][0]-x)*k,y+(points[i][1]-y)*k]);
      ribbon.width+=(stream.width-ribbon.width)*k;ribbon.from=stream.from;
      if (ready && (!parent || parent.grow>.8)) ribbon.seen+=dt;
      if (ribbon.seen>wanted.indexOf(stream)*.09) ribbon.grow=still ? 1 : Math.min(1,ribbon.grow+dt*1.5);
      const state=light.progress.get(stream.to);
      ribbon.fill=!state || state==="waiting" ? 0 : still ? 1 : Math.min(1,ribbon.fill+dt/.58);
    }
    const arrived=mode==="done" && [...ribbons.values()].every(r=>r.fill>=1);
    settled=arrived ? settled+dt : 0;
    if (mode==="done") { if (settled>.35 || still) flood=still ? 1 : Math.min(1,flood+dt/1.15); }
    else flood=still ? 0 : Math.max(0,flood-dt*2.4);
    const wide=mode==="welcome" ? light.rays : [];
    for (let i=0;i<Math.max(wide.length,rays.length);i++) rays[i]=(rays[i]??0)+((wide[i]??0)-(rays[i]??0))*ease(8);
    while (rays.length>wide.length && rays.at(-1)!<.002) rays.pop();
  }

  // As a source drains, its streams draw in with it instead of hanging in the air.
  function squeeze(r:Ribbon) {
    const disc=discs.get(r.from), planned=light?.scene?.spots.find(s=>s.id===r.from)?.r;
    return {disc,room:disc && planned ? Math.min(1,disc.r/planned) : 1,down:!!light?.scene?.vertical};
  }
  function ribbonPath(r:Ribbon,from:number,to:number) {
    if (!ctx) return;
    const {disc,room,down}=squeeze(r);
    const n=r.points.length-1, a=from*n, b=to*n;
    const left:Point[]=[],right:Point[]=[];
    for (let i=Math.floor(a);i<=Math.ceil(b);i++) {
      const t=Math.max(a,Math.min(b,i)), j=Math.min(n-1,Math.floor(t)), f=t-j;
      const p=r.points[j], q=r.points[j+1];
      const dx=q[0]-p[0], dy=q[1]-p[1], l=Math.hypot(dx,dy)||1;
      const u=t/n, breathe=still ? 0 : Math.sin(time*1.5-u*7+r.to*1.7)*Math.min(5,r.width*.09)*Math.sin(u*Math.PI);
      const near=1-(1-u)**3*(1-room), tip=to<1 ? Math.sqrt(Math.max(0,Math.min(1,(to-u)*n*4/r.width))) : 1, half=r.width/2*near*tip;
      let x=p[0]+dx*f-dy/l*breathe, y=p[1]+dy*f+dx/l*breathe;
      if (disc && room<1) { if (down) x=disc.x+(x-disc.x)*near; else y=disc.y+(y-disc.y)*near; }
      left.push([x-dy/l*half,y+dx/l*half]);right.unshift([x+dy/l*half,y-dx/l*half]);
    }
    ctx.beginPath();
    for (const [i,p] of [...left,...right].entries()) if (i) ctx.lineTo(...p); else ctx.moveTo(...p);
    ctx.closePath();
  }

  function paintRibbon(r:Ribbon) {
    if (!ctx || !light || r.grow<=0) return;
    const [x,y]=r.points[0], [endX,endY]=r.points.at(-1)!;
    const hot=light.hot===r.to, pale=light.hot!==undefined && !hot && light.mode==="plan" ? .55 : 1;
    const shade=(a:number,colors=tones)=>{
      const g=ctx.createLinearGradient(x,y,endX,endY);
      g.addColorStop(0,alpha(colors[r.from ? toneFor(r.from) : 0],a));g.addColorStop(1,alpha(colors[r.tone],a));
      return g;
    };
    ribbonPath(r,0,r.grow);ctx.fillStyle=shade((hot ? .62 : .4)*pale*(1-flood),pales);ctx.fill();
    if (r.fill>0) { ribbonPath(r,0,r.fill);ctx.fillStyle=shade(1-flood);ctx.fill(); }
    if (flood>0) { ribbonPath(r,0,1);ctx.fillStyle="rgba(255,255,255,"+.42*flood+")";ctx.fill(); }
    if (still) return;
    // Grains of light travel along the stream. More money, more grains.
    const {disc,room,down}=squeeze(r);
    const n=r.points.length-1, count=Math.min(46,Math.round(6+r.width*.55)), running=light.progress.get(r.to)==="active";
    for (let i=0;i<count;i++) {
      const speed=(.1+noise(i+r.to*31)*.09)*(running ? 4.6 : 1+charge*2);
      const u=(noise(i*3+r.to)+time*speed)%1;
      if (u>r.grow) continue;
      const j=Math.min(n-1,Math.floor(u*n)), f=u*n-j, p=r.points[j], q=r.points[j+1];
      const dx=q[0]-p[0], dy=q[1]-p[1], l=Math.hypot(dx,dy)||1, side=(noise(i*7+r.to*3)-.5)*r.width*.8;
      const vivid=u<r.fill || flood>.2;
      ctx.globalAlpha=Math.sin(u*Math.PI)*(vivid ? .95 : .85)*pale;
      ctx.fillStyle=vivid ? "#FFF" : tones[r.tone];
      let gx=p[0]+dx*f-dy/l*side, gy=p[1]+dy*f+dx/l*side;
      if (disc && room<1) { const near=1-(1-u)**3*(1-room);if (down) gx=disc.x+(gx-disc.x)*near; else gy=disc.y+(gy-disc.y)*near; }
      ctx.beginPath();ctx.arc(gx,gy,Math.min(3.4,.9+noise(i+9)*Math.min(2.6,r.width*.06+.8)),0,7);ctx.fill();
    }
    ctx.globalAlpha=1;
  }

  // A living surface: soft pools of light drift inside a disc.
  function paintSun(disc:Disc,seed:number,strength=1) {
    if (!ctx || disc.r<.6) return;
    const {x,y}=disc, breath=still ? 0 : Math.sin(time*1.3+seed)*.008;
    const r=Math.max(.6,disc.r*(1+breath-charge*(seed ? 0 : .07)));
    const halo=ctx.createRadialGradient(x,y,r*.8,x,y,r*(1.5+charge*.35));
    halo.addColorStop(0,alpha(AMBER,(.34+charge*.3)*strength*(1-flood)));halo.addColorStop(.45,alpha(SUN,.13*strength*(1-flood)));halo.addColorStop(1,alpha(SUN,0));
    ctx.fillStyle=halo;ctx.beginPath();ctx.arc(x,y,r*1.9,0,7);ctx.fill();
    ctx.save();ctx.beginPath();ctx.arc(x,y,r,0,7);ctx.clip();
    ctx.globalAlpha=strength;
    ctx.fillStyle=disc.tone===2 ? SUN : disc.tone===1 ? "#FFA51F" : "#FF8412";ctx.fillRect(x-r,y-r,2*r,2*r);
    const pools=[[FLAME,1.05,.62,.31],[GLOW,.95,.5,-.23],[AMBER,.9,.58,.41],[SUN,.8,.4,-.52]] as const;
    for (const [i,[color,size,away,speed]] of pools.entries()) {
      const a=seed*2.1+i*1.7+time*speed*(1+charge*4+(light?.busy && !seed ? 3 : 0));
      const px=x+Math.cos(a)*r*away, py=y+Math.sin(a*1.13)*r*away;
      const g=ctx.createRadialGradient(px,py,0,px,py,r*size);
      g.addColorStop(0,alpha(color,.86));g.addColorStop(1,alpha(color,0));
      ctx.fillStyle=g;ctx.fillRect(x-r,y-r,2*r,2*r);
    }
    ctx.restore();
  }

  function paintDisc(id:number,disc:Disc) {
    if (!ctx || disc.r<.6) return;
    if (id && disc.fill<1) {
      ctx.globalAlpha=1-disc.fill;
      ctx.beginPath();ctx.arc(disc.x,disc.y,disc.r,0,7);
      ctx.fillStyle="#FFF";ctx.fill();ctx.fillStyle=alpha(pales[disc.tone],light?.hot===id ? .44 : .26);ctx.fill();
      ctx.lineWidth=2;ctx.strokeStyle=tones[disc.tone];ctx.stroke();
      ctx.globalAlpha=1;
    }
    if (disc.fill>0) paintSun(disc,id,disc.fill);
    if (flood>0) {
      ctx.beginPath();ctx.arc(disc.x,disc.y,disc.r+1,0,7);
      ctx.fillStyle="rgba(255,255,255,"+flood+")";ctx.fill();
    }
  }

  function paint() {
    if (!ctx || !light) return;
    ctx.clearRect(0,0,width,height);
    const sun=discs.get(0);
    if (sun && flood>0) {
      const k=1-(1-flood)**3, reach=Math.hypot(width,height)*1.05*k+sun.r;
      const g=ctx.createLinearGradient(0,height,width,0);
      g.addColorStop(0,"#FF6A00");g.addColorStop(.45,"#FF9A0A");g.addColorStop(1,"#FFCB2E");
      ctx.beginPath();ctx.arc(sun.x,sun.y,reach,0,7);ctx.fillStyle=g;ctx.fill();
    }
    if (sun && rays.length) {
      const sum=rays.reduce((a,b)=>a+b,0), spread=1.9;
      let from=-Math.PI/2-spread*sum/2;
      for (const [i,share] of rays.entries()) {
        const to=from+spread*share, reach=sun.r*(1.42+(still ? 0 : Math.sin(time*2+i)*.02));
        const g=ctx.createRadialGradient(sun.x,sun.y,sun.r,sun.x,sun.y,reach);
        g.addColorStop(0,alpha(tones[i%3],.62));g.addColorStop(1,alpha(tones[i%3],0));
        ctx.beginPath();ctx.moveTo(sun.x,sun.y);ctx.arc(sun.x,sun.y,reach,from+.004,Math.max(from+.004,to-.004));ctx.closePath();
        ctx.fillStyle=g;ctx.fill();
        from=to;
      }
    }
    for (const r of ribbons.values()) paintRibbon(r);
    for (const [id,disc] of discs) if (id) paintDisc(id,disc);
    if (sun) paintDisc(0,sun);
  }

  function tick(now:number) {
    const dt=Math.min(.05,(now-last)/1000||0);
    last=now;time+=dt;
    advance(dt);paint();
    if (!still) frame=requestAnimationFrame(tick);
  }
  function redraw() { if (still) { advance(0);advance(0);paint(); } }

  if (!still) frame=requestAnimationFrame(tick);
  return {
    resize(w:number,h:number) {
      if (!ctx || (w===width && h===height)) return;
      const density=Math.min(2,window.devicePixelRatio||1);
      width=w;height=h;canvas.width=Math.round(w*density);canvas.height=Math.round(h*density);
      ctx.setTransform(density,0,0,density,0,0);redraw();
    },
    /** `plan` names the streams. A different plan starts them again. */
    show(next:Light,plan:string) {
      if (plan!==key) { key=plan;ribbons.clear(); }
      light=next;redraw();
    },
    hold(on:boolean) { held=on; },
    stop() { cancelAnimationFrame(frame); },
  };
}
