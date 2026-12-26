import { strict as assert } from "node:assert";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { checkedFees, checkedHistory, checkedLive } from "../src/lib/market/bind";
import { examplePlan } from "../src/lib/market/intent";
import { exportReplay, percent, replay, replayAssets } from "../src/lib/market/replay";
import { getFees } from "../src/lib/market/server/fees";
import { getHistory } from "../src/lib/market/server/history";
import { getLive } from "../src/lib/market/server/horizon";
import { HOUR, feesSchema, historySchema, liveSchema, type PriceRow, type QuoteInput } from "../src/lib/market/types";
import { decimal, units } from "../src/lib/payments/amount";
import { parseOffline } from "../src/lib/strategy/offline";

const quotes:QuoteInput[]=[{id:2,from:"USDC",amount:"250"},{id:1,from:"XLM",amount:"1000"}];
const schema=z.strictObject({version:z.literal(1),observed:z.int().positive(),live:liveSchema,fees:feesSchema,history:historySchema});
type Snapshot=z.infer<typeof schema>;
const examples=[
  ["usdc-65",parseOffline("With 1000 USDC, lend 65% on Blend and keep the rest.")],
  ["usdc-100",parseOffline("With 1000 USDC, lend 100% on Blend.")],
  ["mixed",examplePlan],
  ["xlm",parseOffline("Swap 1000 USDC to XLM.")],
  ["seven-buys",parseOffline("With 1000 USDC, use 100% to buy XLM in 7 purchases.")],
  ["xlm-supply",parseOffline("Swap 1000 USDC to XLM. Then lend 70% on Blend and keep the rest.")],
] as const;
const modes=[
  {name:"base",hold:7,complete:false,excludeHigh:false,impact:0},
  {name:"complete",hold:7,complete:true,excludeHigh:false,impact:0},
  {name:"stress",hold:7,complete:true,excludeHigh:true,impact:10},
] as const;

async function current():Promise<Snapshot> {
  const [live,fees,history]=await Promise.all([getLive(true,quotes),getFees(true),getHistory(60,["USDC","XLM"])]);
  return schema.parse({version:1,observed:Date.now(),live,fees,history});
}
async function recorded(path:string):Promise<Snapshot> {
  assert((await stat(path)).size<2_000_000,"Unexpected snapshot size");
  return schema.parse(JSON.parse(await readFile(path,"utf8")));
}

