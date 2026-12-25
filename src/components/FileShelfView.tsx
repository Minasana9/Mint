import { getCurrentWebview } from "@tauri-apps/api/webview";
import { AnimatePresence, motion } from "framer-motion";
import {
  Check,
  Copy,
  Eraser,
  FileArchive,
  FileAudio,
  FileCode2,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileVideo,
  Folder,
  FolderOpen,
  GripVertical,
  Inbox,
  PanelRightOpen,
  Sparkles,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../lib/api";
import { formatBytes } from "../lib/format";
import type { ShelfItem } from "../types";

const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "webp", "bmp", "gif"]);
const VIDEO_EXTS = new Set(["mp4", "mov", "mkv", "avi", "webm", "flv", "wmv"]);
const AUDIO_EXTS = new Set(["mp3", "wav", "flac", "aac", "ogg", "m4a"]);
const ARCHIVE_EXTS = new Set(["zip", "rar", "7z", "tar", "gz", "bz2"]);
const CODE_EXTS = new Set(["ts", "tsx", "js", "jsx", "rs", "py", "json", "yaml", "yml", "md", "html", "css", "sql"]);
const SHEET_EXTS = new Set(["xls", "xlsx", "csv"]);

export function isShelfImage(item: ShelfItem): boolean {
  return !item.is_dir && IMAGE_EXTS.has(item.ext.toLowerCase());
}

export function getFileKindMeta(item: ShelfItem) {
  if (item.is_dir) return { icon: Folder, color: "#64748B", bg: "#F3F4F6", label: "文件夹" };
  const ext = item.ext.toLowerCase();
  if (IMAGE_EXTS.has(ext)) return { icon: FileImage, color: "#0D8A6A", bg: "#E6F7F2", label: ext.toUpperCase() };
  if (VIDEO_EXTS.has(ext)) return { icon: FileVideo, color: "#6D55E0", bg: "#F3F0FF", label: ext.toUpperCase() };
  if (AUDIO_EXTS.has(ext)) return { icon: FileAudio, color: "#64748B", bg: "#F3F4F6", label: ext.toUpperCase() };
  if (ARCHIVE_EXTS.has(ext)) return { icon: FileArchive, color: "#64748B", bg: "#F3F4F6", label: ext.toUpperCase() };
  if (CODE_EXTS.has(ext)) return { icon: FileCode2, color: "#64748B", bg: "#F3F4F6", label: ext.toUpperCase() };
  if (SHEET_EXTS.has(ext)) return { icon: FileSpreadsheet, color: "#0D8A6A", bg: "#E6F7F2", label: ext.toUpperCase() };
  return { icon: FileText, color: "#64748B", bg: "#F3F4F6", label: ext ? ext.toUpperCase() : "文件" };
}

interface FileShelfViewProps {
  refreshToken: number;
  drawerHotkey: string;
  onCountChanged: (count: number) => void;
  onToast: (msg: string) => void;
}

