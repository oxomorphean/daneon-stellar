import { json, rejectOrigin } from "@/lib/intent/http";
import { watchXlm } from "@/lib/market/server/pulse";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MOST = 300;
/** How to end each open stream. */
const streams = new Set<() => void>();
let stopping = false;

// The server waits for open answers before it stops, and these would never end by themselves.
// Pages call back at once on a line that is still open, so no new stream may begin either.
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, () => {
    stopping = true;
    streams.forEach((end) => end());
  });

/** The XLM price as it changes, for as long as the page stays open. Public data, and nothing about who is watching. */
export function GET(request: Request) {
  const denied = rejectOrigin(request);
  if (denied) return denied;
  if (stopping) return json({ message: "The server is stopping." }, 503);
  if (streams.size >= MOST) return json({ message: "Rate limit reached. Retry in a minute." }, 429);
  const encoder = new TextEncoder();
  let end = () => {};
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      let leave = () => {};
      end = () => {
        if (!streams.delete(end)) return;
        leave();
        try {
          controller.close();
        } catch {
          // The page closed it first.
        }
      };
      streams.add(end);
      const send = (text: string) => {
        if (!streams.has(end)) return;
        // A page that stopped reading must not pile up here.
        if ((controller.desiredSize ?? 0) < -20) end();
        else controller.enqueue(encoder.encode(text + "\n\n"));
      };
      send("retry: 3000");
      const stop = watchXlm((pulse) =>
        send(
          pulse
            ? // An age needs no agreement between two clocks.
              "data: " + JSON.stringify({ price: pulse.price, age: Date.now() - pulse.at })
            : ": no answer",
        ),
      );
      leave = stop;
      if (!streams.has(end)) stop();
      request.signal.addEventListener("abort", end, { once: true });
    },
    cancel: () => end(),
  });
  return new Response(body, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      // Compression would hold each price back until enough of them had gathered.
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
