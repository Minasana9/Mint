import { getCurrentWindow } from "@tauri-apps/api/window";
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
  Pin,
  Plus,
  Search,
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
  "#6EE7B7",
  "#C4B5FD",
  "#38BDF8",
  "#FBBF24",
  "#FB7185",
  "#FB923C",
  "#2DD4BF",
  "#818CF8",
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

  const [revealedIds, setRevealedIds] = useState<Set<number>>(new Set());
  const [renderRichHtml, setRenderRichHtml] = useState(false);
  const [imgCache, setImgCache] = useState<Record<string, string>>({});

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
    searchRef.current?.focus();
    searchRef.current?.select();
  }, [summonToken]);

  const selectedItem = useMemo(
    () => items.find((it) => it.id === selectedId) ?? items[0] ?? null,
    [items, selectedId],
  );

  useEffect(() => {
    setTagMenuOpen(false);
  }, [selectedItem?.id]);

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
          // ignore unreadable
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
        if (ok) await loadData();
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
      await loadData();
      onToast(`已清理 ${removed} 条非置顶记录`);
    } catch (err) {
      onToast(String(err));
    }
  };

  // 全键盘导航
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (newTagOpen) {
        if (e.key === "Escape") setNewTagOpen(false);
        return;
      }

      if (e.key === "Escape") {
        if (search) {
          setSearch("");
        } else {
          void getCurrentWindow().hide();
        }
        e.preventDefault();
        return;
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

  return (
    <div className="flex flex-col h-full p-3 gap-2.5 animate-fade-in overflow-hidden">
      {/* 顶部搜索与清空按钮 */}
      <div className="flex items-center gap-2 shrink-0">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            ref={searchRef}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="实时搜索文本、代码、文件名或来源应用…"
            className="w-full pl-9 pr-8 py-2 rounded-xl bg-white/[0.05] border border-white/[0.08] text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-300/50 transition"
          />
          {search && (
            <button
              onClick={() => setSearch("")}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <button
          onClick={handleClearUnpinned}
          className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs bg-white/[0.04] border border-white/[0.08] text-slate-300 hover:text-rose-200 hover:border-rose-400/30 transition cursor-pointer"
          title="清空所有未置顶的历史记录（保留置顶项）"
        >
          <Eraser className="w-3.5 h-3.5" />
          <span>清空非置顶</span>
        </button>
      </div>

      {/* 类型与多色标签筛选栏 */}
      <div className="flex items-center gap-1.5 flex-wrap shrink-0">
        {typeFilters.map((f) => (
          <button
            key={f.id}
            onClick={() => setContentType(f.id)}
            className={`px-2.5 py-1 rounded-lg text-[11px] border transition cursor-pointer ${
              contentType === f.id
                ? "bg-emerald-400/18 border-emerald-300/45 text-emerald-200 font-medium"
                : "bg-white/[0.03] border-white/[0.06] text-slate-400 hover:text-slate-200 hover:bg-white/[0.06]"
            }`}
          >
            {f.label}
          </button>
        ))}

        <div className="w-px h-4 bg-white/10 mx-1" />

        <button
          onClick={() => setSelectedTagId(null)}
          className={`px-2.5 py-1 rounded-lg text-[11px] border transition cursor-pointer ${
            selectedTagId === null
              ? "bg-violet-400/18 border-violet-300/45 text-violet-200 font-medium"
              : "bg-white/[0.03] border-white/[0.06] text-slate-400 hover:text-slate-200"
          }`}
        >
          全部标签
        </button>

        {tags.map((tag) => {
          const active = selectedTagId === tag.id;
          return (
            <button
              key={tag.id}
              onClick={() => setSelectedTagId(active ? null : tag.id)}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] border transition cursor-pointer"
              style={{
                color: tag.color,
                borderColor: active ? tag.color : "rgba(255,255,255,0.08)",
                backgroundColor: active ? `${tag.color}22` : "rgba(255,255,255,0.03)",
              }}
            >
              <span
                className="w-1.5 h-1.5 rounded-full"
                style={{ backgroundColor: tag.color }}
              />
              <span>{tag.name}</span>
            </button>
          );
        })}

        <div className="relative">
          <button
            onClick={() => setNewTagOpen((v) => !v)}
            className="flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] bg-white/[0.03] border border-dashed border-white/15 text-slate-400 hover:text-emerald-200 hover:border-emerald-300/40 transition cursor-pointer"
          >
            <Plus className="w-3 h-3" />
            <span>标签</span>
          </button>

          {newTagOpen && (
            <div className="absolute left-0 top-8 z-30 w-60 p-3 rounded-xl bg-[#161a24] border border-white/15 shadow-2xl space-y-2.5">
              <div className="text-xs font-medium text-slate-200">新建多色标签</div>
              <input
                autoFocus
                value={newTagName}
                onChange={(e) => setNewTagName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleCreateTag();
                }}
                placeholder="输入标签名称…"
                maxLength={14}
                className="w-full px-2.5 py-1.5 rounded-lg bg-white/[0.06] border border-white/10 text-xs text-slate-100 focus:outline-none focus:border-emerald-300/50"
              />
              <div className="flex items-center gap-1.5">
                {TAG_COLORS.map((c) => (
                  <button
                    key={c}
                    onClick={() => setNewTagColor(c)}
                    className="w-5 h-5 rounded-full cursor-pointer transition-transform hover:scale-110"
                    style={{
                      backgroundColor: c,
                      boxShadow: newTagColor === c ? "0 0 0 2px #fff" : "none",
                    }}
                  />
                ))}
              </div>
              <div className="flex justify-end gap-1.5">
                <button
                  onClick={() => setNewTagOpen(false)}
                  className="px-2.5 py-1 rounded-lg text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
                >
                  取消
                </button>
                <button
                  onClick={() => void handleCreateTag()}
                  className="px-3 py-1 rounded-lg text-xs mint-lilac-btn cursor-pointer"
                >
                  创建
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 双栏主体：左侧历史列表 + 右侧详情预览 */}
      <div className="flex-1 grid grid-cols-12 gap-3 min-h-0">
        {/* 左侧列表 (5 cols) */}
        <div
          ref={listRef}
          className="col-span-5 glass-panel rounded-xl p-2 overflow-y-auto space-y-1.5"
        >
          {items.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-slate-500 text-xs gap-2">
              <Layers className="w-8 h-8 opacity-40" />
              <span>暂无剪贴板记录，复制任意内容即自动捕获</span>
            </div>
          ) : (
            items.map((item) => {
              const selected = selectedItem?.id === item.id;
              const imgPath = getPinnableImagePath(item);
              const masked =
                item.is_sensitive && settings.mask_sensitive && !revealedIds.has(item.id);
              const snippet = masked
                ? maskSensitive(item.content_text)
                : item.content_text.replace(/\s+/g, " ").trim() || "(空内容)";

              return (
                <div
                  key={item.id}
                  data-item-id={item.id}
                  onClick={() => setSelectedId(item.id)}
                  onDoubleClick={() => void handlePaste(item, false)}
                  className={`p-2.5 rounded-xl border cursor-pointer transition-all ${
                    selected
                      ? "bg-gradient-to-r from-emerald-400/14 via-teal-400/10 to-violet-400/14 border-emerald-300/45 shadow-sm"
                      : "bg-white/[0.025] border-white/[0.05] hover:bg-white/[0.055] hover:border-white/15"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5 mb-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {imgPath ? (
                        <ImageIcon className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                      ) : item.content_type === "html" ? (
                        <Globe className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                      ) : item.content_type === "file" ? (
                        <Folder className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                      ) : looksLikeCode(item.content_text) ? (
                        <Code2 className="w-3.5 h-3.5 text-violet-300 shrink-0" />
                      ) : (
                        <FileText className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                      )}

                      {item.is_pinned && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-400/15 text-amber-300 text-[10px] font-medium">
                          置顶
                        </span>
                      )}
                      {item.is_sensitive && settings.mask_sensitive && (
                        <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 text-[10px] font-medium">
                          敏感
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {item.source_app && (
                        <span className="px-1.5 py-0.5 rounded bg-violet-400/15 text-violet-200 text-[10px] max-w-[82px] truncate">
                          {item.source_app}
                        </span>
                      )}
                      <span className="text-[10px] text-slate-500">
                        {formatRelativeTime(item.updated_at)}
                      </span>
                    </div>
                  </div>

                  {imgPath ? (
                    <div className="flex items-center gap-2.5">
                      <div className="w-14 h-9 rounded-lg bg-black/40 border border-white/10 overflow-hidden flex items-center justify-center shrink-0">
                        {imgCache[imgPath] ? (
                          <img
                            src={imgCache[imgPath]}
                            alt=""
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <ImageIcon className="w-4 h-4 text-slate-600" />
                        )}
                      </div>
                      <div className="text-xs text-slate-200 truncate">
                        {item.content_text.split("\n")[0] || "图片记录"}
                      </div>
                    </div>
                  ) : (
                    <p
                      className={`text-xs line-clamp-2 break-all leading-relaxed ${
                        masked ? "font-mono text-slate-400" : "text-slate-200"
                      }`}
                    >
                      {snippet}
                    </p>
                  )}

                  {item.tags.length > 0 && (
                    <div className="flex items-center gap-1 mt-1.5 flex-wrap">
                      {item.tags.slice(0, 4).map((t) => (
                        <span
                          key={t.id}
                          className="px-1.5 py-0.2 rounded-md text-[10px] border"
                          style={{
                            color: t.color,
                            borderColor: `${t.color}66`,
                            backgroundColor: `${t.color}18`,
                          }}
                        >
                          {t.name}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* 右侧详情预览区 (7 cols) */}
        <div className="col-span-7 glass-panel rounded-xl p-3 flex flex-col min-h-0 gap-2.5">
          {!selectedItem ? (
            <div className="flex-1 flex items-center justify-center text-slate-500 text-xs">
              选择左侧任意一条剪贴板记录以预览
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-1.5 flex-wrap shrink-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <button
                    onClick={() => void handlePaste(selectedItem, false)}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs mint-lilac-btn cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>粘贴 (Enter)</span>
                  </button>

                  <button
                    onClick={() => void handleCopyOnly(selectedItem)}
                    className="px-2.5 py-1.5 rounded-lg text-xs bg-white/[0.06] hover:bg-white/[0.11] border border-white/10 text-slate-200 cursor-pointer"
                    title="仅复制到剪贴板，不隐藏窗口 (Shift+Enter)"
                  >
                    仅复制
                  </button>

                  <button
                    onClick={() => void handlePaste(selectedItem, true)}
                    className="px-2.5 py-1.5 rounded-lg text-xs bg-white/[0.06] hover:bg-white/[0.11] border border-white/10 text-slate-200 cursor-pointer"
                    title="纯文本无格式粘贴 (Alt+Shift+V)"
                  >
                    纯文本
                  </button>

                  <button
                    onClick={() => void handleTogglePin(selectedItem)}
                    className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs border transition cursor-pointer ${
                      selectedItem.is_pinned
                        ? "bg-amber-400/20 border-amber-300/50 text-amber-200"
                        : "bg-white/[0.05] border-white/10 text-slate-300 hover:bg-white/10"
                    }`}
                  >
                    <Pin className="w-3.5 h-3.5" />
                    <span>{selectedItem.is_pinned ? "已置顶" : "置顶"}</span>
                  </button>

                  <div className="relative">
                    <button
                      onClick={() => setTagMenuOpen((v) => !v)}
                      className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs bg-white/[0.05] hover:bg-white/10 border border-white/10 text-slate-300 cursor-pointer"
                    >
                      <Tag className="w-3.5 h-3.5" />
                      <span>标签</span>
                    </button>
                    {tagMenuOpen && (
                      <div className="absolute left-0 top-9 z-30 w-44 p-1.5 rounded-xl bg-[#161a24] border border-white/15 shadow-2xl space-y-0.5">
                        {tags.map((t) => {
                          const has = selectedItem.tags.some((st) => st.id === t.id);
                          return (
                            <button
                              key={t.id}
                              onClick={() => void handleToggleTagOnItem(selectedItem.id, t.id)}
                              className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs hover:bg-white/[0.08] cursor-pointer"
                            >
                              <span className="flex items-center gap-2" style={{ color: t.color }}>
                                <span
                                  className="w-2 h-2 rounded-full"
                                  style={{ backgroundColor: t.color }}
                                />
                                {t.name}
                              </span>
                              {has && <Check className="w-3.5 h-3.5 text-emerald-300" />}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {selectedImgPath && (
                    <button
                      onClick={() => void handlePinToDesktop(selectedItem)}
                      className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs bg-emerald-400/20 hover:bg-emerald-400/30 border border-emerald-300/45 text-emerald-200 font-medium cursor-pointer"
                    >
                      <Pin className="w-3.5 h-3.5" />
                      <span>钉在桌面</span>
                    </button>
                  )}

                  {selectedItem.is_sensitive && settings.mask_sensitive && (
                    <button
                      onClick={() =>
                        setRevealedIds((prev) => {
                          const next = new Set(prev);
                          if (next.has(selectedItem.id)) next.delete(selectedItem.id);
                          else next.add(selectedItem.id);
                          return next;
                        })
                      }
                      className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/40 text-rose-200 cursor-pointer"
                    >
                      {isSelectedLocked ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                      <span>{isSelectedLocked ? "查看明文" : "隐藏"}</span>
                    </button>
                  )}

                  {selectedItem.content_type === "html" && selectedItem.html_content && (
                    <button
                      onClick={() => setRenderRichHtml((v) => !v)}
                      className={`px-2 py-1.5 rounded-lg text-xs border cursor-pointer ${
                        renderRichHtml
                          ? "bg-sky-400/20 border-sky-300/40 text-sky-200"
                          : "bg-white/[0.05] border-white/10 text-slate-300"
                      }`}
                    >
                      {renderRichHtml ? "原文" : "富文本"}
                    </button>
                  )}
                </div>

                <button
                  onClick={() => void handleDelete(selectedItem)}
                  disabled={selectedItem.is_pinned}
                  title={selectedItem.is_pinned ? "置顶记录受保护" : "删除 (Delete)"}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-rose-300 hover:bg-rose-500/15 disabled:opacity-30 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="flex items-center gap-3 text-[11px] text-slate-400 shrink-0">
                <span>来源：{selectedItem.source_app || "未知应用"}</span>
                <span>·</span>
                <span>{formatRelativeTime(selectedItem.updated_at)}</span>
                <span>·</span>
                <span>使用 {selectedItem.use_count} 次</span>
                {selectedItem.content_type !== "image" && (
                  <>
                    <span>·</span>
                    <span>{selectedItem.content_text.length} 字符</span>
                  </>
                )}
              </div>

              <div className="flex-1 min-h-0 rounded-xl bg-black/30 border border-white/[0.06] overflow-auto p-3 select-text">
                {isSelectedLocked ? (
                  <div className="h-full flex flex-col items-center justify-center gap-3 text-center">
                    <div className="text-rose-300 text-xs font-medium">
                      检测到敏感凭证（API Key / Token），已默认打码保护
                    </div>
                    <div className="font-mono text-sm text-slate-400 bg-white/[0.04] px-3 py-1.5 rounded-lg">
                      {maskSensitive(selectedItem.content_text)}
                    </div>
                    <button
                      onClick={() =>
                        setRevealedIds((prev) => new Set(prev).add(selectedItem.id))
                      }
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs bg-white/10 hover:bg-white/15 text-slate-100 cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>点击临时查看明文</span>
                    </button>
                  </div>
                ) : selectedImgPath ? (
                  <div className="h-full flex flex-col items-center justify-between gap-3">
                    <div className="flex-1 min-h-0 w-full flex items-center justify-center">
                      {imgCache[selectedImgPath] ? (
                        <img
                          src={imgCache[selectedImgPath]}
                          alt="preview"
                          className="max-w-full max-h-full object-contain rounded-lg shadow-lg"
                        />
                      ) : (
                        <span className="text-xs text-slate-500">正在加载图片预览…</span>
                      )}
                    </div>
                    <div className="w-full flex items-center justify-between gap-2 pt-2 border-t border-white/[0.06]">
                      <span className="text-[11px] text-slate-400 truncate">
                        {selectedItem.content_text}
                      </span>
                      <button
                        onClick={() => void handlePinToDesktop(selectedItem)}
                        className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs bg-emerald-400/20 hover:bg-emerald-400/30 border border-emerald-300/45 text-emerald-200 font-medium cursor-pointer"
                      >
                        <Pin className="w-3.5 h-3.5" />
                        <span>钉在桌面（滚轮缩放 · Shift+滚轮透明度 · 双击关闭）</span>
                      </button>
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
                          className="px-3 py-2 rounded-lg bg-white/[0.04] border border-white/[0.06] text-xs font-mono text-slate-200 break-all"
                        >
                          {p}
                        </div>
                      ))}
                    <button
                      onClick={() => void api.revealInExplorer(selectedItem.file_path)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs bg-white/[0.07] hover:bg-white/[0.12] text-emerald-200 cursor-pointer"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      <span>在资源管理器中定位</span>
                    </button>
                  </div>
                ) : selectedItem.content_type === "html" && renderRichHtml ? (
                  <div
                    className="prose prose-invert prose-sm max-w-none text-xs"
                    dangerouslySetInnerHTML={{ __html: selectedItem.html_content }}
                  />
                ) : looksLikeCode(selectedItem.content_text) ? (
                  <pre
                    className="text-xs font-mono leading-relaxed whitespace-pre-wrap break-words text-slate-200"
                    dangerouslySetInnerHTML={{
                      __html: highlightCodeHtml(selectedItem.content_text),
                    }}
                  />
                ) : (
                  <pre className="text-xs font-sans leading-relaxed whitespace-pre-wrap break-words text-slate-200">
                    {selectedItem.content_text}
                  </pre>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* 底部快捷键提示条 */}
      <footer className="flex items-center justify-between text-[11px] text-slate-500 px-1 shrink-0">
        <span>
          ↑↓ 选择 · Enter 自动粘贴并隐藏 · Shift+Enter 仅复制 · Alt+Shift+V 纯文本 · Ctrl+P 置顶 · Del 删除 · {settings.hotkey_clipboard || "Alt+V"} 随时呼出
        </span>
        <span>共 {items.length} 条</span>
      </footer>
    </div>
  );
}
