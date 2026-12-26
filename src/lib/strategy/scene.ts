import type { Drawing, FlowNode } from "./compiler";

// The picture is the data. A disc's area is its share of the starting balance,
// and a stream is as wide as the money in it, however far it has travelled.
export type Point = [number,number];
export type Spot = { id:number; x:number; y:number; r:number; share:number; known:boolean };
export type Stream = { from:number; to:number; width:number; points:Point[] };
export type Scene = { spots:Spot[]; streams:Stream[]; height:number; vertical:boolean; scale:number };

const SAMPLES=44, RIVER=46;
export const movesMoney=(node:FlowNode)=>node.step?.kind!=="reserve";

/** Money kept in place never leaves its disc, so it has no stream of its own. */
export function moving(drawing:Drawing,id:number) {
  return drawing.nodes[id].children.filter(child=>movesMoney(drawing.nodes[child]));
}
export function keptIn(drawing:Drawing,id:number) {
  const {output}=drawing.nodes[id];
  if (output===undefined) return;
  // A loan is new money backed by a deposit. It does not leave the deposit.
  return moving(drawing,id).reduce((left,child)=>{
    const node=drawing.nodes[child];
    return node.step?.kind==="borrow" ? left : left-(node.input??0n);
  },output);
}

function part(input:bigint|undefined,total:bigint|undefined) {
  if (input===undefined || !total) return;
  return Math.min(1,Number(input*1_000_000n/total)/1_000_000);
}

function resample(raw:Point[]):Point[] {
  const at=[0];
  for (let i=1;i<raw.length;i++) at.push(at[i-1]+Math.hypot(raw[i][0]-raw[i-1][0],raw[i][1]-raw[i-1][1]));
  const total=at.at(-1)!;
  let j=1;
  return Array.from({length:SAMPLES+1},(_,i):Point=>{
    const d=total*i/SAMPLES;
    while (j<raw.length-1 && at[j]<d) j++;
    const k=(d-at[j-1])/Math.max(.001,at[j]-at[j-1]);
    return [raw[j-1][0]+(raw[j][0]-raw[j-1][0])*k,raw[j-1][1]+(raw[j][1]-raw[j-1][1])*k];
  });
}

function sweep([x,y]:Point,[endX,endY]:Point):Point[] {
  return resample(Array.from({length:61},(_,i):Point=>{
    const t=i/60, u=1-t, mid=3*u*t*(u+t);
    // Horizontal control points at half the distance keep both ends level.
    return [u*u*u*x+mid*(x+endX)/2+t*t*t*endX,(u*u*u+3*u*u*t)*y+(t*t*t+3*u*t*t)*endY];
  }));
}

function drop([x,y]:Point,[endX,endY]:Point,wide:number):Point[] {
  // A wide stream needs a wide bend, or its inner edge folds over.
  const turn=Math.min(Math.max(26,wide/2+8),Math.max(4,endX-x),Math.max(4,endY-y));
  const bend=Array.from({length:13},(_,i):Point=>{
    const a=i/12*Math.PI/2;
    return [x+turn*(1-Math.cos(a)),endY-turn+turn*Math.sin(a)];
  });
  return resample([[x,y],...bend,[endX,endY]]);
}

export function arrange(drawing:Drawing,width:number,height:number):Scene {
  const {nodes}=drawing;
  const shares:number[]=[1],parts:number[]=[1],known=[nodes[0].output!==undefined];
  for (const node of nodes.slice(1)) {
    const value=node.issue ? undefined : part(node.input,nodes[node.parent].output);
    known[node.id]=value!==undefined;
    parts[node.id]=value??.04;
    shares[node.id]=shares[node.parent]*parts[node.id];
  }
  const shown=nodes.filter(movesMoney);
  const spots=new Map<number,Spot>();
  const streams:Stream[]=[];
  const radius=(id:number,scale:number)=>Math.max(id ? 9 : 0,Math.sqrt(shares[id])*scale);
  const place=(id:number,x:number,y:number,scale:number)=>
    spots.set(id,{id,x,y,r:radius(id,scale),share:shares[id],known:known[id]});

  if (width<760) {
    // Every label needs room beside its disc.
    const fits=(scale:number)=>shown.every(n=>!n.id || scale+42+(n.depth-1)*30+2*radius(n.id,scale)+138<=width);
    let scale=Math.min(72,width*.2);
    while (scale>40 && !fits(scale)) scale-=2;
    const sunX=scale+2;
    place(0,sunX,scale+4,scale);
    let y=2*scale+42;
    const visit=(parent:number,depth:number)=>{
      const from=spots.get(parent)!, children=moving(drawing,parent);
      const lane=parent ? from.x-from.r+14 : sunX;
      let offset=RIVER*children.reduce((sum,id)=>sum+shares[id],0)/2;
      for (const id of children) {
        const r=radius(id,scale), row=Math.max(2*r,70), wide=Math.max(2,RIVER*shares[id]);
        const x=sunX+40+(depth-1)*30+r;
        place(id,x,y+row/2,scale);
        streams.push({from:parent,to:id,width:wide,points:drop([lane+offset-wide/2,from.y],[x,y+row/2],wide)});
        offset-=wide;
        y+=row+16;
        visit(id,depth+1);
      }
    };
    visit(0,1);
    return {spots:[...spots.values()],streams,height:y,vertical:true,scale};
  }

  const depth=Math.max(1,...shown.map(n=>n.depth));
  const gap=20;
  const span=(id:number,scale:number):number=>{
    const children=moving(drawing,id), own=2*radius(id,scale);
    if (!children.length) return Math.max(own,60);
    return Math.max(own+(id ? 116 : 84),children.reduce((sum,child)=>sum+span(child,scale)+gap,-gap));
  };
  let scale=Math.max(40,Math.min(196,height*.42)), spacing=0;
  for (;;scale-=4) {
    const leaves=shown.filter(n=>n.depth===depth).map(n=>radius(n.id,scale));
    spacing=(width-scale-250-Math.max(0,...leaves))/depth;
    const roomy=shown.every(n=>!n.id || radius(n.id,scale)+radius(n.parent,scale)+90<=spacing);
    if (scale<=40 || (roomy && span(0,scale)<=height)) break;
  }
  const total=Math.max(height,span(0,scale));
  const put=(id:number,top:number,level:number)=>{
    const own=span(id,scale), y=top+own/2, x=scale+level*spacing;
    place(id,x,y,scale);
    const children=moving(drawing,id);
    const used=children.reduce((sum,child)=>sum+span(child,scale)+gap,-gap);
    let next=top+(own-used)/2;
    for (const child of children) { put(child,next,level+1);next+=span(child,scale)+gap; }
  };
  put(0,(total-span(0,scale))/2,0);
  for (const {id} of shown) {
    const from=spots.get(id)!, children=moving(drawing,id);
    const reach=scale*1.25;
    let offset=-reach*children.reduce((sum,child)=>sum+shares[child],0)/2;
    for (const child of children) {
      const wide=Math.max(2,reach*shares[child]), to=spots.get(child)!;
      streams.push({from:id,to:child,width:wide,points:sweep([from.x,from.y+offset+wide/2],[to.x,to.y])});
      offset+=wide;
    }
  }
  return {spots:[...spots.values()],streams,height:total,vertical:false,scale};
}
