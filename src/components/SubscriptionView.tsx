import { openUrl } from "@tauri-apps/plugin-opener";
import {
  AlertTriangle,
  Check,
  Edit3,
  FolderCog,
  Gauge,
  Globe2,
  Link2,
  Radar,
  RefreshCw,
  Save,
  ShoppingBag,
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
      color: "#94A3B8",
      bg: "rgba(148, 163, 184, 0.14)",
      label: "未返回到期日",
      isExpired: false,
      timePct: 100,
    };
  }
  const timePct = Math.max(0, Math.min(100, Math.round((daysLeft / 30) * 100)));
  if (daysLeft < 0) {
    return {
      daysLeft,
      color: "#FB7185",
      bg: "rgba(251, 113, 133, 0.18)",
      label: `已过期 ${-daysLeft} 天`,
      isExpired: true,
      timePct: 100,
    };
  }
  if (daysLeft === 0) {
    return {
      daysLeft,
      color: "#FB7185",
      bg: "rgba(251, 113, 133, 0.18)",
      label: "今日到期",
      isExpired: false,
      timePct: 6,
    };
  }
  if (daysLeft <= 3) {
    return {
      daysLeft,
      color: "#FB7185",
      bg: "rgba(251, 113, 133, 0.16)",
      label: `仅剩 ${daysLeft} 天`,
      isExpired: false,
      timePct,
    };
  }
  if (daysLeft <= 7) {
    return {
      daysLeft,
      color: "#FBBF24",
      bg: "rgba(251, 191, 36, 0.16)",
      label: `剩余 ${daysLeft} 天`,
      isExpired: false,
      timePct,
    };
  }
  return {
    daysLeft,
    color: "#6EE7B7",
    bg: "rgba(110, 231, 183, 0.14)",
    label: `剩余 ${daysLeft} 天`,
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

  // 扫描候选弹窗状态（让用户自己挑选要导入哪些机场）
  const [pickerOpen, setPickerOpen] = useState(false);
  const [candidates, setCandidates] = useState<ScannedProxyCandidate[]>([]);
  const [checkedKeys, setCheckedKeys] = useState<Set<string>>(new Set());
  const [candidateHomeUrls, setCandidateHomeUrls] = useState<Record<string, string>>({});

  // 卡片内联编辑购买页链接
  const [editingUrlId, setEditingUrlId] = useState<number | null>(null);
  const [editingUrlValue, setEditingUrlValue] = useState("");

  // 手动指定配置文件路径（填一次永久记住）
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

  const stats = useMemo(() => {
    let totalRemainBytes = 0;
    let urgentCount = 0;
    for (const s of items) {
      if (s.total_traffic > 0) {
        totalRemainBytes += Math.max(0, s.total_traffic - s.used_traffic);
      }
      const d = getDaysLeft(s.expire_date);
      if (d !== null && d <= Math.max(1, s.remind_days)) {
        urgentCount++;
      }
    }
    return {
      total: items.length,
      totalRemainBytes,
      urgentCount,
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
        onToast("未自动扫描到 Clash / Mihomo / v2rayN 配置，请点「配置文件」手动指定路径");
        setPathPanelOpen(true);
        return;
      }
      if (res.candidates.length === 0) {
        onToast(`已扫描 ${res.detected_files.length} 个配置文件，但未找到远程机场订阅`);
        return;
      }

      // 默认仅勾选未过期的有效机场（过滤掉多年前已过期的旧缓存）
      const defaultChecked = new Set<string>();
      const homeUrlMap: Record<string, string> = {};
      res.candidates.forEach((c, idx) => {
        const key = candidateKey(c, idx);
        homeUrlMap[key] = c.home_url || "";
        const badge = getExpiryBadge(c.expire_date);
        if (!badge.isExpired) {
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
      onToast("该机场尚未设置购买/官网链接，请在此粘贴一次即可永久直达");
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
    <div className="flex flex-col h-full p-4 gap-3.5 animate-fade-in overflow-hidden">
      {/* 顶部汇总统计 */}
      <div className="grid grid-cols-3 gap-3 shrink-0">
        <div className="glass-panel rounded-xl px-4 py-3 flex items-center justify-between">
          <div>
            <div className="text-[11px] text-slate-400">正在监控机场</div>
            <div className="text-xl font-bold text-slate-100 mt-0.5">{stats.total} 个</div>
          </div>
          <Radar className="w-7 h-7 text-emerald-300/75" />
        </div>

        <div className="glass-panel rounded-xl px-4 py-3 flex items-center justify-between">
          <div>
            <div className="text-[11px] text-slate-400">可用剩余总流量</div>
            <div className="text-xl font-bold text-violet-200 mt-0.5">
              {formatBytes(stats.totalRemainBytes)}
            </div>
          </div>
          <Gauge className="w-7 h-7 text-violet-300/75" />
        </div>

        <div className="glass-panel rounded-xl px-4 py-3 flex items-center justify-between">
          <div>
            <div className="text-[11px] text-slate-400">临期 / 过期预警</div>
            <div
              className={`text-xl font-bold mt-0.5 ${
                stats.urgentCount > 0 ? "text-rose-400" : "text-emerald-300"
              }`}
            >
              {stats.urgentCount} 项
            </div>
          </div>
          <AlertTriangle
            className={`w-7 h-7 ${
              stats.urgentCount > 0 ? "text-rose-400" : "text-emerald-300/50"
            }`}
          />
        </div>
      </div>

      {/* 顶部主操作条 */}
      <div className="flex items-center justify-between gap-2 flex-wrap shrink-0">
        <div className="flex items-center gap-2">
          <button
            onClick={() => void handleOpenLocalScanner()}
            disabled={scanningLocal}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs mint-lilac-btn cursor-pointer disabled:opacity-50 shadow-sm shadow-emerald-400/20"
          >
            <Zap className={`w-3.5 h-3.5 ${scanningLocal ? "animate-pulse" : ""}`} />
            <span>{scanningLocal ? "正在扫描本机配置…" : "一键同步本地代理"}</span>
          </button>

          <button
            onClick={() => void handleRefreshAllLive()}
            disabled={syncingAllLive || items.length === 0}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-slate-200 cursor-pointer disabled:opacity-40"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncingAllLive ? "animate-spin" : ""}`} />
            <span>刷新全部流量</span>
          </button>
        </div>

        <button
          onClick={() => setPathPanelOpen((v) => !v)}
          className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs border transition cursor-pointer ${
            pathPanelOpen
              ? "bg-violet-500/20 border-violet-300/45 text-violet-200"
              : "bg-white/[0.04] border-white/[0.08] text-slate-300 hover:bg-white/[0.08]"
          }`}
        >
          <FolderCog className="w-3.5 h-3.5" />
          <span>
            配置文件{detectedFiles.length > 0 ? ` (已发现 ${detectedFiles.length})` : ""}
          </span>
        </button>
      </div>

      {/* 折叠式本机配置路径面板 */}
      {pathPanelOpen && (
        <div className="glass-panel rounded-xl p-3 space-y-2.5 shrink-0 animate-fade-in">
          <div className="text-[11px] text-slate-400">
            支持 Clash Verge Rev / Mihomo Party / Clash for Windows / v2rayN 自动扫描
          </div>

          {detectedFiles.length > 0 && (
            <div className="space-y-1">
              {detectedFiles.map((f, idx) => (
                <div
                  key={idx}
                  className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-black/25 border border-white/[0.06] text-[11px]"
                >
                  <span className="px-1.5 py-0.5 rounded bg-emerald-400/15 text-emerald-300 font-medium shrink-0">
                    {f.client}
                  </span>
                  <span className="font-mono text-slate-300 truncate">{f.path}</span>
                </div>
              ))}
            </div>
          )}

          <div className="flex items-center gap-2">
            <input
              value={customPath}
              onChange={(e) => setCustomPath(e.target.value)}
              placeholder="可选：手动指定 profiles.yaml / guiNConfig.json / guiNDB.db 完整路径（填一次永久记住）"
              className="flex-1 px-3 py-1.5 rounded-lg bg-white/[0.05] border border-white/10 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-300/50"
            />
            <button
              onClick={() => void handleSaveCustomPath()}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs mint-lilac-btn cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>保存并扫描</span>
            </button>
          </div>
        </div>
      )}

      {/* 机场监控卡片网格 */}
      <div className="flex-1 overflow-y-auto pr-1">
        {items.length === 0 ? (
          <div className="h-full glass-panel rounded-2xl flex flex-col items-center justify-center gap-3 text-slate-400 p-6 text-center">
            <Globe2 className="w-10 h-10 text-emerald-300/45" />
            <p className="text-xs max-w-md leading-relaxed">
              点击左上角「一键同步本地代理」，扫描本机 Clash / Mihomo / v2rayN 配置并弹出清单，按到期时间自由勾选你想监控的机场。
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pb-2">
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
                  className={`glass-card rounded-2xl p-4 flex flex-col justify-between gap-3 ${
                    isCurrent ? "border-emerald-300/35" : ""
                  }`}
                >
                  {/* 顶部名称 + 状态胶囊 */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-emerald-400/15 text-emerald-300 flex items-center justify-center shrink-0">
                        <Globe2 className="w-4.5 h-4.5" />
                      </div>
                      <div className="min-w-0">
                        <h4 className="text-sm font-semibold text-slate-100 truncate">
                          {item.name}
                        </h4>
                        <div className="flex items-center gap-1.5 mt-0.5">
                          {sourceLabel && (
                            <span className="text-[10px] px-1.5 py-0.2 rounded bg-white/[0.06] text-slate-300">
                              {sourceLabel}
                            </span>
                          )}
                          {isCurrent && (
                            <span className="text-[10px] px-1.5 py-0.2 rounded bg-emerald-400/20 text-emerald-300 font-medium">
                              当前启用
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <span
                      className="px-2.5 py-1 rounded-full text-[11px] font-semibold shrink-0"
                      style={{ color: badge.color, backgroundColor: badge.bg }}
                    >
                      {badge.label}
                    </span>
                  </div>

                  {/* 到期倒计时条 */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] text-slate-400">
                      <span>到期日期：{item.expire_date || "未知 / 不限时"}</span>
                      {badge.daysLeft !== null && (
                        <span style={{ color: badge.color }}>
                          {badge.daysLeft >= 0
                            ? `${badge.daysLeft} 天后到期`
                            : `已逾期 ${-badge.daysLeft} 天`}
                        </span>
                      )}
                    </div>
                    <div className="h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{
                          width: `${Math.max(4, badge.timePct)}%`,
                          backgroundColor: badge.color,
                        }}
                      />
                    </div>
                  </div>

                  {/* 剩余流量进度条 */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-300 font-medium">
                        {hasTraffic
                          ? `剩余 ${formatBytes(remainTraffic)}`
                          : "暂无流量数据（点击刷新流量获取）"}
                      </span>
                      {hasTraffic && (
                        <span className="text-slate-400">
                          已用 {formatBytes(item.used_traffic)} / 共 {formatBytes(item.total_traffic)} ({remainPct}%)
                        </span>
                      )}
                    </div>
                    <div className="h-2 rounded-full bg-white/[0.08] overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{
                          width: hasTraffic ? `${Math.max(2, remainPct)}%` : "0%",
                          background:
                            remainPct <= 15
                              ? "#FB7185"
                              : remainPct <= 35
                                ? "#FBBF24"
                                : "linear-gradient(90deg, #6EE7B7, #C4B5FD)",
                        }}
                      />
                    </div>
                  </div>

                  {/* 内联编辑购买/续费页链接 */}
                  {isEditingUrl && (
                    <div className="flex items-center gap-1.5 pt-1 animate-fade-in">
                      <input
                        autoFocus
                        value={editingUrlValue}
                        onChange={(e) => setEditingUrlValue(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") void handleSaveCardUrl(item.id);
                          if (e.key === "Escape") setEditingUrlId(null);
                        }}
                        placeholder="粘贴机场购买/续费页网址，如 https://example.com"
                        className="flex-1 px-2.5 py-1 rounded-lg bg-black/35 border border-emerald-300/40 text-[11px] text-slate-100 focus:outline-none"
                      />
                      <button
                        onClick={() => void handleSaveCardUrl(item.id)}
                        className="px-2.5 py-1 rounded-lg text-[11px] mint-lilac-btn cursor-pointer"
                      >
                        保存
                      </button>
                      <button
                        onClick={() => setEditingUrlId(null)}
                        className="p-1 text-slate-400 hover:text-slate-200 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  {/* 底部操作条：直达购买页 + 手动刷新流量 + 编辑链接 + 移除 */}
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/[0.06]">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <button
                        onClick={() => handleOpenBuyPage(item)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium transition cursor-pointer ${
                          item.url
                            ? "bg-violet-500/20 hover:bg-violet-500/32 border border-violet-300/45 text-violet-200"
                            : "bg-white/[0.05] hover:bg-white/[0.1] border border-dashed border-white/20 text-slate-300"
                        }`}
                        title={item.url ? `直达购买页：${item.url}` : "点击绑定机场购买/续费页网址"}
                      >
                        <ShoppingBag className="w-3.5 h-3.5" />
                        <span>{item.url ? "直达购买页" : "绑定购买页"}</span>
                      </button>

                      <button
                        onClick={() => void handleRefreshOne(item)}
                        disabled={isSyncing || !item.sub_url}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs bg-white/[0.06] hover:bg-emerald-400/20 border border-white/10 hover:border-emerald-300/40 text-slate-200 hover:text-emerald-200 transition cursor-pointer disabled:opacity-40"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? "animate-spin" : ""}`} />
                        <span>{isSyncing ? "刷新中…" : "刷新流量"}</span>
                      </button>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => {
                          setEditingUrlId(isEditingUrl ? null : item.id);
                          setEditingUrlValue(item.url || "");
                        }}
                        className="p-1.5 rounded-lg text-slate-500 hover:text-violet-300 hover:bg-violet-500/15 cursor-pointer"
                        title="修改购买/官网链接"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => void handleDelete(item)}
                        className="p-1.5 rounded-lg text-slate-500 hover:text-rose-300 hover:bg-rose-500/15 cursor-pointer"
                        title="移除此卡片"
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

      {/* 扫描结果勾选弹窗（显示到期时间，自主选择导入哪些机场，过滤过期旧缓存） */}
      {pickerOpen && (
        <div className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-2xl rounded-2xl bg-[#141824] border border-white/15 shadow-2xl overflow-hidden flex flex-col max-h-[82vh] animate-fade-in">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-white/10 shrink-0">
              <div>
                <h3 className="text-sm font-semibold text-slate-100">
                  选择要监控的本地代理（共扫描到 {candidates.length} 个）
                </h3>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  已默认排除过期旧缓存，你可以根据到期时间自由勾选，并可顺手填写直达购买页网址
                </p>
              </div>
              <button
                onClick={() => setPickerOpen(false)}
                className="text-slate-400 hover:text-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* 快捷选择操作条 */}
            <div className="flex items-center justify-between px-5 py-2.5 bg-white/[0.02] border-b border-white/[0.06] shrink-0">
              <div className="flex items-center gap-2">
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
                  className="px-2.5 py-1 rounded-lg text-[11px] bg-emerald-400/15 border border-emerald-300/35 text-emerald-200 hover:bg-emerald-400/25 cursor-pointer"
                >
                  仅选未过期
                </button>
                <button
                  onClick={() =>
                    setCheckedKeys(new Set(candidates.map((c, idx) => candidateKey(c, idx))))
                  }
                  className="px-2.5 py-1 rounded-lg text-[11px] bg-white/[0.05] hover:bg-white/10 text-slate-300 cursor-pointer"
                >
                  全选
                </button>
                <button
                  onClick={() => setCheckedKeys(new Set())}
                  className="px-2.5 py-1 rounded-lg text-[11px] bg-white/[0.05] hover:bg-white/10 text-slate-400 cursor-pointer"
                >
                  清空
                </button>
              </div>
              <span className="text-xs text-slate-400">
                已勾选 <strong className="text-emerald-300">{checkedKeys.size}</strong> 项
              </span>
            </div>

            {/* 候选列表 */}
            <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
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
                    className={`p-3 rounded-xl border cursor-pointer transition-all space-y-2 ${
                      checked
                        ? "bg-emerald-400/10 border-emerald-300/45"
                        : "bg-white/[0.025] border-white/[0.07] hover:bg-white/[0.05]"
                    } ${badge.isExpired && !checked ? "opacity-65" : ""}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div
                          className={`w-4.5 h-4.5 rounded-md border flex items-center justify-center shrink-0 ${
                            checked
                              ? "bg-emerald-400 border-emerald-300 text-slate-950"
                              : "border-white/25 bg-black/25"
                          }`}
                        >
                          {checked && <Check className="w-3.5 h-3.5" strokeWidth={3} />}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-xs font-semibold text-slate-100 truncate">
                              {c.name}
                            </span>
                            <span className="text-[10px] px-1.5 py-0.2 rounded bg-white/[0.07] text-slate-300">
                              {c.client}
                            </span>
                            {c.is_current && (
                              <span className="text-[10px] px-1.5 py-0.2 rounded bg-emerald-400/20 text-emerald-300 font-medium">
                                当前启用
                              </span>
                            )}
                            {c.already_added && (
                              <span className="text-[10px] px-1.5 py-0.2 rounded bg-violet-400/20 text-violet-200">
                                已在看板中（勾选将更新）
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-400 mt-0.5 flex items-center gap-3">
                            <span>到期日：{c.expire_date || "未知 / 不限时"}</span>
                            {c.total_traffic > 0 && (
                              <span>
                                剩余 {formatBytes(remain)} / {formatBytes(c.total_traffic)}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <span
                        className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold shrink-0"
                        style={{ color: badge.color, backgroundColor: badge.bg }}
                      >
                        {badge.label}
                      </span>
                    </div>

                    {/* 可选填写购买页直达链接 */}
                    {checked && (
                      <div
                        className="flex items-center gap-2 pl-7"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Link2 className="w-3.5 h-3.5 text-violet-300 shrink-0" />
                        <input
                          value={candidateHomeUrls[key] ?? ""}
                          onChange={(e) =>
                            setCandidateHomeUrls((prev) => ({
                              ...prev,
                              [key]: e.target.value,
                            }))
                          }
                          placeholder="购买/续费页直达网址（可选，自动识别不到时可在此粘贴）"
                          className="flex-1 px-2.5 py-1 rounded-lg bg-black/30 border border-white/10 text-[11px] text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-violet-300/50"
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-white/10 shrink-0">
              <button
                onClick={() => setPickerOpen(false)}
                className="px-4 py-2 rounded-xl text-xs bg-white/[0.06] hover:bg-white/[0.1] text-slate-300 cursor-pointer"
              >
                取消
              </button>
              <button
                onClick={() => void handleConfirmImport()}
                disabled={importingSelected || checkedKeys.size === 0}
                className="px-5 py-2 rounded-xl text-xs mint-lilac-btn cursor-pointer disabled:opacity-40"
              >
                {importingSelected
                  ? "正在导入…"
                  : `确认添加选中项 (${checkedKeys.size})`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
