import { useEffect, useRef, useState } from "react";
import { useStrategyLanguage } from "../strategy/copy";

export const HOLD_MS = 1100;

/** Signing takes intent. A tap does nothing, a steady press does. */
export function HoldToSign({
  disabled,
  charge,
  sign,
}: {
  disabled: boolean;
  charge: (on: boolean) => void;
  sign: () => void;
}) {
  const { t } = useStrategyLanguage();
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [state, setState] = useState<"idle" | "holding" | "short">("idle");
  useEffect(() => () => clearTimeout(timer.current), []);
  function begin() {
    if (disabled || timer.current) return;
    setState("holding");
    charge(true);
    timer.current = setTimeout(() => {
      timer.current = undefined;
      setState("idle");
      charge(false);
      sign();
    }, HOLD_MS);
  }
  function release() {
    if (!timer.current) return;
    clearTimeout(timer.current);
    timer.current = undefined;
    setState("short");
    charge(false);
  }
  return (
    <span className="hold">
      <button
        type="button"
        className="hold-button"
        disabled={disabled}
        data-state={state}
        aria-describedby="hold-help"
        onPointerDown={(event) => {
          if (!event.button) {
            event.currentTarget.setPointerCapture(event.pointerId);
            begin();
          }
        }}
        onPointerUp={release}
        onPointerCancel={release}
        onContextMenu={(event) => event.preventDefault()}
        onKeyDown={(event) => {
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          if (!event.repeat) begin();
        }}
        onKeyUp={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            release();
          }
        }}
        onBlur={release}
        onClick={(event) => {
          // Assistive technology presses without a pointer and cannot hold.
          if (event.detail === 0 && !timer.current) sign();
        }}
      >
        <span>{t("Giữ để ký", "Hold to sign")}</span>
      </button>
      <span
        id="hold-help"
        role="status"
        className={state === "short" ? "hold-hint" : "visually-hidden"}
      >
        {state === "short"
          ? t("Giữ lâu hơn một chút", "Hold a little longer")
          : t("Nhấn giữ một giây", "Press and hold for one second")}
      </span>
    </span>
  );
}
