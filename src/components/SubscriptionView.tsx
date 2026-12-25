import { openUrl } from "@tauri-apps/plugin-opener";
import { AnimatePresence, motion } from "framer-motion";
import {
  Check,
  Edit3,
  FolderCog,
  Globe2,
  Link2,
  RefreshCw,
  Save,
  ShoppingBag,
  Sparkles,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";
import { formatBytes, getDaysLeft } from "../lib/format";
import type {
  AppSettings,
  DetectedConfigFile,
  ScannedProxyCandidate,
  SubscriptionItem,
} from "../types";

interface SubscriptionViewProps {
  settings: AppSettings;
  onSettingsUpdated: (next: AppSettings) => void;
  onAlertsUpdated: () => void;
  onToast: (msg: string) => void;
}

function getExpiryBadge(expireDate: string) {
  const daysLeft = getDaysLeft(expireDate);
  if (daysLeft === null) {
    return {
      daysLeft: null,
      color: "#64748B",
      bg: "rgba(148, 163, 184, 0.16)",
      bar: "linear-gradient(90deg, #5FDAC2, #A892FF)",
      label: "长期 / 不限时",
      heroTitle: "长期有效",
      isExpired: false,
      timePct: 100,
    };
  }
  const timePct = Math.max(4, Math.min(100, Math.round((daysLeft / 30) * 100)));
  if (daysLeft < 0) {
    return {
      daysLeft,
      color: "#E11D48",
      bg: "rgba(251, 113, 133, 0.18)",
      bar: "linear-gradient(90deg, #FB7185, #F43F5E)",
      label: `已过期 ${-daysLeft} 天`,
      heroTitle: `逾期 ${-daysLeft} 天`,
      isExpired: true,
      timePct: 100,
    };
  }
  if (daysLeft === 0) {
    return {
      daysLeft,
      color: "#E11D48",
      bg: "rgba(251, 113, 133, 0.18)",
      bar: "linear-gradient(90deg, #FB7185, #F43F5E)",
      label: "今日到期",
      heroTitle: "今天到期",
      isExpired: false,
      timePct: 8,
    };
  }
  if (daysLeft <= 3) {
    return {
      daysLeft,
      color: "#E11D48",
      bg: "rgba(251, 113, 133, 0.16)",
      bar: "linear-gradient(90deg, #FB7185, #F43F5E)",
      label: `仅剩 ${daysLeft} 天`,
      heroTitle: `${daysLeft} 天后`,
      isExpired: false,
      timePct,
    };
  }
  if (daysLeft <= 7) {
    return {
      daysLeft,
      color: "#D97706",
      bg: "rgba(251, 191, 36, 0.2)",
      bar: "linear-gradient(90deg, #FBBF24, #F59E0B)",
      label: `剩余 ${daysLeft} 天`,
      heroTitle: `${daysLeft} 天后`,
      isExpired: false,
      timePct,
    };
  }
  return {
    daysLeft,
    color: "#11947E",
    bg: "rgba(110, 231, 198, 0.25)",
    bar: "linear-gradient(90deg, #4FD1B8, #A48DFF)",
    label: `剩余 ${daysLeft} 天`,
    heroTitle: `${daysLeft} 天后`,
    isExpired: false,
    timePct,
  };
}

export function SubscriptionView({
  settings,
  onSettingsUpdated,
  onAlertsUpdated,
  onToast,
}: SubscriptionViewProps) {
  const [items, setItems] = useState<SubscriptionItem[]>([]);
  const [detectedFiles, setDetectedFiles] = useState<DetectedConfigFile[]>([]);
  const [scanningLocal, setScanningLocal] = useState(false);
  const [importingSelected, setImportingSelected] = useState(false);
  const [syncingAllLive, setSyncingAllLive] = useState(false);
  const [syncingIds, setSyncingIds] = useState<Set<number>>(new Set());

  const [pickerOpen, setPickerOpen] = useState(false);
  const [candidates, setCandidates] = useState<ScannedProxyCandidate[]>([]);
  const [checkedKeys, setCheckedKeys] = useState<Set<string>>(new Set());
  const [candidateHomeUrls, setCandidateHomeUrls] = useState<Record<string, string>>({});

  const [editingUrlId, setEditingUrlId] = useState<number | null>(null);
  const [editingUrlValue, setEditingUrlValue] = useState("");

  const [pathPanelOpen, setPathPanelOpen] = useState(false);
  const [customPath, setCustomPath] = useState(settings.proxy_config_path || "");

  useEffect(() => {
    setCustomPath(settings.proxy_config_path || "");
  }, [settings.proxy_config_path]);

  const loadInitial = useCallback(async () => {
    try {
      const [list, files] = await Promise.all([
        api.listSubscriptions(),
        api.detectLocalProxyFiles(),
      ]);
      setItems(list);
      setDetectedFiles(files);
      onAlertsUpdated();
    } catch (err) {
      onToast(`加载代理监控失败: ${String(err)}`);
    }
  }, [onAlertsUpdated, onToast]);

  useEffect(() => {
    void loadInitial();
  }, [loadInitial]);

  // 顶部主焦点信息（模仿记账视频顶部的「34 天后 · 周日」大字横幅 + 汇总）
  const heroSummary = useMemo(() => {
    let totalRemainBytes = 0;
    let totalCapBytes = 0;
    let urgentCount = 0;
    for (const s of items) {
      if (s.total_traffic > 0) {
        totalCapBytes += s.total_traffic;
        totalRemainBytes += Math.max(0, s.total_traffic - s.used_traffic);
      }
      const d = getDaysLeft(s.expire_date);
      if (d !== null && d <= Math.max(1, s.remind_days)) {
        urgentCount++;
      }
    }

    const activeFirst =
      items.find((i) => i.notes.includes("当前启用")) ?? items[0] ?? null;
    const focalBadge = activeFirst ? getExpiryBadge(activeFirst.expire_date) : null;

    return {
      total: items.length,
      totalRemainBytes,
      totalCapBytes,
      urgentCount,
      focalItem: activeFirst,
      focalBadge,
    };
  }, [items]);

  const candidateKey = (c: ScannedProxyCandidate, idx: number) =>
    `${c.client}::${c.sub_url || c.name}::${idx}`;

  const handleOpenLocalScanner = async () => {
    setScanningLocal(true);
    try {
      const res = await api.scanLocalProxies();
      setDetectedFiles(res.detected_files);
      if (res.detected_files.length === 0) {
        onToast("未自动扫描到 Clash / Mihomo / v2rayN 配置，请点「配置文件」手动指定");
        setPathPanelOpen(true);
        return;
      }
      if (res.candidates.length === 0) {
        onToast(`已扫描 ${res.detected_files.length} 个配置文件，但未找到远程机场订阅`);
        return;
      }

      const defaultChecked = new Set<string>();
      const homeUrlMap: Record<string, string> = {};
      res.candidates.forEach((c, idx) => {
        const key = candidateKey(c, idx);
        homeUrlMap[key] = c.home_url || "";
        if (!getExpiryBadge(c.expire_date).isExpired) {
          defaultChecked.add(key);
        }
      });

      setCandidates(res.candidates);
      setCheckedKeys(defaultChecked);
      setCandidateHomeUrls(homeUrlMap);
      setPickerOpen(true);
    } catch (err) {
      onToast(`扫描本地代理失败: ${String(err)}`);
    } finally {
      setScanningLocal(false);
    }
  };

  const handleConfirmImport = async () => {
    const selected = candidates
      .map((c, idx) => ({ c, key: candidateKey(c, idx) }))
      .filter(({ key }) => checkedKeys.has(key))
      .map(({ c, key }) => ({
        name: c.name,
        sub_url: c.sub_url,
        home_url: (candidateHomeUrls[key] ?? c.home_url ?? "").trim(),
        used_traffic: c.used_traffic,
        total_traffic: c.total_traffic,
        expire_date: c.expire_date,
        client: c.client,
        is_current: c.is_current,
      }));

    if (selected.length === 0) {
      onToast("请至少勾选一个要添加的机场");
      return;
    }

    setImportingSelected(true);
    try {
      const res = await api.importSelectedProxies(selected);
      setItems(res.subscriptions);
      setDetectedFiles(res.detected_files);
      onAlertsUpdated();
      setPickerOpen(false);
      onToast(
        `已导入 ${res.synced_count} 个机场（新增 ${res.created_count}，更新 ${res.updated_count}）`,
      );
    } catch (err) {
      onToast(`导入失败: ${String(err)}`);
    } finally {
      setImportingSelected(false);
    }
  };

  const handleSaveCustomPath = async () => {
    try {
      await api.setProxyConfigPath(customPath.trim());
      onSettingsUpdated({ ...settings, proxy_config_path: customPath.trim() });
      onToast("已记住配置文件路径，正在扫描…");
      await handleOpenLocalScanner();
    } catch (err) {
      onToast(`保存路径失败: ${String(err)}`);
    }
  };

  const handleRefreshOne = async (item: SubscriptionItem) => {
    if (!item.sub_url) {
      onToast("该条目没有订阅链接，无法在线刷新");
      return;
    }
    setSyncingIds((prev) => new Set(prev).add(item.id));
    try {
      const updated = await api.syncSubscriptionUsage(item.id);
      setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
      onAlertsUpdated();
      const remain = Math.max(0, updated.total_traffic - updated.used_traffic);
      onToast(
        `「${updated.name}」已更新：剩余 ${formatBytes(remain)} / ${formatBytes(updated.total_traffic)}`,
      );
    } catch (err) {
      onToast(`刷新「${item.name}」失败: ${String(err)}`);
    } finally {
      setSyncingIds((prev) => {
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
    }
  };

  const handleRefreshAllLive = async () => {
    const targets = items.filter((i) => i.sub_url.trim().length > 0);
    if (targets.length === 0) {
      onToast("暂无可在线刷新的订阅链接");
      return;
    }
    setSyncingAllLive(true);
    let ok = 0;
    for (const item of targets) {
      try {
        await api.syncSubscriptionUsage(item.id);
        ok++;
      } catch {
        // continue
      }
    }
    const list = await api.listSubscriptions();
    setItems(list);
    onAlertsUpdated();
    setSyncingAllLive(false);
    onToast(`在线流量刷新完成：成功 ${ok}/${targets.length} 个机场`);
  };

  const handleSaveCardUrl = async (id: number) => {
    const clean = editingUrlValue.trim();
    const normalized =
      clean && !clean.startsWith("http://") && !clean.startsWith("https://")
        ? `https://${clean}`
        : clean;
    try {
      const updated = await api.updateSubscriptionUrl(id, normalized);
      setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
      setEditingUrlId(null);
      setEditingUrlValue("");
      onToast(normalized ? "已保存购买/续费页直达链接" : "已清空购买页链接");
    } catch (err) {
      onToast(String(err));
    }
  };

  const handleOpenBuyPage = (item: SubscriptionItem) => {
    if (item.url && item.url.trim()) {
      void openUrl(item.url.trim());
    } else {
      setEditingUrlId(item.id);
      setEditingUrlValue("");
      onToast("尚未绑定购买页网址，粘贴保存一次即可永久直达");
    }
  };

  const handleDelete = async (item: SubscriptionItem) => {
    try {
      await api.deleteSubscription(item.id);
      setItems((prev) => prev.filter((it) => it.id !== item.id));
      onAlertsUpdated();
      onToast(`已移除「${item.name}」`);
    } catch (err) {
      onToast(String(err));
    }
  };

  return (
    <div className="relative flex flex-col h-full px-3 pb-3 pt-1 gap-2.5 overflow-hidden">
      {/* 顶部纵向仪表盘摘要卡片（适配 460px 窄窗，无横向溢出） */}
      <div className="bento-card rounded-2xl p-3.5 space-y-3 shrink-0">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xl font-bold tracking-tight text-[var(--ink-primary)] num-display leading-none">
                {heroSummary.focalBadge ? heroSummary.focalBadge.heroTitle : "代理监控"}
              </span>
              {heroSummary.focalItem && (
                <span className="px-2 py-0.5 rounded-full bg-[var(--lilac-soft)] text-[var(--lilac-ink)] text-[10.5px] font-semibold truncate max-w-[160px]">
                  {heroSummary.focalItem.name}
                </span>
              )}
            </div>
            <p className="text-[11px] text-[var(--ink-secondary)] mt-1.5 num-display">
              {heroSummary.total === 0
                ? "自动读取本机 Clash / Mihomo / v2rayN 订阅"
                : `${heroSummary.total} 个节点 · 总余量 ${formatBytes(heroSummary.totalRemainBytes)}${
                    heroSummary.urgentCount > 0 ? ` · ${heroSummary.urgentCount} 项预警` : ""
                  }`}
            </p>
          </div>

          <motion.button
            whileTap={{ scale: 0.97 }}
            onClick={() => setPathPanelOpen((v) => !v)}
            title="查看或指定本地代理配置文件路径"
            className={`w-7 h-7 rounded-lg flex items-center justify-center transition cursor-pointer shrink-0 ${
              pathPanelOpen
                ? "bg-[var(--lilac-soft)] text-[var(--lilac-ink)]"
                : "icon-ghost-btn"
            }`}
          >
            <FolderCog className="w-4 h-4" />
          </motion.button>
        </div>

        <div className="flex items-center gap-1.5">
          <motion.button
            whileTap={{ scale: 0.97 }}
            onClick={() => void handleOpenLocalScanner()}
            disabled={scanningLocal}
            className="flex-1 flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-full text-xs misa-btn cursor-pointer disabled:opacity-50"
          >
            <Zap className={`w-3.5 h-3.5 ${scanningLocal ? "animate-pulse" : ""}`} />
            <span>{scanningLocal ? "扫描中…" : "一键同步本地代理"}</span>
          </motion.button>

          <motion.button
            whileTap={{ scale: 0.97 }}
            onClick={() => void handleRefreshAllLive()}
            disabled={syncingAllLive || items.length === 0}
            className="flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-medium soft-pill-btn cursor-pointer disabled:opacity-45 shrink-0"
            title="在线拉取全部订阅最新流量"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[var(--lilac-meta)] ${syncingAllLive ? "animate-spin" : ""}`} />
            <span>刷新</span>
          </motion.button>
        </div>
      </div>

      {/* 折叠式配置路径面板 */}
      <AnimatePresence>
        {pathPanelOpen && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            className="bento-card rounded-2xl p-3 space-y-2 shrink-0 overflow-hidden"
          >
            <div className="text-[10.5px] font-medium text-[var(--ink-secondary)]">
              已发现 {detectedFiles.length} 个本机配置（Clash / Mihomo / v2rayN）
            </div>

            {detectedFiles.length > 0 && (
              <div className="space-y-1 max-h-20 overflow-y-auto">
                {detectedFiles.map((f, idx) => (
                  <div
                    key={idx}
                    className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--surface-subtle)] text-[10.5px]"
                  >
                    <span className="px-1.5 py-0.5 rounded bg-[var(--lilac-soft)] text-[var(--lilac-ink)] font-medium shrink-0">
                      {f.client}
                    </span>
                    <span className="code-mono text-[var(--ink-secondary)] truncate">{f.path}</span>
                  </div>
                ))}
              </div>
            )}

            <div className="flex items-center gap-1.5">
              <input
                value={customPath}
                onChange={(e) => setCustomPath(e.target.value)}
                placeholder="手动指定配置文件路径…"
                className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-[var(--surface-subtle)] border border-[var(--border-subtle)] text-[11px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:border-[#C4B5FD]"
              />
              <motion.button
                whileTap={{ scale: 0.97 }}
                onClick={() => void handleSaveCustomPath()}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-[11px] misa-btn cursor-pointer shrink-0"
              >
                <Save className="w-3 h-3" />
                <span>保存</span>
              </motion.button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 单栏纵向紧凑订阅列表（杜绝横向滚动条） */}
      <div className="flex-1 min-h-0 overflow-y-auto pr-0.5">
        {items.length === 0 ? (
          <div className="h-full rounded-2xl bento-card flex flex-col items-center justify-center gap-3 text-[var(--ink-muted)] p-6 text-center">
            <div className="w-12 h-12 rounded-2xl bg-[var(--lilac-soft)] flex items-center justify-center">
              <Globe2 className="w-6 h-6 text-[var(--lilac-meta)]" />
            </div>
            <div className="space-y-1">
              <p className="text-[13px] font-semibold text-[var(--ink-primary)]">还没有监控中的代理</p>
              <p className="text-[11.5px] text-[var(--ink-secondary)] leading-relaxed">
                点击上方「一键同步本地代理」，读取本机配置并按到期日自由勾选。
              </p>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-2.5 pb-1">
            {items.map((item) => {
              const badge = getExpiryBadge(item.expire_date);
              const isCurrent = item.notes.includes("当前启用");
              const sourceLabel = item.notes
                .replace("来源：", "")
                .replace(" · 当前启用", "")
                .trim();

              const hasTraffic = item.total_traffic > 0;
              const remainTraffic = Math.max(0, item.total_traffic - item.used_traffic);
              const remainPct = hasTraffic
                ? Math.max(0, Math.min(100, Math.round((remainTraffic / item.total_traffic) * 100)))
                : 0;
              const isSyncing = syncingIds.has(item.id);
              const isEditingUrl = editingUrlId === item.id;

              return (
                <div
                  key={item.id}
                  className="bento-card rounded-2xl p-3.5 flex flex-col gap-2.5 overflow-hidden relative"
                >
                  {isCurrent && (
                    <span className="absolute left-0 top-3 bottom-3 w-[3px] rounded-full bg-[var(--mint-accent)]" />
                  )}

                  {/* 头部：名称 + 来源 + 到期胶囊 */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div
                        className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                          isCurrent
                            ? "bg-[var(--mint-soft)] text-[var(--mint-ink)]"
                            : "bg-[var(--lilac-soft)] text-[var(--lilac-meta)]"
                        }`}
                      >
                        <Globe2 className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <h4 className="text-[13px] font-semibold text-[var(--ink-primary)] truncate">
                          {item.name}
                        </h4>
                        <div className="flex items-center gap-1.5 mt-0.5 text-[10px] text-[var(--ink-muted)]">
                          {sourceLabel && <span className="truncate">{sourceLabel}</span>}
                          {isCurrent && (
                            <span className="px-1.5 py-[1px] rounded-full bg-[var(--mint-soft)] text-[var(--mint-ink)] font-semibold shrink-0">
                              当前启用
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <span
                      className="px-2 py-0.5 rounded-full text-[10.5px] font-semibold shrink-0 num-display"
                      style={{ color: badge.color, backgroundColor: badge.bg }}
                    >
                      {badge.label}
                    </span>
                  </div>

                  {/* 流量数字与进度条 */}
                  <div className="space-y-1.5">
                    <div className="flex items-baseline justify-between gap-2">
                      <div className="flex items-baseline gap-1.5">
                        <span className="text-lg font-bold text-[var(--ink-primary)] num-display">
                          {hasTraffic ? formatBytes(remainTraffic) : "待刷新"}
                        </span>
                        {hasTraffic && (
                          <span className="text-[10.5px] text-[var(--lilac-meta)] font-medium num-display">
                            余 {remainPct}%
                          </span>
                        )}
                      </div>
                      <span className="text-[10.5px] text-[var(--ink-muted)] num-display shrink-0">
                        到期 {item.expire_date || "长期"}
                      </span>
                    </div>

                    <div className="h-1.5 rounded-full bg-[var(--surface-subtle)] overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{
                          width: hasTraffic ? `${Math.max(3, remainPct)}%` : "0%",
                          background:
                            remainPct <= 15
                              ? "#F43F5E"
                              : remainPct <= 35
                                ? "#F59E0B"
                                : "linear-gradient(90deg, #10B981 0%, #8B5CF6 100%)",
                        }}
                      />
                    </div>
                  </div>

                  {/* 内联编辑购买页链接 */}
                  {isEditingUrl && (
                    <div className="flex items-center gap-1.5">
                      <input
                        autoFocus
                        value={editingUrlValue}
                        onChange={(e) => setEditingUrlValue(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") void handleSaveCardUrl(item.id);
                          if (e.key === "Escape") setEditingUrlId(null);
                        }}
                        placeholder="粘贴购买/续费页网址…"
                        className="flex-1 min-w-0 px-2.5 py-1 rounded-lg bg-[var(--surface-subtle)] border border-[#C4B5FD] text-[11px] text-[var(--ink-primary)] focus:outline-none"
                      />
                      <button
                        onClick={() => void handleSaveCardUrl(item.id)}
                        className="px-2.5 py-1 rounded-full text-[11px] misa-btn cursor-pointer shrink-0"
                      >
                        保存
                      </button>
                      <button
                        onClick={() => setEditingUrlId(null)}
                        className="icon-ghost-btn"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  {/* 底部操作条 */}
                  <div className="ticket-divider pt-2.5 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <motion.button
                        whileTap={{ scale: 0.97 }}
                        onClick={() => handleOpenBuyPage(item)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium soft-pill-btn cursor-pointer"
                        title={item.url ? `直达购买页：${item.url}` : "点击绑定购买/续费页网址"}
                      >
                        <ShoppingBag className="w-3 h-3 text-[var(--lilac-meta)]" />
                        <span>{item.url ? "购买页" : "绑定网址"}</span>
                      </motion.button>

                      <motion.button
                        whileTap={{ scale: 0.97 }}
                        onClick={() => void handleRefreshOne(item)}
                        disabled={isSyncing || !item.sub_url}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium soft-pill-btn cursor-pointer disabled:opacity-40"
                      >
                        <RefreshCw className={`w-3 h-3 text-[var(--mint-ink)] ${isSyncing ? "animate-spin" : ""}`} />
                        <span>{isSyncing ? "刷新中" : "刷新"}</span>
                      </motion.button>
                    </div>

                    <div className="flex items-center gap-0.5">
                      <button
                        onClick={() => {
                          setEditingUrlId(isEditingUrl ? null : item.id);
                          setEditingUrlValue(item.url || "");
                        }}
                        className="icon-ghost-btn hover:!text-[var(--lilac-meta)]"
                        title="修改购买页网址"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => void handleDelete(item)}
                        className="icon-ghost-btn hover:!text-rose-500 hover:!bg-rose-500/12"
                        title="移除卡片"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 扫描结果勾选弹窗（适配 460×620 窄窗） */}
      <AnimatePresence>
        {pickerOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 z-50 bg-black/25 backdrop-blur-[3px] flex items-center justify-center p-3"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 8 }}
              transition={{ type: "spring", stiffness: 320, damping: 28 }}
              className="w-full max-h-[88%] rounded-2xl preview-popover overflow-hidden flex flex-col"
            >
              <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border-subtle)] shrink-0">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-[var(--lilac-meta)] shrink-0" />
                    <h3 className="text-xs font-semibold text-[var(--ink-primary)] truncate">
                      选择要监控的代理 ({candidates.length})
                    </h3>
                  </div>
                  <p className="text-[10.5px] text-[var(--ink-muted)] mt-0.5">
                    已自动排除过期旧缓存，可按需勾选
                  </p>
                </div>
                <button
                  onClick={() => setPickerOpen(false)}
                  className="icon-ghost-btn shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex items-center justify-between px-4 py-2 border-b border-[var(--border-subtle)] shrink-0">
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => {
                      const next = new Set<string>();
                      candidates.forEach((c, idx) => {
                        if (!getExpiryBadge(c.expire_date).isExpired) {
                          next.add(candidateKey(c, idx));
                        }
                      });
                      setCheckedKeys(next);
                    }}
                    className="px-2 py-0.5 rounded-full text-[10.5px] font-medium bg-[var(--lilac-filter-bg)] text-[var(--lilac-filter-ink)] cursor-pointer"
                  >
                    仅未过期
                  </button>
                  <button
                    onClick={() =>
                      setCheckedKeys(new Set(candidates.map((c, idx) => candidateKey(c, idx))))
                    }
                    className="px-2 py-0.5 rounded-full text-[10.5px] text-[var(--ink-secondary)] hover:bg-[var(--surface-subtle)] cursor-pointer"
                  >
                    全选
                  </button>
                  <button
                    onClick={() => setCheckedKeys(new Set())}
                    className="px-2 py-0.5 rounded-full text-[10.5px] text-[var(--ink-secondary)] hover:bg-[var(--surface-subtle)] cursor-pointer"
                  >
                    清空
                  </button>
                </div>
                <span className="text-[11px] text-[var(--ink-secondary)] num-display">
                  已选 <strong className="text-[var(--lilac-meta)]">{checkedKeys.size}</strong>
                </span>
              </div>

              <div className="flex-1 overflow-y-auto p-3 space-y-2">
                {candidates.map((c, idx) => {
                  const key = candidateKey(c, idx);
                  const checked = checkedKeys.has(key);
                  const badge = getExpiryBadge(c.expire_date);
                  const remain = Math.max(0, c.total_traffic - c.used_traffic);

                  return (
                    <div
                      key={key}
                      onClick={() =>
                        setCheckedKeys((prev) => {
                          const next = new Set(prev);
                          if (next.has(key)) next.delete(key);
                          else next.add(key);
                          return next;
                        })
                      }
                      className={`p-2.5 rounded-xl cursor-pointer transition-colors space-y-2 ${
                        checked
                          ? "bg-[var(--surface-selected)]"
                          : "bg-[var(--surface-subtle)] hover:bg-[var(--surface-hover)]"
                      } ${badge.isExpired && !checked ? "opacity-55" : ""}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2 min-w-0">
                          <div
                            className={`mt-0.5 w-4 h-4 rounded-md border flex items-center justify-center shrink-0 transition ${
                              checked
                                ? "bg-[var(--mint-accent)] border-[var(--mint-accent)] text-white"
                                : "border-[var(--border-subtle)] bg-[var(--surface-card)]"
                            }`}
                          >
                            {checked && <Check className="w-2.5 h-2.5" strokeWidth={3} />}
                          </div>
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-[var(--ink-primary)] truncate">
                              {c.name}
                            </div>
                            <div className="text-[10.5px] text-[var(--ink-muted)] mt-0.5 num-display truncate">
                              {c.client} · {c.expire_date || "长期"}
                              {c.total_traffic > 0 ? ` · 余 ${formatBytes(remain)}` : ""}
                            </div>
                          </div>
                        </div>

                        <span
                          className="px-2 py-0.5 rounded-full text-[10px] font-semibold shrink-0 num-display"
                          style={{ color: badge.color, backgroundColor: badge.bg }}
                        >
                          {badge.label}
                        </span>
                      </div>

                      {checked && (
                        <div
                          className="flex items-center gap-1.5 pl-6"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <Link2 className="w-3 h-3 text-[var(--lilac-meta)] shrink-0" />
                          <input
                            value={candidateHomeUrls[key] ?? ""}
                            onChange={(e) =>
                              setCandidateHomeUrls((prev) => ({
                                ...prev,
                                [key]: e.target.value,
                              }))
                            }
                            placeholder="购买/续费页网址（可选）"
                            className="flex-1 min-w-0 px-2.5 py-1 rounded-lg bg-[var(--surface-card)] border border-[var(--border-subtle)] text-[11px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:border-[#C4B5FD]"
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-[var(--border-subtle)] shrink-0">
                <button
                  onClick={() => setPickerOpen(false)}
                  className="px-3 py-1.5 rounded-full text-xs font-medium text-[var(--ink-secondary)] hover:bg-[var(--surface-subtle)] cursor-pointer"
                >
                  取消
                </button>
                <motion.button
                  whileTap={{ scale: 0.97 }}
                  onClick={() => void handleConfirmImport()}
                  disabled={importingSelected || checkedKeys.size === 0}
                  className="px-4 py-1.5 rounded-full text-xs misa-btn cursor-pointer disabled:opacity-40"
                >
                  {importingSelected ? "导入中…" : `确认添加 (${checkedKeys.size})`}
                </motion.button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
