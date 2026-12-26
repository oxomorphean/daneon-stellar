import { describe, expect, it } from "vitest";
import { compile } from "../src/lib/strategy/compiler";
import { parseOffline } from "../src/lib/strategy/offline";
import { arrange, keptIn, moving } from "../src/lib/strategy/scene";

const draw=(text:string)=>compile(parseOffline(text));
const payroll=draw("With 1000 USDC, pay An 400, pay Mai 100, swap 25% to XLM at 4 XLM per USDC and keep the rest.");
const loan=draw("Supply 1000 USDC to Blend at 5% APR for 180 days. Borrow 25% at 8% APR for 90 days, then swap the loan to XLM at 4 XLM per USDC.");
const crowd=draw("With 1000 USDC, pay An 100, pay Bo 90, pay Cy 80, pay Di 70, pay Ed 60, pay Fa 50, pay Gi 40, pay Ha 30, pay Io 20, pay Ka 10 and keep the rest.");

describe("scene", () => {
  it("draws areas and stream widths in proportion to the money", () => {
    const {spots,streams}=arrange(payroll,1300,520);
    const at=(id:number)=>spots.find(s=>s.id===id)!;
    expect(at(1).r**2/at(2).r**2).toBeCloseTo(4,3);
    expect(at(1).r**2/at(0).r**2).toBeCloseTo(.4,3);
    expect(streams[0].width/streams[1].width).toBeCloseTo(4,3);
  });

  it("keeps the remainder in its source instead of drawing a transfer", () => {
    expect(moving(payroll,0)).toEqual([1,2,3]);
    expect(keptIn(payroll,0)).toBe(2_500_000_000n);
    expect(arrange(payroll,1300,520).spots.map(s=>s.id)).toEqual([0,1,2,3]);
    // The deposit still holds everything that backs the loan.
    expect(keptIn(loan,1)).toBe(10_000_000_000n);
  });

  for (const [name,drawing] of [["payroll",payroll],["loan",loan],["crowd",crowd]] as const)
    for (const [width,height] of [[280,360],[350,400],[720,420],[800,360],[1300,520]] as const)
      it("keeps "+name+" apart and inside "+width+"px", () => {
        const scene=arrange(drawing,width,height);
        for (const [i,a] of scene.spots.entries()) {
          expect(a.x-a.r).toBeGreaterThanOrEqual(-.5);
          expect(a.x+a.r).toBeLessThanOrEqual(width);
          expect(a.y-a.r).toBeGreaterThanOrEqual(-.5);
          expect(a.y+a.r).toBeLessThanOrEqual(scene.height+.5);
          for (const b of scene.spots.slice(i+1)) expect(Math.hypot(a.x-b.x,a.y-b.y)).toBeGreaterThan(a.r+b.r-1);
        }
        for (const s of scene.streams) {
          const to=scene.spots.find(p=>p.id===s.to)!, end=s.points.at(-1)!;
          expect(Math.hypot(end[0]-to.x,end[1]-to.y)).toBeLessThan(1);
        }
      });

  it("still draws a step whose amount is not known yet", () => {
    const unknown=draw("Swap 800 USDC to XLM. Then pay Mai 30% of the XLM and keep the rest.");
    const {spots}=arrange(unknown,1300,520);
    expect(spots.find(s=>s.id===2)!.known).toBe(false);
    expect(spots.every(s=>Number.isFinite(s.r) && s.r>0)).toBe(true);
  });
});
