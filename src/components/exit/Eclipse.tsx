import type { CSSProperties } from "react";

/** The shadow is the cost. It covers the whole sun when the cost reaches the limit. */
export function Eclipse({cost,limit}:{cost?:number;limit:number}) {
  const covered=cost===undefined ? 0 : Math.min(1,Math.max(0,cost/limit));
  return <span className="eclipse" aria-hidden="true" data-total={covered>=1} style={{"--away":(1-covered)*100+"%"} as CSSProperties}><i/></span>;
}