export function FileShelfView({
  refreshToken,
  drawerHotkey,
  onCountChanged,
  onToast,
}: FileShelfViewProps) {
  const [items, setItems] = useState<ShelfItem[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [isDragOver, setIsDragOver] = useState(false);
  const [thumbCache, setThumbCache] = useState<Record<string, string>>({});
  const isDraggingOutRef = useRef(false);

  const load = useCallback(async () => {
    try {
      const list = await api.listShelfItems();
      setItems(list);
      onCountChanged(list.length);
      setSelectedIds((prev) => {
        const valid = new Set(list.map((i) => i.id));
        const next = new Set<number>();
        prev.forEach((id) => {
          if (valid.has(id)) next.add(id);
        });
        return next;
      });
    } catch (err) {
      onToast(`加载暂存架失败: ${String(err)}`);
    }
  }, [onCountChanged, onToast]);

  useEffect(() => {
    void load();
  }, [load, refreshToken]);

  // 监听 Tauri 原生文件拖入事件
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    void getCurrentWebview()
      .onDragDropEvent((event) => {
        if (isDraggingOutRef.current) return;
        if (event.payload.type === "enter" || event.payload.type === "over") {
          setIsDragOver(true);
        } else if (event.payload.type === "leave") {
          setIsDragOver(false);
        } else if (event.payload.type === "drop") {
          setIsDragOver(false);
          const paths = event.payload.paths;
          if (paths && paths.length > 0) {
            void api
              .addShelfFiles(paths)
              .then((updated) => {
                setItems(updated);
                onCountChanged(updated.length);
                onToast(`已暂存 ${paths.length} 个文件`);
              })
              .catch((err) => onToast(`暂存失败: ${String(err)}`));
          }
        }
      })
      .then((fn) => {
        unlisten = fn;
      });

    return () => {
      if (unlisten) unlisten();
    };
  }, [onCountChanged, onToast]);

  // 异步加载图片缩略图
  useEffect(() => {
    const missing = items
      .filter((it) => it.exists && isShelfImage(it) && !thumbCache[it.file_path])
      .map((it) => it.file_path);
    if (missing.length === 0) return;

    let cancelled = false;
    (async () => {
      const pairs: [string, string][] = [];
      for (const p of missing.slice(0, 30)) {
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

  const totalSize = useMemo(
    () => items.reduce((acc, it) => acc + (it.file_size > 0 ? it.file_size : 0), 0),
    [items],
  );

  const selectedItems = useMemo(
    () => items.filter((it) => selectedIds.has(it.id) && it.exists),
    [items, selectedIds],
  );

  const triggerNativeDragOut = useCallback(
    (paths: string[]) => {
      if (paths.length === 0) {
        onToast("没有可拖出的有效文件");
        return;
      }
      isDraggingOutRef.current = true;
      void api
        .startFileDrag(paths)
        .catch((err) => onToast(`拖出失败: ${String(err)}`))
        .finally(() => {
          window.setTimeout(() => {
            isDraggingOutRef.current = false;
          }, 500);
        });
    },
    [onToast],
  );

  const beginDragDetection = (e: React.MouseEvent, paths: string[]) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest("button")) return;

    const startX = e.clientX;
    const startY = e.clientY;
    let started = false;

    const onMove = (ev: MouseEvent) => {
      if (started) return;
      if (Math.hypot(ev.clientX - startX, ev.clientY - startY) >= 6) {
        started = true;
        cleanup();
        triggerNativeDragOut(paths);
      }
    };
    const cleanup = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", cleanup);
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", cleanup);
  };

  const handleCopyFiles = async (paths: string[], label: string) => {
    try {
      await api.copyFilesToClipboard(paths);
      onToast(`已复制${label}，可直接 Ctrl+V 粘贴到微信 / 浏览器 / 文件夹`);
    } catch (err) {
      onToast(String(err));
    }
  };

  const handleRemove = async (id: number) => {
    try {
      await api.removeShelfItem(id);
      await load();
    } catch (err) {
      onToast(String(err));
    }
  };

  const handleClearAll = async () => {
    try {
      const removed = await api.clearShelfItems();
      setItems([]);
      setSelectedIds(new Set());
      onCountChanged(0);
      onToast(`已清空 ${removed} 个暂存文件`);
    } catch (err) {
      onToast(String(err));
    }
  };

  const allValidPaths = items.filter((i) => i.exists).map((i) => i.file_path);
  const batchPaths = selectedItems.length > 0 ? selectedItems.map((i) => i.file_path) : allValidPaths;
  const batchLabel =
    selectedItems.length > 0 ? `选中的 ${selectedItems.length} 个文件` : `全部 ${allValidPaths.length} 个文件`;

  return (
    <div className="relative flex flex-col h-full px-3 pb-3 pt-1 gap-2.5 overflow-hidden">
      {/* 顶部紧凑工具栏（适配 460px 窄窗） */}
      <div className="flex items-center justify-between gap-1.5 shrink-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <motion.button
            whileTap={{ scale: 0.97 }}
            onClick={() => void api.openShelfDrawer().catch((err) => onToast(String(err)))}
            className="flex items-center gap-1 px-3 py-1.5 rounded-full text-[11.5px] misa-btn cursor-pointer shrink-0"
            title="弹出独立置顶悬浮小抽屉，随时拖入拖出"
          >
            <PanelRightOpen className="w-3.5 h-3.5" />
            <span>悬浮抽屉 ({drawerHotkey || "Alt+D"})</span>
          </motion.button>

          {allValidPaths.length > 0 && (
            <>
              <div
                onMouseDown={(e) => beginDragDetection(e, batchPaths)}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[11px] font-medium soft-pill-btn cursor-grab active:cursor-grabbing select-none shrink-0"
                title="按住直接拖出到微信、剪映、浏览器上传框或文件夹"
              >
                <GripVertical className="w-3 h-3 text-[var(--lilac-meta)]" />
                <span>拖出{selectedItems.length > 0 ? `(${selectedItems.length})` : ""}</span>
              </div>

              <motion.button
                whileTap={{ scale: 0.97 }}
                onClick={() => void handleCopyFiles(batchPaths, batchLabel)}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[11px] font-medium soft-pill-btn cursor-pointer shrink-0"
                title={`复制${batchLabel}`}
              >
                <Copy className="w-3 h-3 text-[var(--mint-ink)]" />
                <span>复制</span>
              </motion.button>
            </>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <span className="text-[10.5px] text-[var(--ink-muted)] num-display">
            {items.length} 项
          </span>
          {items.length > 0 && (
            <motion.button
              whileTap={{ scale: 0.97 }}
              onClick={() => void handleClearAll()}
              title="清空暂存架"
              className="icon-ghost-btn hover:!text-rose-500 hover:!bg-rose-500/12"
            >
              <Eraser className="w-3.5 h-3.5" />
            </motion.button>
          )}
        </div>
      </div>

      {/* 主暂存区域：单栏紧凑列表，方便直接从桌面拖入和跨应用拖出 */}
      <div
        className={`flex-1 min-h-0 overflow-y-auto pr-0.5 rounded-2xl transition-all ${
          isDragOver ? "ring-2 ring-[var(--mint-accent)] bg-[var(--mint-soft)]" : ""
        }`}
      >
        {items.length === 0 ? (
          <div className="h-full rounded-2xl bento-card flex flex-col items-center justify-center text-center gap-3 px-6">
            <div className="w-12 h-12 rounded-2xl bg-[var(--lilac-soft)] flex items-center justify-center">
              <Inbox className="w-6 h-6 text-[var(--lilac-meta)]" strokeWidth={1.8} />
            </div>

            <div className="space-y-1">
              <p className="text-[13px] font-semibold text-[var(--ink-primary)]">
                把文件、图片或视频拖到这里暂存
              </p>
              <p className="text-[11.5px] text-[var(--ink-secondary)] leading-relaxed">
                暂存后按住任意条目即可直接拖出到微信、剪映或浏览器上传框，也可按
                <span className="font-medium text-[var(--lilac-meta)]"> {drawerHotkey || "Alt+D"} </span>
                呼出边缘悬浮抽屉。
              </p>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-1.5 pb-1">
            {items.map((item) => {
              const meta = getFileKindMeta(item);
              const Icon = meta.icon;
              const isImg = isShelfImage(item);
              const checked = selectedIds.has(item.id);
              const dragPaths =
                checked && selectedItems.length > 0
                  ? selectedItems.map((i) => i.file_path)
                  : [item.file_path];

              return (
                <div
                  key={item.id}
                  onMouseDown={(e) => {
                    if (item.exists) beginDragDetection(e, dragPaths);
                  }}
                  className={`group relative bento-card rounded-xl px-2.5 py-2 flex items-center gap-2.5 select-none overflow-hidden ${
                    item.exists ? "cursor-grab active:cursor-grabbing" : "opacity-55"
                  } ${checked ? "!bg-[var(--surface-selected)]" : ""}`}
                >
                  {checked && (
                    <span className="absolute left-0 top-2 bottom-2 w-[3px] rounded-full bg-[var(--mint-accent)]" />
                  )}

                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedIds((prev) => {
                        const next = new Set(prev);
                        if (next.has(item.id)) next.delete(item.id);
                        else next.add(item.id);
                        return next;
                      });
                    }}
                    title="多选以便批量拖出或复制"
                    className={`w-4 h-4 rounded-md border flex items-center justify-center shrink-0 cursor-pointer transition ${
                      checked
                        ? "bg-[var(--mint-accent)] border-[var(--mint-accent)] text-white"
                        : "border-[var(--border-subtle)] bg-[var(--surface-subtle)] hover:border-[var(--mint-accent)]"
                    }`}
                  >
                    {checked && <Check className="w-2.5 h-2.5" strokeWidth={3} />}
                  </button>

                  <div
                    className="w-10 h-10 rounded-lg overflow-hidden flex items-center justify-center shrink-0"
                    style={{ backgroundColor: meta.bg }}
                  >
                    {isImg && thumbCache[item.file_path] ? (
                      <img
                        src={thumbCache[item.file_path]}
                        alt={item.file_name}
                        draggable={false}
                        className="w-full h-full object-cover pointer-events-none"
                      />
                    ) : (
                      <Icon className="w-5 h-5" style={{ color: meta.color }} />
                    )}
                  </div>

                  <div className="flex-1 min-w-0">
                    <div
                      className="text-xs font-semibold text-[var(--ink-primary)] truncate"
                      title={item.file_name}
                    >
                      {item.file_name}
                    </div>
                    <div className="flex items-center gap-1.5 mt-0.5 text-[10.5px] text-[var(--ink-muted)] num-display">
                      <span className="text-[var(--lilac-meta)] font-medium">{meta.label}</span>
                      <span>·</span>
                      <span>{item.is_dir ? "目录" : formatBytes(item.file_size)}</span>
                      {!item.exists && <span className="text-rose-500">· 已移动</span>}
                    </div>
                  </div>

                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      disabled={!item.exists}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleCopyFiles([item.file_path], `「${item.file_name}」`);
                      }}
                      className="icon-ghost-btn hover:!text-[var(--mint-ink)]"
                      title="复制文件 (Ctrl+V 直接发送)"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        void api.revealInExplorer(item.file_path);
                      }}
                      className="icon-ghost-btn hover:!text-[var(--lilac-meta)]"
                      title="在资源管理器中定位"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleRemove(item.id);
                      }}
                      className="icon-ghost-btn hover:!text-rose-500 hover:!bg-rose-500/12"
                      title="移出暂存架"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {totalSize > 0 && (
        <footer className="flex items-center justify-between text-[10.5px] text-[var(--ink-muted)] px-1 shrink-0 num-display">
          <span>按住任意行可直接拖出到其他应用</span>
          <span>共 {formatBytes(totalSize)}</span>
        </footer>
      )}

      {/* 拖入极简高亮覆盖层 */}
      <AnimatePresence>
        {isDragOver && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="pointer-events-none absolute inset-3 rounded-2xl border-2 border-dashed border-[var(--mint-accent)] bg-[var(--mint-soft)] flex items-center justify-center backdrop-blur-xs z-20"
          >
            <div className="flex items-center gap-2 px-4 py-2 rounded-full preview-popover">
              <Sparkles className="w-4 h-4 text-[var(--lilac-meta)]" />
              <span className="text-xs font-semibold text-[var(--ink-primary)]">
                松开鼠标，立即存入 MintLilac 暂存架
              </span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
