"use client";
// Code 128 barcode as SVG, black on white with quiet zones on both sides. After mounting, every module (narrowest
// bar) gets a whole number of screen pixels, so bar edges stay sharp — blurred edges are what makes phone screens
// hard to scan. Before that (server render) the SVG simply fills the width.
import { useEffect, useMemo, useRef, useState } from "react";
import { code128Rects } from "@/lib/code128";
import { cn } from "./cn";

interface Props {
  value: string;
  /** Height of the bars in CSS pixels. */
  height: number;
  label: string;
  /** Quiet zone on each side, in modules (the standard asks for at least 10). */
  quietZone?: number;
  /** Upper limit for the narrowest bar in CSS pixels (very wide screens). */
  maxModulePx?: number;
  className?: string;
}

export function Barcode128({ value, height, label, quietZone = 12, maxModulePx = 6, className }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [modulePx, setModulePx] = useState<number | null>(null);
  const { rects, totalModules } = useMemo(() => code128Rects(value, quietZone), [value, quietZone]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => {
      const dpr = window.devicePixelRatio || 1;
      const devicePx = Math.floor((el.clientWidth * dpr) / totalModules);
      const css = Math.min(maxModulePx, Math.max(1, devicePx) / dpr);
      setModulePx(css);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [totalModules, maxModulePx]);

  return (
    <div ref={box} className={cn("w-full bg-white", className)}>
      <svg
        role="img"
        aria-label={label}
        width={modulePx ? totalModules * modulePx : "100%"}
        height={height}
        viewBox={`0 0 ${totalModules} 100`}
        preserveAspectRatio="none"
        shapeRendering="crispEdges"
        className="mx-auto block"
      >
        <rect x="0" y="0" width={totalModules} height="100" fill="#fff" />
        {rects.map(([x, w]) => (
          <rect key={x} x={x} y="0" width={w} height="100" fill="#000" />
        ))}
      </svg>
    </div>
  );
}
