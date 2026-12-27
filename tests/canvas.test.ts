import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/canvas/route";
import { assumes, checkBlock, holdsSecret, sampleReadings, toolEnv, formulas, type Ask, type Block, type BlockOf, type CanvasEvent } from "@/lib/canvas/blocks";
import { compose, objects } from "@/lib/canvas/compose";
import { suggestions } from "@/components/canvas/Chat";
import { scenes, script } from "@/components/canvas/scenes";
import { parse } from "@/lib/canvas/expr";
import { composeLocally } from "@/lib/canvas/local";

const loan={id:"loan",type:"loan",title:"Loan",xlm:10000,ltv:40};
const tool={id:"dca",type:"tool",title:"DCA",inputs:[{key:"weekly",label:"Weekly",value:50,min:5,max:500,unit:"USDC"},{key:"price",label:"Price",value:"xlm_price",min:.01,max:1,unit:"USDC"}],
  outputs:[{label:"Bought",expr:"weekly*26/price",unit:"XLM"}],plot:{x:"price",expr:"weekly*26/price",label:"Bought",unit:"XLM"}};

describe("Formulas from the model",()=>{
  const run=(source:string,env={a:2,b:3})=>parse(source,new Set(["a","b"]))(env);
  it("follows ordinary precedence",()=>{
    expect(run("1+a*b")).toBe(7);
    expect(run("(1+a)*b")).toBe(9);
    expect(run("2^3^2")).toBe(512);
    expect(run("-a^2")).toBe(-4);
    expect(run("a*-b")).toBe(-6);
    expect(run("10-4-3")).toBe(3);
    expect(run("if(a>b,1,max(a,b,9))")).toBe(9);
    expect(run("100*(1+0.12/12)^12-100")).toBeCloseTo(12.6825,4);
  });
  it("accepts arithmetic only",()=>{
    for (const bad of ["process","a.b","a[0]","fetch(1)","constructor(1)","toString(1)","__proto__","a=>1","1;2","a b","(a","min()","pow(1)","","`x`","a".repeat(300),"(".repeat(60)+"1"+")".repeat(60)])
      expect(()=>run(bad),bad).toThrow();
  });
});

describe("Blocks",()=>{
  it("fills what the model may leave out and refuses what does not fit",()=>{
    expect(checkBlock(loan)).toMatchObject({use:"keep",loops:1,days:30,shock:-30,controls:["shock","ltv"],wide:false});
    for (const bad of [{...loan,html:"<b>"},{...loan,ltv:140},{...loan,type:"iframe"},{...loan,id:"A b"},{id:"x",type:"exit",title:"x",asset:"DOGE",amount:5},
      {id:"p",type:"plan",title:"p",capital:"100",asset:"USDC",steps:[{kind:"lend",size:"140%",target:"Blend"}]}]) expect(()=>checkBlock(bad)).toThrow();
  });
  it("starts a tool from the live price and rejects formulas that do not work",()=>{
    const block=checkBlock(tool) as BlockOf<"tool">;
    expect(formulas(block)[0](toolEnv(block,{...sampleReadings,xlm_price:.13}))).toBeCloseTo(10_000);
    for (const patch of [{outputs:[{label:"x",expr:"weekly/0",unit:""}]},{outputs:[{label:"x",expr:"other*2",unit:""}]},{plot:{...tool.plot,x:"nope"}},
      {inputs:[tool.inputs[0],{...tool.inputs[0]}]},{inputs:[{...tool.inputs[0],value:1000},tool.inputs[1]]},{inputs:[{...tool.inputs[0],key:"xlm_price"},tool.inputs[1]]}])
      expect(()=>checkBlock({...tool,...patch})).toThrow();
  });
  it("marks figures the person never gave",()=>{
    const block=checkBlock(loan);
    expect(assumes(block,"Thế chấp 10k XLM, vay 40%, giá rơi 30%")).toBe(false);
    expect(assumes(block,"Thế chấp 10k XLM thì sao")).toBe(true);
    expect(assumes(checkBlock({...loan,ltv:55}),"vay 55%",block)).toBe(false);
    expect(assumes(checkBlock({id:"r",type:"rates",title:"Blend"}),"")).toBe(false);
  });
  it("answers three kinds of question without a model",()=>{
    expect(composeLocally("Thế chấp 10000 XLM, vay 40%, giá rơi 30% thì sao?",true)).toMatchObject({type:"loan",xlm:10000,ltv:40,shock:-30});
    expect(composeLocally("Mua 5000 USDC SHX rồi bán lại thì mất bao nhiêu?",true)).toMatchObject({type:"exit",asset:"SHX",amount:5000});
    expect(composeLocally("Có 1000 USDC, gửi 60% vào Blend, đổi 25% sang XLM và giữ phần còn lại.",true)).toMatchObject({type:"plan",capital:"1000"});
    expect(composeLocally("xin chào",true)).toBeUndefined();
  });
  it("recognizes secrets",()=>{
    expect(holdsSecret("key S"+"A".repeat(55))).toBe(true);
    expect(holdsSecret("my recovery phrase: abandon ability able about above absent absorb abstract absurd abuse access accident")).toBe(true);
    expect(holdsSecret("Thế chấp 10000 XLM, vay 40% trên Blend rồi mua thêm")).toBe(false);
  });
});

