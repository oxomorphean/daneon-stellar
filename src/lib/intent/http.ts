export function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

/** Only pages of this app may ask. */
export function rejectOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const source = request.headers.get("sec-fetch-site");
  const url = new URL(request.url);
  const expected = url.protocol + "//" + (request.headers.get("host") ?? url.host);
  if ((source && source !== "same-origin") || (origin !== null && origin !== expected)) {
    return json({ message: "Send this request from DaNeon." }, 403);
  }
}

export function rejectRequest(request: Request) {
  const denied = rejectOrigin(request);
  if (denied) return denied;
  if (request.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json") {
    return json({ message: "Expected JSON." }, 415);
  }
}

export async function readJSON(source: Request | Response, payloadLimit: number): Promise<unknown> {
  if (!source.body || Number(source.headers.get("content-length")) > payloadLimit) return;
  const reader = source.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0,
    raw = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > payloadLimit) {
      await reader.cancel();
      return;
    }
    raw += decoder.decode(value, { stream: true });
  }
  return JSON.parse(raw + decoder.decode());
}

export function perMinute(limit: number) {
  let minute = -1;
  let calls = 0;
  return () => {
    const now = Math.floor(Date.now() / 60_000);
    if (now !== minute) {
      minute = now;
      calls = 0;
    }
    return ++calls <= limit;
  };
}
