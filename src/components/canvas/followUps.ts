import type { Block } from "@/lib/canvas/blocks";
import { TOKENS } from "@/lib/trade/tokens";
import type { Translate } from "@/lib/language";

/** `patch` is the same change without a model. */
export type FollowUp = { ask: string; id: string; patch?: object };

/** Sentences that would change what is on the board, so the person sees that words are how it changes. The first two are offered. */
export function followUps(blocks: Block[], asked: string[], t: Translate): FollowUp[] {
  const block = blocks.findLast(
      (b) => b.type === "strategy" || b.type === "exit" || b.type === "loan",
    ),
    has = (type: Block["type"]) => blocks.some((b) => b.type === type),
    out: FollowUp[] = [];
  if (!block) return out;
  const say = (ask: string, patch?: object) => {
    out.push({ ask, id: block.id, patch });
  };
  if (block.type === "exit") {
    const peers = (
        TOKENS[block.asset].group === "yield" ? ["USTRY", "CETES", "USDY"] : ["XLM", "BTC", "AQUA"]
      )
        .filter((a) => a !== block.asset)
        .slice(0, 2),
      lead = block.show[0];
    if (!block.show.includes("schedule"))
      say(t("Phần còn lại thì sao?", "What about the rest?"), {
        show: ["schedule", "sizes"],
        because: t("Phần còn lại", "the rest"),
      });
    if (lead !== "routes")
      say(t("Nếu cần ra gấp hôm nay?", "What if I must be out today?"), {
        show: ["routes", "sizes"],
        because: t("cần ra gấp", "must be out today"),
      });
    if (lead !== "options")
      say(t("Phân vân, nên bán hay giữ?", "Not sure, sell or hold?"), {
        show: ["options"],
        because: t("Phân vân", "Not sure"),
      });
    if (!has("compare"))
      say(t("So phí thoát với ", "Compare exit cost with ") + peers.join(t(" và ", " and ")));
  }
  // Dollars that are only lent or kept have no price to fall, and nothing to hedge.
  if (
    block.type === "strategy" &&
    block.asset === "USDC" &&
    block.legs.every((l) => l.kind === "supply" || l.kind === "keep")
  ) {
    if (block.legs.some((l) => l.kind === "keep"))
      say(t("Gửi hết vào Blend", "Lend all of it on Blend"));
    say(t("Thêm 20% BTC", "Add 20% BTC"));
  } else if (block.type === "strategy") {
    say(
      block.legs.some((l) => l.kind === "borrow")
        ? t("Làm an toàn hơn", "Make it safer")
        : t("Thêm hedge short XLM", "Add an XLM short as a hedge"),
    );
    say(
      block.shock > -20
        ? t("Nếu thị trường giảm 30%?", "What if the market falls 30%?")
        : t("Nếu thị trường tăng 20%?", "What if the market rises 20%?"),
    );
  }
  if (block.type === "loan") {
    say(t("Làm an toàn hơn", "Make it safer"));
    if (!block.show.includes("rescue"))
      say(t("Chỉ lối thoát khoản vay này", "Show the ways out of this loan"));
  }
  return out.filter(({ ask }) => !asked.includes(ask));
}
