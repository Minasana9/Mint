import { LogicalSize } from "@tauri-apps/api/dpi";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";

interface PinImageViewProps {
  itemId: number;
}

export function PinImageView({ itemId }: PinImageViewProps) {
  const [dataUrl, setDataUrl] = useState<string>("");
  const [opacity, setOpacity] = useState<number>(1);
  const [hud, setHud] = useState<string>("滚轮缩放 · Shift+滚轮调透明度 · 双击关闭");
  const baseSizeRef = useRef<{ w: number; h: number }>({ w: 420, h: 320 });
  const scaleRef = useRef<number>(1);
  const hudTimerRef = useRef<number | null>(null);

  const showHud = (text: string) => {
    setHud(text);
    if (hudTimerRef.current !== null) window.clearTimeout(hudTimerRef.current);
    hudTimerRef.current = window.setTimeout(() => setHud(""), 1400);
  };

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const item = await api.getClipboardItem(itemId);
        if (!item || !item.file_path) return;
        const firstPath = item.file_path.split(/\r?\n/)[0]?.trim();
        if (!firstPath) return;
        const url = await api.readImageDataUrl(firstPath);
        if (active) setDataUrl(url);
      } catch {
        if (active) showHud("图片读取失败");
      }
    })();

    const win = getCurrentWindow();
    void win.innerSize().then(async (phys) => {
      const sf = await win.scaleFactor();
      baseSizeRef.current = {
        w: Math.max(120, phys.width / sf),
        h: Math.max(90, phys.height / sf),
      };
    });

    hudTimerRef.current = window.setTimeout(() => setHud(""), 2200);

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") void getCurrentWindow().close();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      active = false;
      window.removeEventListener("keydown", onKey);
    };
  }, [itemId]);

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const step = e.deltaY < 0 ? 1 : -1;
    if (e.shiftKey) {
      setOpacity((prev) => {
        const next = Math.max(0.2, Math.min(1, Number((prev + step * 0.08).toFixed(2))));
        showHud(`透明度 ${Math.round(next * 100)}%`);
        return next;
      });
    } else {
      const factor = step > 0 ? 1.1 : 1 / 1.1;
      const nextScale = Math.max(0.25, Math.min(3.5, scaleRef.current * factor));
      scaleRef.current = nextScale;
      const w = Math.max(80, Math.round(baseSizeRef.current.w * nextScale));
      const h = Math.max(60, Math.round(baseSizeRef.current.h * nextScale));
      void getCurrentWindow().setSize(new LogicalSize(w, h));
      showHud(`缩放 ${Math.round(nextScale * 100)}%`);
    }
  };

  return (
    <div
      onMouseDown={(e) => {
        if (e.button === 0 && e.detail === 1) {
          void getCurrentWindow().startDragging();
        }
      }}
      onDoubleClick={() => void getCurrentWindow().close()}
      onWheel={handleWheel}
      style={{ opacity }}
      className="relative w-screen h-screen bg-transparent overflow-hidden select-none cursor-grab active:cursor-grabbing group"
    >
      <div className="w-full h-full p-0.5 rounded-lg border-2 border-emerald-300/60 group-hover:border-emerald-300 transition-colors bg-black/20">
        {dataUrl ? (
          <img
            src={dataUrl}
            alt="pinned"
            draggable={false}
            className="w-full h-full object-contain rounded-md pointer-events-none"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-xs text-slate-300">
            加载贴图中…
          </div>
        )}
      </div>

      {hud && (
        <div className="absolute top-2.5 left-2.5 px-2.5 py-1 rounded-lg bg-slate-950/85 border border-emerald-300/40 text-[11px] font-medium text-emerald-200 pointer-events-none shadow-lg">
          {hud}
        </div>
      )}
    </div>
  );
}
