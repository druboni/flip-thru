import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export interface MenuItem {
  label: string;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
}

/** A floating action menu at a screen point; closes on outside click, Escape, scroll or resize. */
export function Menu({ x, y, items, onClose }: { x: number; y: number; items: (MenuItem | null)[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  // Keep it on screen.
  useLayoutEffect(() => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    setPos({
      left: Math.max(4, Math.min(x, innerWidth - r.width - 4)),
      top: Math.max(4, Math.min(y, innerHeight - r.height - 4)),
    });
  }, [x, y]);

  useEffect(() => {
    const down = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("mousedown", down, true);
    window.addEventListener("keydown", key, true);
    window.addEventListener("resize", onClose);
    window.addEventListener("scroll", onClose, true);
    return () => {
      window.removeEventListener("mousedown", down, true);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("resize", onClose);
      window.removeEventListener("scroll", onClose, true);
    };
  }, [onClose]);

  return createPortal(
    <div ref={ref} className="menu" style={pos} role="menu" onContextMenu={(e) => e.preventDefault()}>
      {items.filter(Boolean).map((it) => (
        <button
          key={it!.label}
          role="menuitem"
          className={it!.danger ? "danger" : ""}
          disabled={it!.disabled}
          onClick={() => {
            onClose();
            it!.onSelect();
          }}
        >
          {it!.label}
        </button>
      ))}
    </div>,
    document.body,
  );
}

/** State + handlers for a card that opens a Menu on right-click or from a ⋯ button. */
export function useMenu() {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  // iOS doesn't fire contextmenu on a long press, so time one ourselves.
  const press = useRef<{ timer: number; x: number; y: number; fired: boolean } | null>(null);
  const cancel = () => {
    if (press.current) clearTimeout(press.current.timer);
  };
  return {
    at,
    close: () => setAt(null),
    onTouchStart: (e: React.TouchEvent) => {
      cancel();
      const t = e.touches[0];
      const p = { x: t.clientX, y: t.clientY, fired: false, timer: 0 };
      p.timer = window.setTimeout(() => {
        p.fired = true;
        setAt({ x: p.x, y: p.y });
      }, 500);
      press.current = p;
    },
    onTouchMove: (e: React.TouchEvent) => {
      const p = press.current;
      const t = e.touches[0];
      if (p && Math.hypot(t.clientX - p.x, t.clientY - p.y) > 10) cancel();
    },
    onTouchEnd: cancel,
    /** Swallow the tap that ends a long press so it doesn't also open the card. */
    onClickCapture: (e: React.MouseEvent) => {
      if (press.current?.fired) {
        e.preventDefault();
        e.stopPropagation();
        press.current = null;
      }
    },
    onContextMenu: (e: React.MouseEvent) => {
      e.preventDefault();
      setAt({ x: e.clientX, y: e.clientY });
    },
    onButton: (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      setAt({ x: r.left, y: r.bottom + 4 });
    },
  };
}
