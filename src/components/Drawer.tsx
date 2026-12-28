import { useEffect, useRef, type ReactNode } from "react";
import { useLanguage } from "@/lib/language";
import { ControlIcon } from "./strategy/ControlIcon";

/** Slides over the board, which keeps its place underneath. */
export function Drawer({
  label,
  close,
  children,
}: {
  label: string;
  close: () => void;
  children: ReactNode;
}) {
  const { t } = useLanguage(),
    box = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = box.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  return (
    <dialog
      ref={box}
      className="drawer"
      aria-label={label}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div>
        <button
          type="button"
          className="drawer-close"
          onClick={close}
          aria-label={t("Đóng", "Close")}
        >
          <ControlIcon name="close" size={18} />
        </button>
        {children}
      </div>
    </dialog>
  );
}
