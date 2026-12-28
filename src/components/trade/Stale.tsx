import { useEffect, useState } from "react";
import { useLanguage } from "@/lib/language";
import { OLD } from "./useFeed";

/** Seconds since `at`, once that is longer than `after`. Undefined while the figure is current. */
export function useAge(at: number | undefined, after: number) {
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (at === undefined) return;
    let timer: ReturnType<typeof setTimeout>;
    const look = () => {
      const age = Date.now() - at;
      setNow(Date.now());
      timer = setTimeout(look, age < after ? after - age : 1000);
    };
    timer = setTimeout(look, Math.max(0, after - (Date.now() - at)));
    return () => clearTimeout(timer);
  }, [at, after]);
  const age = at === undefined ? 0 : now - at;
  return age >= after ? Math.floor(age / 1000) : undefined;
}

export const ago = (seconds: number, t: (vi: string, en: string) => string) =>
  seconds < 120 ? seconds + t(" giây", "s") : Math.floor(seconds / 60) + t(" phút", " min");

/** Says so when a price stopped updating, and for how long. An old figure must not pass for a live one. */
export function Stale({
  at,
  after = OLD,
  retry,
}: {
  at?: number;
  after?: number;
  retry: () => void;
}) {
  const { t } = useLanguage(),
    age = useAge(at, after);
  return age === undefined ? null : (
    <p className="stale" data-testid="stale">
      <span role="status">{t("Mất kết nối giá.", "Prices stopped updating.")}</span>{" "}
      {t("Số này cũ ", "These are ") + ago(age, t) + t(".", " old.")}{" "}
      <button type="button" className="link" onClick={retry}>
        {t("Thử lại", "Try again")}
      </button>
    </p>
  );
}