async function main() {
  const args=process.argv.slice(2);
  const save=args.length===1 && args[0]==="--save";
  const offline=args.length===2 && args[0]==="--replay";
  assert(save || offline || !args.length,"Usage: npm run verify:markets -- [--save | --replay path/to/snapshot.json]");
  const capture=offline ? await recorded(args[1]) : await current();
  const {live,fees,history,observed}=capture;
  checkedLive({kind:"live",blend:true,quotes},live,observed);
  checkedHistory(60,["USDC","XLM"],history,observed);
  checkedFees(true,fees,observed);
  assert(live.pool && fees.blend);
  const toDate=(time:number)=>new Date(time).toISOString();
  console.log(offline ? "Local snapshot, no new network reads" : "Read-only market verification",toDate(observed));
  console.log("Blend ledger",live.pool.ledger,"USDC supply APR",live.pool.USDC.supply,"XLM supply APR",live.pool.XLM.supply);
  for(const q of live.quotes) console.log("Stellar path",q.amount,q.from,"→",q.received,q.from==="XLM"?"USDC":"XLM");
  console.log("Horizon fee ledger",fees.ledger,"stroops per operation",fees.classic,"Blend receipts",fees.blend.supply.length+fees.blend.withdraw.length);
  console.log(toDate(history.start),"→",toDate(history.end),history.prices.length,"XLM/USDC marks");
  const files=new Map<string,string>();
  const header="strategy,mode,hold_days,impact_bps_per_swap,entries,wins,positive_rate,nonoverlap_entries,nonoverlap_wins,"+
    "median_net_usdc,mean_net_usdc,worst_net_usdc,best_net_usdc,median_estimated_fee_usdc,partial_windows,high_apy_windows,"+
    "low_exit_liquidity,unknown_exit_liquidity,usd_priced,usd_positive,usd_positive_rate,median_net_usd,excluded";
  const summary=[header];
  const base=history.rates.find(r=>r.asset==="USDC")!;
  const marks:PriceRow[]=base.priorUsd ? [[history.start,base.priorUsd]] : [];
  for (const [t,,partial,,usd] of base.rows) if (!partial && usd) marks.push([t+HOUR,usd]);
  for (const [name,plan] of examples) {
    const reserves=replayAssets(plan);
    const subset={...history,rates:history.rates.filter(r=>reserves.includes(r.asset)),
      usdReference:reserves.includes("USDC") ? undefined : {asset:"USDC" as const,prices:marks}};
    for(const mode of modes) {
      const r=replay(plan,subset,fees,mode);
      assert.equal(r.expected,1273);
      assert.equal(r.rows.length+Object.values(r.excluded).reduce((a,n)=>a+n,0),r.expected);
      assert.equal(r.wins,r.rows.filter(v=>v.final>units(plan.capital)).length);
      assert(r.rows.every(v=>v.end-v.start===7*86_400_000 && v.final-v.net===units(plan.capital) && v.cost>0n));
      if(mode.complete) assert.equal(r.partial,0);
      if(mode.excludeHigh) assert.equal(r.high,0);
      const line=[name,mode.name,mode.hold,mode.impact,r.rows.length,r.wins,percent(r.wins,r.rows.length),r.distinct,
        r.independentWins,decimal(r.median),decimal(r.mean),decimal(r.worst),decimal(r.best),decimal(r.medianCost),
        r.partial,r.high,r.thin,r.unknown,r.usdCount,r.usdWins,r.usdCount ? percent(r.usdWins,r.usdCount) : "",
        r.usdMedian!==undefined ? decimal(r.usdMedian) : "",r.expected-r.rows.length].join(",");
      summary.push(line);
      if(mode.name==="base") console.log(name,r.wins+"/"+r.rows.length,"positive",decimal(r.median),"USDC median net",
        r.thin,"flagged exits",r.usdCount ? r.usdWins+"/"+r.usdCount+" positive in USD" : "USD unavailable");
      if(save) files.set(name+"-"+mode.name+".csv",exportReplay(r,plan.asset));
    }
  }
  if(save) {
    const folder=join(".artifacts","market-proof-"+toDate(observed).replace(/[:.]/g,"-"));
    await mkdir(folder,{recursive:true});
    files.set("snapshot.json",JSON.stringify(capture));
    files.set("strategies.json",JSON.stringify({examples:Object.fromEntries(examples),modes},null,2));
    files.set("summary.csv",summary.join("\n"));
    files.set("README.txt",[
      "DaNeon Stellar — read-only historical model",toDate(observed),"",
      "All six plans start with 1,000 USDC. Entries are hourly, holds last seven days and adjacent periods overlap.",
      "Read summary.csv first. The base runs allow partial APY hours. Complete requires full hourly samples.",
      "Stress also omits windows with supply APY above 100% and applies 10 basis points per swap.",
      "Results use Stellar hourly XLM/USDC prices and Blend supplier APY from Lendwise. BLND rewards are excluded.",
      "Network costs use recent fee samples, including other contracts. No fill, withdrawal or future return is guaranteed.",
      "Low liquidity flags remain in the results. Each USD column needs complete USD marks from a Blend reserve in the starting asset.",
      "Missing USD coverage is unavailable data. See docs/market-replay.md in the source for the calculation and limits.",
      "To recompute offline, use npm run verify:markets -- --replay /path/to/snapshot.json in the matching project.",
      "The local recording is evidence for this run only. Its integrity and provenance depend on the supplied archive.",
    ].join("\n"));
    for(const [name,content] of files) await writeFile(join(folder,name),content+"\n",{flag:"wx"});
    console.log("Saved",folder);
  }
}
await main();
