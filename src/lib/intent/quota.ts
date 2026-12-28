/** Questions a paid model answers in one day. Kept in this process, so a restart or a second instance starts again at zero. */
const DAY = 86_400_000,
  MINUTE = 60_000,
  PER_MINUTE = 8;

type Visitor = { today: number; minute: number; recent: number };
type Ledger = { day: number; total: number; visitors: Map<string, Visitor> };

export const AI_WAIT = "Please wait a minute before asking the model again.";
export const AI_SPENT = "Today’s AI limit is reached. Samples, trading and signing still work.";

// Routes can be bundled apart, and all of them spend from the same account.
const shared = globalThis as typeof globalThis & { daneonQuota?: Ledger };

/** A typing mistake must not lift the limit, so anything but a whole number means the default. */
function limit(name: string, fallback: number) {
  const raw = process.env[name]?.trim();
  return raw && /^\d{1,7}$/.test(raw) ? Number(raw) : fallback;
}

/**
 * Who is asking, or nothing when it cannot be told or is this computer. The header can be
 * forged, so it only shares questions out fairly. The daily total is what protects the bill.
 */
function visitor(request: Request) {
  const address = request.headers
    .get("x-forwarded-for")
    ?.split(",")[0]
    ?.trim()
    .toLowerCase()
    .slice(0, 64);
  if (!address || /^(::1|(::ffff:)?127\.\d+\.\d+\.\d+)$/.test(address)) return;
  // One home usually holds a whole IPv6 block.
  return address.split(":").slice(0, 4).join(":");
}

/** Counts one question, or says why it was not asked. A refused question costs nothing. */
export function spendQuestion(request: Request, now = Date.now()): string | undefined {
  const day = Math.floor(now / DAY),
    minute = Math.floor(now / MINUTE);
  let book = shared.daneonQuota;
  if (book?.day !== day) book = shared.daneonQuota = { day, total: 0, visitors: new Map() };
  if (book.total >= limit("DANEON_AI_DAILY", 400)) return AI_SPENT;
  const name = visitor(request);
  if (name) {
    const seen = book.visitors.get(name) ?? { today: 0, minute, recent: 0 };
    if (seen.today >= limit("DANEON_AI_DAILY_PER_VISITOR", 40)) return AI_SPENT;
    if (seen.minute !== minute) {
      seen.minute = minute;
      seen.recent = 0;
    }
    if (seen.recent >= PER_MINUTE) return AI_WAIT;
    seen.today++;
    seen.recent++;
    book.visitors.set(name, seen);
  }
  book.total++;
}
