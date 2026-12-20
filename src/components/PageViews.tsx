import { useEffect, useState } from "react";
import type { PageInfo } from "../lib/analysis";
import type { Rect } from "../lib/panels";

export interface Size {
  w: number;
  h: number;
}

/** Size of an element, following window resizes and rotation. */
export function useSize(ref: React.RefObject<HTMLElement | null>, deps: unknown[]): Size {
  const [size, setSize] = useState<Size>({ w: window.innerWidth, h: window.innerHeight });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return size;
}

/** A page without its blank margins, sized for the chosen fit. */
export function CroppedPage(props: {
  src: string;
  page: number;
  info: PageInfo;
  fit: "screen" | "width" | "height" | "original";
  /** Pages side by side. */
  count: number;
  zoom: number;
  stage: Size;
}) {
  const { src, page, info, fit, count, zoom, stage } = props;
  const { crop } = info;
  const w = info.width * crop.w;
  const h = info.height * crop.h;
  const byWidth = stage.w / count / w;
  const byHeight = stage.h / h;
  const k = (fit === "screen" ? Math.min(byWidth, byHeight) : fit === "width" ? byWidth : fit === "height" ? byHeight : 1) * zoom;
  return (
    <div className="page cropped" style={{ width: w * k, height: h * k }}>
      <img
        src={src}
        crossOrigin="anonymous"
        data-page={page}
        alt={`Page ${page}`}
        draggable={false}
        style={{ width: info.width * k, height: info.height * k, left: -info.width * crop.x * k, top: -info.height * crop.y * k }}
      />
    </div>
  );
}

const PANEL_MARGIN = 10;
/** Don't blow a tiny panel up past this many times the whole-page view. */
const PANEL_MAX_ZOOM = 4;

/** One panel filling the screen, the rest of the page dimmed. Glides between panels of a page. */
export function PanelView({ src, page, info, panel, stage }: { src: string; page: number; info: PageInfo; panel: Rect; stage: Size }) {
  const { width: W, height: H } = info;
  const whole = Math.min(stage.w / W, stage.h / H);
  const k = Math.min(
    (stage.w - 2 * PANEL_MARGIN) / (panel.w * W),
    (stage.h - 2 * PANEL_MARGIN) / (panel.h * H),
    whole * PANEL_MAX_ZOOM,
  );
  const x = stage.w / 2 - (panel.x + panel.w / 2) * W * k;
  const y = stage.h / 2 - (panel.y + panel.h / 2) * H * k;
  return (
    <div className="panel-view">
      <img
        src={src}
        crossOrigin="anonymous"
        data-page={page}
        alt={`Page ${page}`}
        draggable={false}
        style={{ width: W, height: H, transform: `translate(${x}px, ${y}px) scale(${k})` }}
      />
      <div
        className="panel-frame"
        style={{ left: x + panel.x * W * k, top: y + panel.y * H * k, width: panel.w * W * k, height: panel.h * H * k }}
      />
    </div>
  );
}
