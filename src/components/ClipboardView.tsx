import { getCurrentWindow } from "@tauri-apps/api/window";
import { AnimatePresence, motion } from "framer-motion";
import {
  Check,
  Code2,
  Copy,
  Eraser,
  Eye,
  EyeOff,
  FileText,
  Folder,
  FolderOpen,
  Globe,
  Image as ImageIcon,
  Layers,
  Maximize2,
  Pin,
  Plus,
  Search,
  Sparkles,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../lib/api";
import {
  formatRelativeTime,
  getPinnableImagePath,
  highlightCodeHtml,
  looksLikeCode,
  maskSensitive,
} from "../lib/format";
import type { AppSettings, ClipboardItem, TagItem } from "../types";

const TAG_COLORS = [
  "#10B981",
  "#8B7CF6",
  "#38BDF8",
  "#F59E0B",
  "#F43F5E",
  "#F97316",
  "#14B8A6",
  "#6366F1",
];

interface ClipboardViewProps {
  settings: AppSettings;
  refreshToken: number;
  summonToken: number;
  onToast: (msg: string) => void;
}

export function ClipboardView({
  settings,
  refreshToken,
  summonToken,
  onToast,
}: ClipboardViewProps) {
  const [items, setItems] = useState<ClipboardItem[]>([]);
  const [tags, setTags] = useState<TagItem[]>([]);
  const [search, setSearch] = useState("");
  const [contentType, setContentType] = useState("all");
  const [selectedTagId, setSelectedTagId] = useState<number | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);

  const [previewOpen, setPreviewOpen] = useState(false);
  const [revealedIds, setRevealedIds] = useState<Set<number>>(new Set());
  const [renderRichHtml, setRenderRichHtml] = useState(false);
  const [imgCache, setImgCache] = useState<Record<string, string>>({});
  const [imgDims, setImgDims] = useState<Record<string, { w: number; h: number }>>({});

  const [tagMenuOpen, setTagMenuOpen] = useState(false);
  const [newTagOpen, setNewTagOpen] = useState(false);
  const [newTagName, setNewTagName] = useState("");
  const [newTagColor, setNewTagColor] = useState(TAG_COLORS[0]);

  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const loadData = useCallback(async () => {
    try {
      const pinnedOnly = contentType === "pinned";
      const [fetchedItems, fetchedTags] = await Promise.all([
        api.listClipboardItems({
          search,
          contentType: pinnedOnly ? "all" : contentType,
          tagId: selectedTagId,
          pinnedOnly,
          limit: 260,
        }),
        api.listTags(),
      ]);
      setItems(fetchedItems);
      setTags(fetchedTags);
      setSelectedId((prev) => {
        if (prev && fetchedItems.some((it) => it.id === prev)) return prev;
        return fetchedItems[0]?.id ?? null;
      });
    } catch (err) {
      onToast(`加载剪贴板失败: ${String(err)}`);
    }
  }, [search, contentType, selectedTagId, onToast]);

  useEffect(() => {
    void loadData();
  }, [loadData, refreshToken]);

  useEffect(() => {
    setRevealedIds(new Set());
    setPreviewOpen(false);
    searchRef.current?.focus();
    searchRef.current?.select();
  }, [summonToken]);

  const selectedItem = useMemo(
    () => items.find((it) => it.id === selectedId) ?? items[0] ?? null,
    [items, selectedId],
  );

  useEffect(() => {
    setTagMenuOpen(false);
  }, [selectedItem?.id, previewOpen]);

  // 按需加载可见图片的 DataURL
  useEffect(() => {
    const missingPaths = new Set<string>();
    for (const it of items.slice(0, 40)) {
      const p = getPinnableImagePath(it);
      if (p && !imgCache[p]) missingPaths.add(p);
    }
    if (selectedItem) {
      const p = getPinnableImagePath(selectedItem);
      if (p && !imgCache[p]) missingPaths.add(p);
    }
    if (missingPaths.size === 0) return;

    let cancelled = false;
    (async () => {
      const entries: [string, string][] = [];
      for (const p of missingPaths) {
        try {
          const dataUrl = await api.readImageDataUrl(p);
          entries.push([p, dataUrl]);
        } catch {
          // ignore
        }
      }
      if (!cancelled && entries.length > 0) {
        setImgCache((prev) => {
          const next = { ...prev };
          for (const [k, v] of entries) next[k] = v;
          return next;
        });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [items, selectedItem, imgCache]);

  const handlePaste = useCallback(
    async (item: ClipboardItem | null, plainTextOnly = false) => {
      if (!item) return;
      setPreviewOpen(false);
      try {
        await api.pasteClipboardItem(item.id, plainTextOnly, true);
      } catch (err) {
        onToast(`粘贴失败: ${String(err)}`);
      }
    },
    [onToast],
  );

  const handleCopyOnly = useCallback(
    async (item: ClipboardItem | null) => {
      if (!item) return;
      try {
        await api.copyClipboardItem(item.id, false);
        onToast("已复制到剪贴板");
      } catch (err) {
        onToast(`复制失败: ${String(err)}`);
      }
    },
    [onToast],
  );

  const handleTogglePin = useCallback(
    async (item: ClipboardItem | null) => {
      if (!item) return;
      try {
        const pinned = await api.togglePinItem(item.id);
        await loadData();
        onToast(pinned ? "已置顶保护" : "已取消置顶");
      } catch (err) {
        onToast(String(err));
      }
    },
    [loadData, onToast],
  );

  const handleDelete = useCallback(
    async (item: ClipboardItem | null) => {
      if (!item) return;
      if (item.is_pinned) {
        onToast("置顶记录受保护，请先取消置顶后再删除");
        return;
      }
      try {
        const ok = await api.deleteClipboardItem(item.id);
        if (ok) {
          setPreviewOpen(false);
          await loadData();
        }
      } catch (err) {
        onToast(String(err));
      }
    },
    [loadData, onToast],
  );

  const handlePinToDesktop = useCallback(
    async (item: ClipboardItem | null) => {
      if (!item) return;
      try {
        await api.openPinWindow(item.id);
      } catch (err) {
        onToast(`桌面贴图失败: ${String(err)}`);
      }
    },
    [onToast],
  );

  const handleCreateTag = async () => {
    const clean = newTagName.trim();
    if (!clean) return;
    try {
      await api.createTag(clean, newTagColor);
      setNewTagName("");
      setNewTagOpen(false);
      await loadData();
      onToast(`已创建标签「${clean}」`);
    } catch (err) {
      onToast(String(err));
    }
  };

  const handleToggleTagOnItem = async (itemId: number, tagId: number) => {
    try {
      await api.toggleItemTag(itemId, tagId);
      await loadData();
    } catch (err) {
      onToast(String(err));
    }
  };

  const handleClearUnpinned = async () => {
    try {
      const removed = await api.clearUnpinnedItems();
      setPreviewOpen(false);
      await loadData();
      onToast(`已清理 ${removed} 条非置顶记录`);
    } catch (err) {
      onToast(String(err));
    }
  };

  // 全键盘流：↑↓ 选择、Space 按需浮层预览、Enter 粘贴、Esc 关闭预览/隐藏窗口
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (newTagOpen) {
        if (e.key === "Escape") {
          setNewTagOpen(false);
          e.preventDefault();
        }
        return;
      }

      if (e.key === "Escape") {
        e.preventDefault();
        if (previewOpen) {
          setPreviewOpen(false);
        } else if (search) {
          setSearch("");
        } else {
          void getCurrentWindow().hide();
        }
        return;
      }

      // Space 键：按需弹出 / 关闭毛玻璃浮层预览
      if (e.key === " " || e.code === "Space") {
        const activeEl = document.activeElement;
        const typingInSearch = activeEl === searchRef.current && search.length > 0;
        if (previewOpen) {
          e.preventDefault();
          setPreviewOpen(false);
          return;
        }
        if (!typingInSearch && selectedItem) {
          e.preventDefault();
          setPreviewOpen(true);
          return;
        }
      }

      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        if (items.length === 0) return;
        e.preventDefault();
        const curIdx = Math.max(
          0,
          items.findIndex((i) => i.id === selectedItem?.id),
        );
        const nextIdx =
          e.key === "ArrowDown"
            ? Math.min(items.length - 1, curIdx + 1)
            : Math.max(0, curIdx - 1);
        setSelectedId(items[nextIdx].id);
        const el = listRef.current?.querySelector(`[data-item-id="${items[nextIdx].id}"]`);
        el?.scrollIntoView({ block: "nearest" });
        return;
      }

      if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        if (document.activeElement instanceof HTMLButtonElement) {
          document.activeElement.blur();
        }
        if (e.shiftKey) {
          void handleCopyOnly(selectedItem);
        } else {
          void handlePaste(selectedItem, false);
        }
        return;
      }

      if (e.altKey && e.shiftKey && e.key.toLowerCase() === "v") {
        e.preventDefault();
        void handlePaste(selectedItem, true);
        return;
      }

      if (e.ctrlKey && e.key.toLowerCase() === "p") {
        e.preventDefault();
        void handleTogglePin(selectedItem);
        return;
      }

      if (e.key === "Delete") {
        const activeEl = document.activeElement;
        if (activeEl === searchRef.current && search.length > 0) return;
        e.preventDefault();
        void handleDelete(selectedItem);
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [
    items,
    selectedItem,
    search,
    newTagOpen,
    previewOpen,
    handlePaste,
    handleCopyOnly,
    handleTogglePin,
    handleDelete,
  ]);

  const selectedImgPath = selectedItem ? getPinnableImagePath(selectedItem) : null;
  const isSelectedLocked = Boolean(
    selectedItem &&
      selectedItem.is_sensitive &&
      settings.mask_sensitive &&
      !revealedIds.has(selectedItem.id),
  );

  const typeFilters = [
    { id: "all", label: "全部" },
    { id: "text", label: "文本" },
    { id: "html", label: "富文本" },
    { id: "image", label: "图片" },
    { id: "file", label: "文件" },
    { id: "pinned", label: "置顶" },
  ];

  const getBadgeIcon = (item: ClipboardItem, imgPath: string | null) => {
    if (imgPath) return ImageIcon;
    if (item.content_type === "html") return Globe;
    if (item.content_type === "file") return Folder;
    if (looksLikeCode(item.content_text)) return Code2;
    return FileText;
  };

  const looksLikeUrl = (text: string) => /^https?:\/\/\S+$/i.test(text.trim());

  return (
    <div className="relative flex flex-col h-full px-3 pb-2.5 pt-1 gap-2 overflow-hidden">
      {/* 顶部悬浮毛玻璃搜索胶囊（聚焦时亮起丁香紫边框与外发光） */}
      <div className="flex items-center gap-1.5 shrink-0">
        <div className="relative flex-1 search-glass rounded-full flex items-center">
          <Search className="w-3.5 h-3.5 text-[var(--ink-muted)] ml-3 shrink-0 pointer-events-none" />
          <input
            ref={searchRef}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索剪贴板、代码、链接或来源…"
            className="w-full h-[34px] px-2 pr-7 bg-transparent text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none"
          />
          {search && (
            <button
              onClick={() => setSearch("")}
              className="absolute right-2.5 text-[var(--ink-muted)] hover:text-[var(--ink-primary)] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <motion.button
          whileTap={{ scale: 0.97 }}
          onClick={handleClearUnpinned}
          className="w-[34px] h-[34px] rounded-full hover:bg-rose-500/12 flex items-center justify-center text-[var(--ink-muted)] hover:text-rose-500 transition cursor-pointer shrink-0"
          title="清空所有未置顶记录（置顶项会完整保留）"
        >
          <Eraser className="w-3.5 h-3.5" />
        </motion.button>
      </div>

      {/* 无边框轻巧筛选条：layoutId="filter-pill" 丁香紫弹性滑动胶囊 */}
      <div className="flex items-center gap-0.5 flex-wrap shrink-0 px-0.5">
        {typeFilters.map((f) => {
          const active = contentType === f.id;
          return (
            <motion.button
              key={f.id}
              whileTap={{ scale: 0.97 }}
              onClick={() => setContentType(f.id)}
              className={`relative px-2.5 py-0.5 rounded-full text-[11px] font-medium transition-colors duration-200 cursor-pointer z-10 ${
                active
                  ? "text-[var(--lilac-filter-ink)] font-semibold"
                  : "text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
              }`}
            >
              {active && (
                <motion.div
                  layoutId="filter-pill"
                  transition={{ type: "spring", stiffness: 380, damping: 30 }}
                  className="absolute inset-0 rounded-full bg-[var(--lilac-filter-bg)] -z-10"
                />
              )}
              {f.label}
            </motion.button>
          );
        })}

        {tags.length > 0 && (
          <span className="w-px h-3 bg-[var(--border-subtle)] mx-0.5" />
        )}

        {tags.map((tag) => {
          const active = selectedTagId === tag.id;
          return (
            <button
              key={tag.id}
              onClick={() => setSelectedTagId(active ? null : tag.id)}
              className={`flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${
                active
                  ? "bg-[var(--lilac-soft)] text-[var(--lilac-ink)] font-semibold"
                  : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
              }`}
            >
              <span
                className="w-1.5 h-1.5 rounded-full shrink-0"
                style={{ backgroundColor: tag.color }}
              />
              <span>{tag.name}</span>
            </button>
          );
        })}

        <div className="relative">
          <button
            onClick={() => setNewTagOpen((v) => !v)}
            className="flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[11px] text-[var(--ink-muted)] hover:text-[var(--ink-primary)] cursor-pointer"
            title="新建标签"
          >
            <Plus className="w-3 h-3" />
          </button>

          <AnimatePresence>
            {newTagOpen && (
              <motion.div
                initial={{ opacity: 0, y: 4, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 4, scale: 0.96 }}
                transition={{ type: "spring", stiffness: 320, damping: 28 }}
                className="absolute right-0 top-7 z-40 w-52 p-3 rounded-2xl preview-popover space-y-2.5"
              >
                <div className="text-xs font-semibold text-[var(--ink-primary)]">新建标签</div>
                <input
                  autoFocus
                  value={newTagName}
                  onChange={(e) => setNewTagName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void handleCreateTag();
                  }}
                  placeholder="输入标签名称…"
                  maxLength={14}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--surface-subtle)] text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--mint-accent)]"
                />
                <div className="flex items-center gap-1.5">
                  {TAG_COLORS.map((c) => (
                    <button
                      key={c}
                      onClick={() => setNewTagColor(c)}
                      className="w-4 h-4 rounded-full cursor-pointer transition-transform hover:scale-110"
                      style={{
                        backgroundColor: c,
                        boxShadow: newTagColor === c ? `0 0 0 2px var(--surface-card), 0 0 0 3.5px ${c}` : "none",
                      }}
                    />
                  ))}
                </div>
                <div className="flex justify-end gap-1.5 pt-0.5">
                  <button
                    onClick={() => setNewTagOpen(false)}
                    className="px-2 py-1 rounded-md text-xs text-[var(--ink-secondary)] cursor-pointer"
                  >
                    取消
                  </button>
                  <motion.button
                    whileTap={{ scale: 0.96 }}
                    onClick={() => void handleCreateTag()}
                    className="px-3 py-1 rounded-full text-xs misa-btn cursor-pointer"
                  >
                    创建
                  </motion.button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* 单栏紧凑高密度列表（无入场延迟动画，保证 Alt+V / ↑↓ / Enter 零延迟爽快感） */}
      <div
        ref={listRef}
        className="flex-1 min-h-0 overflow-y-auto pr-0.5 space-y-1"
      >
        {items.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-[var(--ink-muted)] text-xs gap-2">
            <Layers className="w-6 h-6 opacity-45" />
            <span>复制任意内容，即刻轻盈收录</span>
          </div>
        ) : (
          items.map((item) => {
            const selected = selectedItem?.id === item.id;
            const imgPath = getPinnableImagePath(item);
            const BadgeIcon = getBadgeIcon(item, imgPath);
            const masked =
              item.is_sensitive && settings.mask_sensitive && !revealedIds.has(item.id);
            const snippet = masked
              ? maskSensitive(item.content_text)
              : item.content_text.replace(/\s+/g, " ").trim() || "(空内容)";
            const dims = imgPath ? imgDims[imgPath] : undefined;

            return (
              <div
                key={item.id}
                data-item-id={item.id}
                onClick={() => setSelectedId(item.id)}
                onDoubleClick={() => void handlePaste(item, false)}
                className={`group relative px-3 py-2.5 rounded-[10px] cursor-pointer transition-colors ${
                  selected
                    ? "bg-[var(--surface-selected)]"
                    : "bg-transparent hover:bg-[var(--surface-hover)]"
                }`}
              >
                {/* 选中态左侧柔和薄荷竖条 */}
                {selected && (
                  <span className="absolute left-0 top-2 bottom-2 w-[3px] rounded-full bg-[var(--mint-accent)]" />
                )}

                <div className="flex items-start gap-2.5">
                  {/* 内容区：图片显示清晰缩略图与尺寸，文本/链接最多 2 行截断 */}
                  <div className="flex-1 min-w-0">
                    {imgPath ? (
                      <div className="flex items-center gap-2.5">
                        <div className="w-14 h-10 rounded-lg bg-[var(--surface-subtle)] overflow-hidden flex items-center justify-center shrink-0">
                          {imgCache[imgPath] ? (
                            <img
                              src={imgCache[imgPath]}
                              alt=""
                              onLoad={(e) => {
                                const img = e.currentTarget;
                                if (!imgDims[imgPath] && img.naturalWidth > 0) {
                                  setImgDims((prev) => ({
                                    ...prev,
                                    [imgPath]: { w: img.naturalWidth, h: img.naturalHeight },
                                  }));
                                }
                              }}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <ImageIcon className="w-4 h-4 text-[var(--ink-muted)]" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-[12.5px] font-medium text-[var(--ink-primary)] truncate">
                            {item.content_text.split("\n")[0] || "图片记录"}
                          </div>
                          {dims && (
                            <div className="text-[10.5px] font-medium text-[var(--lilac-meta)] num-display mt-0.5">
                              {dims.w} × {dims.h} px
                            </div>
                          )}
                        </div>
                      </div>
                    ) : (
                      <p
                        className={`text-[12.5px] leading-[1.45] line-clamp-2 break-all ${
                          masked
                            ? "code-mono text-[var(--ink-muted)]"
                            : "text-[var(--ink-primary)] font-medium"
                        }`}
                      >
                        {snippet}
                      </p>
                    )}

                    {/* 底部紧凑元信息行：来源图标 + 来源软件 · 时间 + 丁香紫标签/置顶徽记 */}
                    <div className="flex items-center justify-between gap-2 mt-1.5 text-[10.5px] text-[var(--ink-muted)]">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <BadgeIcon
                          className={`w-3 h-3 shrink-0 ${
                            selected ? "text-[var(--mint-ink)]" : "text-[var(--ink-muted)]"
                          }`}
                          strokeWidth={2}
                        />
                        <span className="truncate">{item.source_app || "系统剪贴板"}</span>
                        <span>·</span>
                        <span className="shrink-0 num-display">
                          {formatRelativeTime(item.updated_at)}
                        </span>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {item.tags.slice(0, 2).map((t) => (
                          <span
                            key={t.id}
                            className="inline-flex items-center gap-1 px-1.5 py-[1px] rounded-full bg-[var(--lilac-soft)] text-[var(--lilac-ink)] text-[9.5px] font-medium"
                          >
                            <span
                              className="w-1 h-1 rounded-full"
                              style={{ backgroundColor: t.color }}
                            />
                            {t.name}
                          </span>
                        ))}
                        {item.is_pinned && (
                          <Pin className="w-2.5 h-2.5 text-[var(--lilac-accent)]" strokeWidth={2.3} />
                        )}
                      </div>
                    </div>
                  </div>

                  {/* 右侧按需预览小图标（悬停或选中时浮现，丁香紫点缀） */}
                  <motion.button
                    whileTap={{ scale: 0.97 }}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedId(item.id);
                      setPreviewOpen(true);
                    }}
                    title="预览详情 (Space)"
                    className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 transition cursor-pointer ${
                      selected
                        ? "opacity-95 text-[var(--lilac-accent)] hover:text-[var(--lilac-meta)] hover:bg-[var(--lilac-soft)]"
                        : "opacity-0 group-hover:opacity-90 text-[var(--ink-muted)] hover:text-[var(--lilac-meta)] hover:bg-[var(--lilac-soft)]"
                    }`}
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                  </motion.button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* 底部极简快捷键提示 */}
      <footer className="flex items-center justify-between text-[10.5px] text-[var(--ink-muted)] px-1 pt-1 shrink-0">
        <span>↑↓ 选择 · Space 预览 · Enter 粘贴</span>
        <span className="num-display">共 {items.length} 条</span>
      </footer>

      {/* 按需毛玻璃浮层预览 Modal（Space / 点击预览图标触发，Esc / Space 关闭） */}
      <AnimatePresence>
        {previewOpen && selectedItem && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.14 }}
            onClick={() => setPreviewOpen(false)}
            className="absolute inset-0 z-40 bg-black/20 backdrop-blur-[3px] flex items-center justify-center p-3"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 8 }}
              transition={{ type: "spring", stiffness: 320, damping: 28 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-h-[86%] rounded-2xl preview-popover flex flex-col overflow-hidden"
            >
              {/* 浮层顶栏：主操作「粘贴」+ 无边框纯图标次要操作 */}
              <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-[var(--border-subtle)] shrink-0">
                <motion.button
                  whileTap={{ scale: 0.96 }}
                  onClick={() => void handlePaste(selectedItem, false)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs misa-btn cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>粘贴 (Enter)</span>
                </motion.button>

                <div className="flex items-center gap-0.5">
                  <motion.button
                    whileTap={{ scale: 0.96 }}
                    onClick={() => void handleCopyOnly(selectedItem)}
                    title="仅复制 (Shift+Enter)"
                    className="icon-ghost-btn"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </motion.button>

                  <motion.button
                    whileTap={{ scale: 0.96 }}
                    onClick={() => void handlePaste(selectedItem, true)}
                    title="纯文本粘贴 (Alt+Shift+V)"
                    className="icon-ghost-btn"
                  >
                    <FileText className="w-3.5 h-3.5" />
                  </motion.button>

                  <motion.button
                    whileTap={{ scale: 0.96 }}
                    onClick={() => void handleTogglePin(selectedItem)}
                    title={selectedItem.is_pinned ? "取消置顶 (Ctrl+P)" : "置顶保护 (Ctrl+P)"}
                    className={`icon-ghost-btn ${
                      selectedItem.is_pinned
                        ? "!text-[var(--lilac-ink)] !bg-[var(--lilac-soft)]"
                        : ""
                    }`}
                  >
                    <Pin className="w-3.5 h-3.5" />
                  </motion.button>

                  <div className="relative">
                    <motion.button
                      whileTap={{ scale: 0.96 }}
                      onClick={() => setTagMenuOpen((v) => !v)}
                      title="管理标签"
                      className={`icon-ghost-btn ${
                        selectedItem.tags.length > 0 ? "!text-[var(--lilac-ink)]" : ""
                      }`}
                    >
                      <Tag className="w-3.5 h-3.5" />
                    </motion.button>
                    <AnimatePresence>
                      {tagMenuOpen && (
                        <motion.div
                          initial={{ opacity: 0, y: 4, scale: 0.96 }}
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          exit={{ opacity: 0, y: 3, scale: 0.96 }}
                          transition={{ type: "spring", stiffness: 320, damping: 28 }}
                          className="absolute right-0 top-8 z-50 w-40 p-1.5 rounded-xl preview-popover space-y-0.5"
                        >
                          {tags.map((t) => {
                            const has = selectedItem.tags.some((st) => st.id === t.id);
                            return (
                              <button
                                key={t.id}
                                onClick={() => void handleToggleTagOnItem(selectedItem.id, t.id)}
                                className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium text-[var(--ink-primary)] hover:bg-[var(--surface-subtle)] cursor-pointer"
                              >
                                <span className="flex items-center gap-2">
                                  <span
                                    className="w-2 h-2 rounded-full"
                                    style={{ backgroundColor: t.color }}
                                  />
                                  {t.name}
                                </span>
                                {has && <Check className="w-3.5 h-3.5 text-[var(--mint-accent)]" />}
                              </button>
                            );
                          })}
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>

                  {selectedImgPath && (
                    <motion.button
                      whileTap={{ scale: 0.96 }}
                      onClick={() => void handlePinToDesktop(selectedItem)}
                      title="钉在桌面（滚轮缩放 · Shift+滚轮透明度）"
                      className="icon-ghost-btn hover:!text-[var(--mint-ink)] hover:!bg-[var(--mint-soft)]"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                    </motion.button>
                  )}

                  {selectedItem.is_sensitive && settings.mask_sensitive && (
                    <motion.button
                      whileTap={{ scale: 0.96 }}
                      onClick={() =>
                        setRevealedIds((prev) => {
                          const next = new Set(prev);
                          if (next.has(selectedItem.id)) next.delete(selectedItem.id);
                          else next.add(selectedItem.id);
                          return next;
                        })
                      }
                      title={isSelectedLocked ? "显示明文" : "隐藏密钥"}
                      className="icon-ghost-btn"
                    >
                      {isSelectedLocked ? (
                        <Eye className="w-3.5 h-3.5" />
                      ) : (
                        <EyeOff className="w-3.5 h-3.5" />
                      )}
                    </motion.button>
                  )}

                  {selectedItem.content_type === "html" && selectedItem.html_content && (
                    <motion.button
                      whileTap={{ scale: 0.96 }}
                      onClick={() => setRenderRichHtml((v) => !v)}
                      title={renderRichHtml ? "切换纯文本" : "切换富文本"}
                      className={`icon-ghost-btn ${
                        renderRichHtml ? "!text-[var(--mint-ink)] !bg-[var(--mint-soft)]" : ""
                      }`}
                    >
                      <Globe className="w-3.5 h-3.5" />
                    </motion.button>
                  )}

                  <motion.button
                    whileTap={{ scale: 0.96 }}
                    onClick={() => void handleDelete(selectedItem)}
                    disabled={selectedItem.is_pinned}
                    title={selectedItem.is_pinned ? "置顶记录受保护" : "删除 (Delete)"}
                    className="icon-ghost-btn hover:!text-rose-500 hover:!bg-rose-500/12"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </motion.button>

                  <motion.button
                    whileTap={{ scale: 0.96 }}
                    onClick={() => setPreviewOpen(false)}
                    title="关闭预览 (Space / Esc)"
                    className="icon-ghost-btn"
                  >
                    <X className="w-3.5 h-3.5" />
                  </motion.button>
                </div>
              </div>

              {/* 浮层完整内容区 */}
              <div className="flex-1 min-h-[160px] overflow-auto p-4 select-text">
                {isSelectedLocked ? (
                  <div
                    onClick={() =>
                      setRevealedIds((prev) => new Set(prev).add(selectedItem.id))
                    }
                    className="min-h-[160px] rounded-xl privacy-film flex flex-col items-center justify-center gap-2.5 text-center cursor-pointer p-5 select-none"
                  >
                    <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[var(--surface-card)] text-xs font-medium text-[var(--ink-primary)] shadow-xs">
                      <Eye className="w-3.5 h-3.5 text-[var(--mint-accent)]" />
                      <span>点击揭开防窥膜查看明文</span>
                    </div>
                    <div className="code-mono text-xs text-[var(--ink-secondary)]">
                      {maskSensitive(selectedItem.content_text)}
                    </div>
                  </div>
                ) : selectedImgPath ? (
                  <div className="flex flex-col items-center gap-3">
                    <div className="w-full max-h-[340px] flex items-center justify-center bg-[var(--surface-subtle)] rounded-xl p-2">
                      {imgCache[selectedImgPath] ? (
                        <img
                          src={imgCache[selectedImgPath]}
                          alt="preview"
                          className="max-w-full max-h-[320px] object-contain rounded-lg"
                        />
                      ) : (
                        <span className="text-xs text-[var(--ink-muted)]">正在加载高清预览…</span>
                      )}
                    </div>
                    <div className="w-full flex items-center justify-between gap-2">
                      <span className="text-[11px] text-[var(--ink-muted)] truncate">
                        {selectedItem.content_text}
                      </span>
                      <motion.button
                        whileTap={{ scale: 0.96 }}
                        onClick={() => void handlePinToDesktop(selectedItem)}
                        className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium soft-pill-btn cursor-pointer"
                      >
                        <Pin className="w-3 h-3 text-[var(--mint-ink)]" />
                        <span>钉在桌面</span>
                      </motion.button>
                    </div>
                  </div>
                ) : selectedItem.content_type === "file" ? (
                  <div className="space-y-2">
                    {selectedItem.file_path
                      .split(/\r?\n/)
                      .filter(Boolean)
                      .map((p, idx) => (
                        <div
                          key={idx}
                          className="px-3 py-2 rounded-lg bg-[var(--surface-code)] text-xs code-mono text-[var(--ink-primary)] break-all"
                        >
                          {p}
                        </div>
                      ))}
                    <motion.button
                      whileTap={{ scale: 0.96 }}
                      onClick={() => void api.revealInExplorer(selectedItem.file_path)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium soft-pill-btn cursor-pointer"
                    >
                      <FolderOpen className="w-3.5 h-3.5 text-[var(--mint-ink)]" />
                      <span>在资源管理器中定位</span>
                    </motion.button>
                  </div>
                ) : selectedItem.content_type === "html" && renderRichHtml ? (
                  <div
                    className="prose prose-sm max-w-none text-xs text-[var(--ink-primary)]"
                    dangerouslySetInnerHTML={{ __html: selectedItem.html_content }}
                  />
                ) : looksLikeCode(selectedItem.content_text) || looksLikeUrl(selectedItem.content_text) ? (
                  <pre
                    className="code-mono text-[12px] leading-relaxed whitespace-pre-wrap break-all text-[var(--ink-primary)] bg-[var(--surface-code)] rounded-xl p-3.5"
                    dangerouslySetInnerHTML={
                      looksLikeCode(selectedItem.content_text)
                        ? { __html: highlightCodeHtml(selectedItem.content_text) }
                        : undefined
                    }
                  >
                    {looksLikeCode(selectedItem.content_text) ? undefined : selectedItem.content_text}
                  </pre>
                ) : (
                  <pre className="text-[13px] font-sans leading-relaxed whitespace-pre-wrap break-words text-[var(--ink-primary)]">
                    {selectedItem.content_text}
                  </pre>
                )}
              </div>

              {/* 浮层底部元信息 */}
              <div className="flex items-center justify-between gap-2 px-3.5 py-2 border-t border-[var(--border-subtle)] text-[10.5px] text-[var(--ink-muted)] shrink-0 num-display">
                <div className="flex items-center gap-1.5 truncate">
                  <span className="font-medium text-[var(--ink-secondary)]">
                    {selectedItem.source_app || "系统剪贴板"}
                  </span>
                  <span>·</span>
                  <span>{formatRelativeTime(selectedItem.updated_at)}</span>
                  <span>·</span>
                  <span>粘贴 {selectedItem.use_count} 次</span>
                  {selectedItem.content_type !== "image" && (
                    <>
                      <span>·</span>
                      <span>{selectedItem.content_text.length} 字符</span>
                    </>
                  )}
                </div>
                <span className="shrink-0">Space / Esc 关闭</span>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