describe("Composing with DeepSeek",()=>{
  const config={url:"https://api.deepseek.com/v1/chat/completions",token:"unit",model:"deepseek-flash"};
  const ask:Ask={text:"hello",locale:"en",turns:[],blocks:[],wallets:[]};
  const lines=(...objects:unknown[])=>objects.map(o=>typeof o==="string" ? o : JSON.stringify(o)).join("\n");
  // Cut into odd pieces, as a real stream is.
  function reply(text:string) {
    const encoder=new TextEncoder(), pieces=text.match(/[\s\S]{1,17}/g)??[];
    const whole=pieces.map(content=>"data: "+JSON.stringify({choices:[{delta:{content}}]})+"\n\n").join("")+"data: [DONE]\n\n", bytes=encoder.encode(whole);
    return new Response(new ReadableStream({start(c){for (let i=0;i<bytes.length;i+=41) c.enqueue(bytes.slice(i,i+41));c.close();}}));
  }
  async function run(input:Ask,...replies:string[]) {
    const fetcher=vi.fn<typeof fetch>();
    for (const text of replies) fetcher.mockResolvedValueOnce(reply(text));
    vi.stubGlobal("fetch",fetcher);
    const out:CanvasEvent[]=[];
    for await (const event of compose(input,config,new AbortController().signal)) out.push(event);
    return {out,fetcher,sent:(i:number)=>JSON.parse(String(fetcher.mock.calls[i][1]!.body)) as {messages:{content:string}[]}};
  }
  afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});

  it("reads objects out of text that is still arriving",()=>{
    const reader=objects();
    expect(reader.push('```json\n{"say":"a } \\" {"}')).toEqual(['{"say":"a } \\" {"}']);
    expect(reader.push('\n{"put":{"a"')).toEqual([]);
    expect(reader.push(":1}}")).toEqual(['{"put":{"a":1}}']);
  });
  it("announces a block, checks it, then sends it",async()=>{
    const {out,fetcher}=await run(ask,lines({say:"Pull the price down."},{put:loan},{put:tool}));
    expect(out.map(e=>e.type)).toEqual(["say","start","put","start","put","done"]);
    expect(out[2]).toMatchObject({block:{id:"loan",days:30}});
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("repairs a broken block once and never lets it through unchecked",async()=>{
    const {out,sent,fetcher}=await run(ask,lines({say:"Here."},{put:{...loan,ltv:400}}),lines({put:loan}));
    expect(out.filter(e=>e.type==="put")).toHaveLength(1);
    expect(sent(1).messages.at(-1)!.content).toContain("ltv");
    expect(fetcher).toHaveBeenCalledTimes(2);
    // A sentence that promises a block must not stand alone when the block never came.
    await expect(run(ask,lines({say:"Here."},{put:{...loan,ltv:400}}),lines({put:{...loan,ltv:400}}))).rejects.toThrow(/could not build/);
    await expect(run(ask,"no idea","still no idea")).rejects.toThrow(/could not build/);
  });
  it("edits and removes only what is on the canvas",async()=>{
    const {out,sent}=await run({...ask,blocks:[checkBlock(loan)],focus:"loan"},lines({say:"Done."},{remove:["loan","ghost"]}));
    expect(out).toContainEqual({type:"remove",ids:["loan"]});
    expect(sent(0).messages.at(-1)!.content).toMatch(/CANVAS \[\{"id":"loan"[\s\S]*FOCUS loan/);
    const full=Array.from({length:8},(_,i)=>checkBlock({...loan,id:"b"+i})) as Block[];
    expect((await run({...ask,blocks:full},lines({say:"More."},{put:{...loan,id:"b9"}},{put:{...loan,id:"b3"}}))).out.filter(e=>e.type==="put")).toMatchObject([{block:{id:"b3"}}]);
  });

  describe("route",()=>{
    const post=(body:unknown,headers:Record<string,string>={})=>POST(new Request("http://127.0.0.1:3401/api/canvas",{method:"POST",body:JSON.stringify(body),
      headers:{"Content-Type":"application/json",host:"127.0.0.1:3401",origin:"http://127.0.0.1:3401",...headers}}));
    beforeEach(()=>{for (const name of ["DANEON_STRATEGY_ENDPOINT","DANEON_STRATEGY_MODEL","DANEON_STRATEGY_KEY","DEEPSEEK_MODEL"]) vi.stubEnv(name,"");vi.stubEnv("DEEPSEEK_API_KEY","unit-key");});
    it("refuses other sites, secrets and bad requests before calling the model",async()=>{
      const fetcher=vi.fn();vi.stubGlobal("fetch",fetcher);
      expect((await post(ask,{origin:"https://evil.example"})).status).toBe(403);
      expect((await post({...ask,text:"S"+"A".repeat(55)})).status).toBe(400);
      expect((await post({...ask,text:"x".repeat(601)})).status).toBe(400);
      expect((await post({...ask,blocks:[{type:"script"}]})).status).toBe(400);
      vi.stubEnv("DEEPSEEK_API_KEY","");
      expect((await post(ask)).status).toBe(503);
      expect(fetcher).not.toHaveBeenCalled();
    });
    it("streams events without the key",async()=>{
      vi.stubGlobal("fetch",vi.fn().mockResolvedValue(reply(lines({say:"Hi."},{put:loan}))));
      const text=await (await post(ask)).text();
      expect(text.trim().split("\n").map(line=>JSON.parse(line).type)).toEqual(["say","start","put","done"]);
      expect(text).not.toContain("unit-key");
      vi.stubGlobal("fetch",vi.fn().mockResolvedValue(new Response("",{status:402})));
      expect(await (await post(ask)).text()).toContain("insufficient credit");
    });
  });
});

describe("The opening",()=>{
  it("suggests only what works without a model",()=>{
    for (const pair of suggestions("canvas","XLM",false)) pair.forEach((words,i)=>expect(composeLocally(words,i===0),words).toBeDefined());
  });
  it("keeps every example valid from its first figure to its last",()=>{
    for (const say of [(vi:string)=>vi,(_:string,en:string)=>en]) for (const scene of scenes(say))
      for (const frame of script(scene)) for (const patch of [frame.patch,frame.edited??{}]) for (const [id,value] of Object.entries(patch))
        expect(()=>checkBlock({...scene.blocks.find(b=>b.id===id),...value}),scene.name+id).not.toThrow();
  });
});
