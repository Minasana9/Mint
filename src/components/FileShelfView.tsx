import { getCurrentWebview } from "@tauri-apps/api/webview";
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
  if (item.is_dir) return { icon: Folder, color: "#FBBF24", label: "文件夹" };
  const ext = item.ext.toLowerCase();
  if (IMAGE_EXTS.has(ext)) return { icon: FileImage, color: "#6EE7B7", label: ext.toUpperCase() };
  if (VIDEO_EXTS.has(ext)) return { icon: FileVideo, color: "#C4B5FD", label: ext.toUpperCase() };
  if (AUDIO_EXTS.has(ext)) return { icon: FileAudio, color: "#38BDF8", label: ext.toUpperCase() };
  if (ARCHIVE_EXTS.has(ext)) return { icon: FileArchive, color: "#FB923C", label: ext.toUpperCase() };
  if (CODE_EXTS.has(ext)) return { icon: FileCode2, color: "#818CF8", label: ext.toUpperCase() };
  if (SHEET_EXTS.has(ext)) return { icon: FileSpreadsheet, color: "#34D399", label: ext.toUpperCase() };
  return { icon: FileText, color: "#94A3B8", label: ext ? ext.toUpperCase() : "文件" };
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
  const batchLabel = selectedItems.length > 0 ? `选中的 ${selectedItems.length} 个文件` : `全部 ${allValidPaths.length} 个文件`;

  return (
    <div className="relative flex flex-col h-full p-4 gap-3 animate-fade-in overflow-hidden">
      {/* 顶部工具条 */}
      <div className="flex items-center justify-between gap-2 flex-wrap shrink-0">
        <div className="flex items-center gap-2">
          <button
            onClick={() => void api.openShelfDrawer().catch((err) => onToast(String(err)))}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs mint-lilac-btn cursor-pointer shadow-sm shadow-emerald-400/20"
            title="弹出独立置顶悬浮小抽屉，像 Yoink / Dropover 一样随手拖入拖出"
          >
            <PanelRightOpen className="w-3.5 h-3.5" />
            <span>弹出悬浮抽屉 ({drawerHotkey || "Alt+D"})</span>
          </button>

          {allValidPaths.length > 0 && (
            <>
              <div
                onMouseDown={(e) => beginDragDetection(e, batchPaths)}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs bg-violet-500/20 hover:bg-violet-500/30 border border-violet-300/40 text-violet-200 font-medium cursor-grab active:cursor-grabbing select-none"
                title="按住直接往微信、剪映、浏览器上传框或文件夹里拖出"
              >
                <GripVertical className="w-3.5 h-3.5" />
                <span>按住拖出{selectedItems.length > 0 ? `选中 (${selectedItems.length})` : "全部"}</span>
              </div>

              <button
                onClick={() => void handleCopyFiles(batchPaths, batchLabel)}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-slate-200 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>复制{selectedItems.length > 0 ? `选中 (${selectedItems.length})` : "全部"}</span>
              </button>
            </>
          )}
        </div>

        <div className="flex items-center gap-2.5">
          <span className="text-[11px] text-slate-400">
            共 {items.length} 项{totalSize > 0 ? ` · ${formatBytes(totalSize)}` : ""}
          </span>
          {items.length > 0 && (
            <button
              onClick={() => void handleClearAll()}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs bg-white/[0.04] hover:bg-rose-500/15 border border-white/[0.08] hover:border-rose-400/35 text-slate-300 hover:text-rose-200 transition cursor-pointer"
            >
              <Eraser className="w-3.5 h-3.5" />
              <span>清空</span>
            </button>
          )}
        </div>
      </div>

      {/* 主暂存区域（支持拖入 + 卡片拖拽拖出） */}
      <div
        className={`flex-1 min-h-0 rounded-2xl border-2 border-dashed transition-all overflow-y-auto p-3 ${
          isDragOver
            ? "border-emerald-300 bg-emerald-400/10 shadow-inner"
            : "border-white/[0.1] bg-white/[0.02]"
        }`}
      >
        {items.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center gap-3 text-slate-400 px-6">
            <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-emerald-400/15 to-violet-400/20 border border-white/10 flex items-center justify-center">
              <Inbox className="w-7 h-7 text-emerald-300/80" />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-medium text-slate-200">
                把任意文件、图片、视频或文件夹拖到这里暂存
              </p>
              <p className="text-xs text-slate-400 max-w-md leading-relaxed">
                暂存后可直接按住卡片<span className="text-emerald-300">拖出到微信、剪映、浏览器上传框</span>，或点击「弹出悬浮抽屉」常驻桌面边缘随时收发文件。
              </p>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-2 md:grid-cols-3 gap-2.5">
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
                  className={`group glass-card rounded-xl p-2.5 flex flex-col justify-between gap-2 select-none ${
                    item.exists ? "cursor-grab active:cursor-grabbing" : "opacity-55"
                  } ${checked ? "border-emerald-300/55 bg-emerald-400/10" : ""}`}
                >
                  {/* 顶行：多选圆圈 + 缩略图/类型图标 + 删除 */}
                  <div className="flex items-start gap-2.5">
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
                      className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 cursor-pointer transition ${
                        checked
                          ? "bg-emerald-400 border-emerald-300 text-slate-950"
                          : "border-white/20 bg-black/25 hover:border-emerald-300/60"
                      }`}
                    >
                      {checked && <Check className="w-3 h-3" strokeWidth={3} />}
                    </button>

                    <div className="w-12 h-12 rounded-lg bg-black/35 border border-white/[0.08] overflow-hidden flex items-center justify-center shrink-0">
                      {isImg && thumbCache[item.file_path] ? (
                        <img
                          src={thumbCache[item.file_path]}
                          alt={item.file_name}
                          draggable={false}
                          className="w-full h-full object-cover pointer-events-none"
                        />
                      ) : (
                        <Icon className="w-6 h-6" style={{ color: meta.color }} />
                      )}
                    </div>

                    <div className="flex-1 min-w-0">
                      <div
                        className="text-xs font-medium text-slate-100 truncate"
                        title={item.file_name}
                      >
                        {item.file_name}
                      </div>
                      <div className="flex items-center gap-1.5 mt-1 text-[10px]">
                        <span
                          className="px-1.5 py-0.2 rounded"
                          style={{ backgroundColor: `${meta.color}20`, color: meta.color }}
                        >
                          {meta.label}
                        </span>
                        <span className="text-slate-400">
                          {item.is_dir ? "目录" : formatBytes(item.file_size)}
                        </span>
                        {!item.exists && (
                          <span className="text-rose-400">文件已移动/删除</span>
                        )}
                      </div>
                    </div>

                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleRemove(item.id);
                      }}
                      title="移出暂存架"
                      className="p-1 rounded-md text-slate-500 hover:text-rose-300 hover:bg-rose-500/15 cursor-pointer shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* 底行：拖拽提示 + 复制文件 + 资源管理器定位 */}
                  <div className="flex items-center justify-between gap-1 pt-1.5 border-t border-white/[0.06]">
                    <span className="flex items-center gap-1 text-[10px] text-slate-500">
                      <GripVertical className="w-3 h-3" />
                      <span>按住拖出</span>
                    </span>

                    <div className="flex items-center gap-1">
                      <button
                        disabled={!item.exists}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleCopyFiles([item.file_path], `「${item.file_name}」`);
                        }}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] bg-white/[0.06] hover:bg-emerald-400/20 text-slate-200 hover:text-emerald-200 cursor-pointer disabled:opacity-35"
                        title="复制文件到系统剪贴板（Ctrl+V 直接发文件）"
                      >
                        <Copy className="w-3 h-3" />
                        <span>复制</span>
                      </button>

                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          void api.revealInExplorer(item.file_path);
                        }}
                        className="p-1 rounded-md bg-white/[0.05] hover:bg-white/15 text-slate-400 hover:text-slate-100 cursor-pointer"
                        title="在资源管理器中定位"
                      >
                        <FolderOpen className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 拖入高亮覆盖层 */}
      {isDragOver && (
        <div className="pointer-events-none absolute inset-4 rounded-2xl bg-emerald-400/12 border-2 border-emerald-300 flex items-center justify-center backdrop-blur-[2px]">
          <div className="px-5 py-3 rounded-xl bg-slate-950/90 border border-emerald-300/50 text-sm font-semibold text-emerald-200 shadow-2xl">
            松开鼠标，立即存入 MintLilac 文件暂存架
          </div>
        </div>
      )}
    </div>
  );
}
