import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { AnimatePresence, motion } from "framer-motion";
import { Copy, Eraser, FolderOpen, GripVertical, Inbox, Sparkles, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { formatBytes } from "../lib/format";
import type { ShelfItem } from "../types";
import { getFileKindMeta, isShelfImage } from "./FileShelfView";

export function ShelfDrawerView() {
  const [items, setItems] = useState<ShelfItem[]>([]);
  const [isDragOver, setIsDragOver] = useState(false);
  const [thumbCache, setThumbCache] = useState<Record<string, string>>({});
  const [tip, setTip] = useState<string>("");
  const isDraggingOutRef = useRef(false);
  const tipTimer = useRef<number | null>(null);

  const flashTip = useCallback((text: string) => {
    setTip(text);
    if (tipTimer.current !== null) window.clearTimeout(tipTimer.current);
    tipTimer.current = window.setTimeout(() => setTip(""), 2200);
  }, []);

  const load = useCallback(async () => {
    try {
      const list = await api.listShelfItems();
      setItems(list);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void load();
    const unlistenSync = listen<boolean>("shelf-updated", () => {
      void load();
    });
    const unlistenDrop = getCurrentWebview().onDragDropEvent((event) => {
      if (isDraggingOutRef.current) return;
      if (event.payload.type === "enter" || event.payload.type === "over") {
        setIsDragOver(true);
      } else if (event.payload.type === "leave") {
        setIsDragOver(false);
      } else if (event.payload.type === "drop") {
        setIsDragOver(false);
        const paths = event.payload.paths;
        if (paths && paths.length > 0) {
          void api.addShelfFiles(paths).then((updated) => {
            setItems(updated);
            flashTip(`已存入 ${paths.length} 个文件`);
          });
        }
      }
    });

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") void getCurrentWindow().close();
    };
    window.addEventListener("keydown", onKey);

    return () => {
      void unlistenSync.then((fn) => fn());
      void unlistenDrop.then((fn) => fn());
      window.removeEventListener("keydown", onKey);
    };
  }, [load, flashTip]);

  useEffect(() => {
    const missing = items
      .filter((it) => it.exists && isShelfImage(it) && !thumbCache[it.file_path])
      .map((it) => it.file_path);
    if (missing.length === 0) return;

    let cancelled = false;
    (async () => {
      const pairs: [string, string][] = [];
      for (const p of missing.slice(0, 20)) {
        try {
          const url = await api.readImageDataUrl(p);
          pairs.push([p, url]);
        } catch {
          // ignore
        }
      }
      if (!cancelled && pairs.length > 0) {
        setThumbCache((prev) => {
          const next = { ...prev };
          for (const [k, v] of pairs) next[k] = v;
          return next;
        });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [items, thumbCache]);

  const beginDragOut = (e: React.MouseEvent, paths: string[]) => {
    if (e.button !== 0 || paths.length === 0) return;
    if ((e.target as HTMLElement).closest("button")) return;

    const sx = e.clientX;
    const sy = e.clientY;
    let started = false;

    const onMove = (ev: MouseEvent) => {
      if (started) return;
      if (Math.hypot(ev.clientX - sx, ev.clientY - sy) >= 6) {
        started = true;
        cleanup();
        isDraggingOutRef.current = true;
        void api
          .startFileDrag(paths)
          .catch((err) => flashTip(String(err)))
          .finally(() => {
            window.setTimeout(() => {
              isDraggingOutRef.current = false;
            }, 500);
          });
      }
    };
    const cleanup = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", cleanup);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", cleanup);
  };

  const validPaths = items.filter((i) => i.exists).map((i) => i.file_path);

  return (
    <div className="relative w-screen h-screen misa-window flex flex-col overflow-hidden select-none">
        {/* 顶部拖拽标题栏 */}
        <header
          data-tauri-drag-region
          className="flex items-center justify-between px-3 h-10 border-b border-[#E7E9EE] bg-white shrink-0"
        >
          <div data-tauri-drag-region className="flex items-center gap-2">
            <div
              data-tauri-drag-region
              className="w-6 h-6 rounded-md bg-[#E6F7F2] border border-[#C8EFE3] flex items-center justify-center"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#0D8A6A]" />
            </div>
            <span data-tauri-drag-region className="text-xs font-semibold text-[#1F2329]">
              暂存抽屉
            </span>
            <span
              data-tauri-drag-region
              className="px-1.5 py-0.5 rounded-md bg-[#F1F3F5] text-[#64748B] text-[10px] font-semibold num-display"
            >
              {items.length}
            </span>
          </div>

          <div className="flex items-center gap-0.5">
            {validPaths.length > 0 && (
              <button
                onClick={() =>
                  void api.copyFilesToClipboard(validPaths).then(() => flashTip("已复制全部文件"))
                }
                title="复制全部文件"
                className="w-7 h-7 rounded-lg flex items-center justify-center text-[#64748B] hover:text-[#1F2329] hover:bg-[#EBEDF0] transition cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
              </button>
            )}
            {items.length > 0 && (
              <button
                onClick={() =>
                  void api.clearShelfItems().then(() => {
                    setItems([]);
                    flashTip("已清空");
                  })
                }
                title="清空抽屉"
                className="w-7 h-7 rounded-lg flex items-center justify-center text-[#64748B] hover:text-rose-500 hover:bg-rose-50 transition cursor-pointer"
              >
                <Eraser className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              onClick={() => void getCurrentWindow().close()}
              title="关闭悬浮抽屉"
              className="w-7 h-7 rounded-lg flex items-center justify-center text-[#64748B] hover:text-rose-500 hover:bg-rose-50 transition cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </header>

        {/* 文件列表与拖入区 */}
        <div
          className={`flex-1 min-h-0 p-2.5 overflow-y-auto space-y-2 transition-colors ${
            isDragOver ? "bg-[#E6F7F2]/60" : ""
          }`}
        >
          {items.length === 0 ? (
            <div className="h-full rounded-xl border border-dashed border-[#D5DBE5] bg-white flex flex-col items-center justify-center text-center p-4 gap-2">
              <div className="w-10 h-10 rounded-xl bg-[#F5F6F8] flex items-center justify-center">
                <Inbox className="w-5 h-5 text-[#94A3B8]" />
              </div>
              <p className="text-xs font-semibold text-[#1F2329]">拖入文件、图片或视频</p>
              <p className="text-[11px] text-[#94A3B8] leading-relaxed">
                随时按住卡片拖出到微信 / 剪映 / 浏览器
              </p>
            </div>
          ) : (
            <AnimatePresence initial={false}>
              {items.map((item) => {
                const meta = getFileKindMeta(item);
                const Icon = meta.icon;
                const isImg = isShelfImage(item);
                return (
                  <motion.div
                    layout
                    key={item.id}
                    initial={{ opacity: 0, y: 4, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.96 }}
                    onMouseDown={(e) => {
                      if (item.exists) beginDragOut(e, [item.file_path]);
                    }}
                    className="bento-card rounded-xl p-2 flex items-center gap-2.5 cursor-grab active:cursor-grabbing"
                  >
                    <div
                      className="w-9 h-9 rounded-lg overflow-hidden flex items-center justify-center shrink-0"
                      style={{ backgroundColor: meta.bg }}
                    >
                      {isImg && thumbCache[item.file_path] ? (
                        <img
                          src={thumbCache[item.file_path]}
                          alt=""
                          draggable={false}
                          className="w-full h-full object-cover pointer-events-none"
                        />
                      ) : (
                        <Icon className="w-4.5 h-4.5" style={{ color: meta.color }} />
                      )}
                    </div>

                    <div className="flex-1 min-w-0">
                      <div
                        className="text-xs font-medium text-[#1F2329] truncate"
                        title={item.file_name}
                      >
                        {item.file_name}
                      </div>
                      <div className="text-[10px] text-[#94A3B8] num-display mt-0.5">
                        {item.is_dir ? "文件夹" : formatBytes(item.file_size)}
                      </div>
                    </div>

                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        disabled={!item.exists}
                        onClick={(e) => {
                          e.stopPropagation();
                          void api
                            .copyFilesToClipboard([item.file_path])
                            .then(() => flashTip("已复制，可 Ctrl+V 粘贴"));
                        }}
                        title="复制文件"
                        className="p-1 rounded-md text-[#94A3B8] hover:text-[#1F2329] hover:bg-[#F1F3F5] transition cursor-pointer"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          void api.revealInExplorer(item.file_path);
                        }}
                        title="资源管理器定位"
                        className="p-1 rounded-md text-[#94A3B8] hover:text-[#1F2329] hover:bg-[#F1F3F5] transition cursor-pointer"
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          void api.removeShelfItem(item.id).then(load);
                        }}
                        title="移除"
                        className="p-1 rounded-md text-[#94A3B8] hover:text-rose-500 hover:bg-rose-50 transition cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </motion.div>
                );
              })}
            </AnimatePresence>
          )}
        </div>

        {/* 底部一键拖出全部手把 */}
        {validPaths.length > 0 && (
          <div className="p-2.5 border-t border-[#E8EBF0] bg-white/80 shrink-0">
            <div
              onMouseDown={(e) => beginDragOut(e, validPaths)}
              className="w-full py-2 rounded-lg misa-btn text-xs flex items-center justify-center gap-1.5 cursor-grab active:cursor-grabbing"
            >
              <GripVertical className="w-3.5 h-3.5" />
              <span>按住拖出全部 {validPaths.length} 个文件</span>
            </div>
          </div>
        )}

        <AnimatePresence>
          {tip && (
            <motion.div
              initial={{ opacity: 0, y: 6, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 4, scale: 0.96 }}
              className="absolute bottom-14 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-[#1F2329] text-[11px] font-medium text-white shadow-md whitespace-nowrap"
            >
              {tip}
            </motion.div>
          )}
        </AnimatePresence>
    </div>
  );
}
