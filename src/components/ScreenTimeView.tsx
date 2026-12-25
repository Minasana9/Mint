import {
  Activity,
  Award,
  CheckCircle2,
  Clock,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Timer,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";
import { formatClock, formatDuration, formatDurationShort } from "../lib/format";
import type { FocusMode, FocusTimerState, ScreenTimeDashboard } from "../types";

const CHART_PALETTE = [
  "#6EE7B7", // Mint
  "#C4B5FD", // Lilac
  "#38BDF8", // Sky
  "#FBBF24", // Amber
  "#FB7185", // Rose
  "#818CF8", // Indigo
  "#2DD4BF", // Teal
];

const PRESET_MINUTES = [25, 45, 60];

interface ScreenTimeViewProps {
  refreshToken: number;
  focusTimer: FocusTimerState;
  onStartPauseFocus: () => void;
  onResetFocus: () => void;
  onCompleteFocusEarly: () => void;
  onChangeFocusMode: (mode: FocusMode) => void;
  onChangeFocusMinutes: (minutes: number) => void;
  onChangeFocusLabel: (label: string) => void;
  onToast: (msg: string) => void;
}

function shortDateLabel(isoDate: string): string {
  const parts = isoDate.split("-");
  if (parts.length !== 3) return isoDate;
  return `${parts[1]}-${parts[2]}`;
}

export function ScreenTimeView({
  refreshToken,
  focusTimer,
  onStartPauseFocus,
  onResetFocus,
  onCompleteFocusEarly,
  onChangeFocusMode,
  onChangeFocusMinutes,
  onChangeFocusLabel,
  onToast,
}: ScreenTimeViewProps) {
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [data, setData] = useState<ScreenTimeDashboard | null>(null);
  const [customMinInput, setCustomMinInput] = useState(String(focusTimer.targetMinutes));

  const load = useCallback(async () => {
    try {
      const res = await api.getScreenTimeDashboard(selectedDate);
      setData(res);
    } catch (err) {
      onToast(`加载屏幕时间失败: ${String(err)}`);
    }
  }, [selectedDate, onToast]);

  useEffect(() => {
    void load();
  }, [load, refreshToken]);

  useEffect(() => {
    setCustomMinInput(String(focusTimer.targetMinutes));
  }, [focusTimer.targetMinutes]);

  const donutSegments = useMemo(() => {
    if (!data || data.total_active_sec <= 0 || data.top_apps.length === 0) return [];
    const top5 = data.top_apps.slice(0, 5);
    const top5Sum = top5.reduce((acc, a) => acc + a.duration_sec, 0);
    const otherSec = Math.max(0, data.total_active_sec - top5Sum);
    const slices = [
      ...top5.map((a, idx) => ({
        name: a.app_name,
        sec: a.duration_sec,
        color: CHART_PALETTE[idx % CHART_PALETTE.length],
      })),
      ...(otherSec > 0 ? [{ name: "其他", sec: otherSec, color: "#475569" }] : []),
    ];

    const r = 44;
    const circumference = 2 * Math.PI * r;
    let accRatio = 0;
    return slices.map((s) => {
      const ratio = s.sec / data.total_active_sec;
      const dash = ratio * circumference;
      const offset = -accRatio * circumference;
      accRatio += ratio;
      return {
        ...s,
        pct: Math.round(ratio * 100),
        dash,
        circumference,
        offset,
      };
    });
  }, [data]);

  const maxTrendSec = useMemo(() => {
    if (!data || data.trend_7d.length === 0) return 3600;
    return Math.max(600, ...data.trend_7d.map((d) => d.active_sec));
  }, [data]);

  // 番茄钟圆环进度计算
  const ringRadius = 64;
  const ringCirc = 2 * Math.PI * ringRadius;
  const focusProgress =
    focusTimer.mode === "countdown"
      ? 1 - focusTimer.remainingSec / Math.max(1, focusTimer.targetMinutes * 60)
      : (focusTimer.elapsedSec % 3600) / 3600;
  const ringOffset = ringCirc * (1 - Math.max(0, Math.min(1, focusProgress)));
  const clockText =
    focusTimer.mode === "countdown"
      ? formatClock(focusTimer.remainingSec)
      : formatClock(focusTimer.elapsedSec);

  const handleClearDay = async () => {
    if (!data) return;
    try {
      await api.clearScreenTimeForDate(data.selected_date);
      await load();
      onToast(`已清空 ${data.selected_date} 的应用使用记录`);
    } catch (err) {
      onToast(String(err));
    }
  };

  const topOne = data?.top_apps[0] ?? null;
  const topOnePct =
    topOne && data && data.total_active_sec > 0
      ? Math.round((topOne.duration_sec / data.total_active_sec) * 100)
      : 0;

  return (
    <div className="h-full p-4 grid grid-cols-12 gap-3.5 animate-fade-in overflow-hidden">
      {/* 左侧 8 列：屏幕时间可视化雷达 */}
      <div className="col-span-8 flex flex-col gap-3 min-h-0">
        {/* 顶部 3 张统计卡 */}
        <div className="grid grid-cols-3 gap-2.5 shrink-0">
          <div className="glass-panel rounded-xl px-3.5 py-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-slate-400">
                {selectedDate ? `${shortDateLabel(selectedDate)} 活跃时长` : "今日总活跃时长"}
              </span>
              <span
                className={`w-2 h-2 rounded-full ${
                  data?.is_idle ? "bg-amber-400" : "bg-emerald-400 animate-pulse"
                }`}
                title={data?.is_idle ? "超过 3 分钟无操作，已自动暂停计时" : "正在后台低耗采集中"}
              />
            </div>
            <div className="text-lg font-bold text-slate-100 mt-0.5">
              {formatDuration(data?.total_active_sec ?? 0)}
            </div>
            <div className="text-[10px] text-slate-400 truncate mt-0.5">
              {data?.is_idle
                ? "挂机暂停中（3分钟无键鼠操作）"
                : data?.current_app
                  ? `当前活跃：${data.current_app}`
                  : "后台每 4 秒自动采样"}
            </div>
          </div>

          <div className="glass-panel rounded-xl px-3.5 py-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-slate-400">专注累计时长</span>
              <Award className="w-3.5 h-3.5 text-violet-300" />
            </div>
            <div className="text-lg font-bold text-violet-200 mt-0.5">
              {formatDuration(data?.total_focus_sec ?? 0)}
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">
              已完成 {data?.focus_sessions_count ?? 0} 次专注番茄
            </div>
          </div>

          <div className="glass-panel rounded-xl px-3.5 py-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-slate-400">最常使用应用</span>
              <Clock className="w-3.5 h-3.5 text-emerald-300" />
            </div>
            <div className="text-lg font-bold text-emerald-200 truncate mt-0.5">
              {topOne ? topOne.app_name : "暂无记录"}
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">
              {topOne
                ? `${formatDurationShort(topOne.duration_sec)} · 占当日 ${topOnePct}%`
                : "切换窗口数秒后自动统计"}
            </div>
          </div>
        </div>

        {/* 中部双图：近 7 天柱状趋势 + 应用占比环形图 */}
        <div className="grid grid-cols-12 gap-3 shrink-0 h-44">
          {/* 近 7 天趋势柱状图 */}
          <div className="col-span-7 glass-panel rounded-xl p-3 flex flex-col justify-between">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-200">近 7 天活跃趋势</span>
              <span className="text-[10px] text-slate-500">点击柱子可切换查看当日明细</span>
            </div>

            <div className="flex-1 flex items-end justify-between gap-2 pt-3 pb-1">
              {(data?.trend_7d ?? []).map((pt, idx) => {
                const isSelected = data?.selected_date === pt.date;
                const isToday = idx === (data?.trend_7d.length ?? 1) - 1;
                const heightPct =
                  pt.active_sec > 0
                    ? Math.max(8, Math.round((pt.active_sec / maxTrendSec) * 100))
                    : 3;

                return (
                  <button
                    key={pt.date}
                    onClick={() => setSelectedDate(isToday ? null : pt.date)}
                    title={`${pt.date}：活跃 ${formatDuration(pt.active_sec)} / 专注 ${formatDuration(pt.focus_sec)}`}
                    className="flex-1 h-full flex flex-col items-center justify-end gap-1 group cursor-pointer"
                  >
                    <span
                      className={`text-[10px] transition ${
                        isSelected
                          ? "text-emerald-200 font-semibold"
                          : "text-slate-500 group-hover:text-slate-300"
                      }`}
                    >
                      {pt.active_sec > 0 ? formatDurationShort(pt.active_sec) : ""}
                    </span>
                    <div className="w-full max-w-[28px] flex-1 flex items-end bg-white/[0.04] rounded-lg overflow-hidden p-0.5">
                      <div
                        className="w-full rounded-md transition-all duration-300"
                        style={{
                          height: `${heightPct}%`,
                          background: isSelected
                            ? "linear-gradient(180deg, #6EE7B7 0%, #C4B5FD 100%)"
                            : "linear-gradient(180deg, rgba(110,231,183,0.55) 0%, rgba(196,181,253,0.45) 100%)",
                        }}
                      />
                    </div>
                    <span
                      className={`text-[10px] ${
                        isSelected ? "text-emerald-300 font-semibold" : "text-slate-400"
                      }`}
                    >
                      {isToday ? "今天" : shortDateLabel(pt.date)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 应用占比环形图 */}
          <div className="col-span-5 glass-panel rounded-xl p-3 flex flex-col justify-between">
            <span className="text-xs font-semibold text-slate-200">应用分布占比</span>
            <div className="flex items-center gap-3 flex-1 min-h-0">
              <div className="relative w-24 h-24 shrink-0">
                <svg viewBox="0 0 110 110" className="w-full h-full -rotate-90">
                  <circle
                    cx="55"
                    cy="55"
                    r="44"
                    fill="none"
                    stroke="rgba(255,255,255,0.07)"
                    strokeWidth="12"
                  />
                  {donutSegments.map((seg) => (
                    <circle
                      key={seg.name}
                      cx="55"
                      cy="55"
                      r="44"
                      fill="none"
                      stroke={seg.color}
                      strokeWidth="12"
                      strokeDasharray={`${seg.dash} ${seg.circumference}`}
                      strokeDashoffset={seg.offset}
                      strokeLinecap="butt"
                    />
                  ))}
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                  <span className="text-[11px] font-bold text-slate-100">
                    {formatDurationShort(data?.total_active_sec ?? 0)}
                  </span>
                  <span className="text-[9px] text-slate-500">总活跃</span>
                </div>
              </div>

              <div className="flex-1 min-w-0 space-y-1 overflow-hidden">
                {donutSegments.length === 0 ? (
                  <span className="text-[11px] text-slate-500">暂无分布数据</span>
                ) : (
                  donutSegments.slice(0, 5).map((seg) => (
                    <div
                      key={seg.name}
                      className="flex items-center justify-between gap-1.5 text-[11px]"
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: seg.color }}
                        />
                        <span className="text-slate-300 truncate">{seg.name}</span>
                      </div>
                      <span className="text-slate-400 font-mono shrink-0">{seg.pct}%</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>

        {/* 底部 Top 应用耗时排行榜 */}
        <div className="flex-1 min-h-0 glass-panel rounded-xl p-3 flex flex-col gap-2">
          <div className="flex items-center justify-between shrink-0">
            <div className="flex items-center gap-2">
              <Activity className="w-3.5 h-3.5 text-emerald-300" />
              <span className="text-xs font-semibold text-slate-200">
                Top 应用耗时排行（{data?.selected_date ?? "今天"}）
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => void load()}
                className="p-1.5 rounded-lg bg-white/[0.04] hover:bg-white/10 text-slate-400 hover:text-slate-200 cursor-pointer"
                title="立即刷新统计"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => void handleClearDay()}
                className="p-1.5 rounded-lg bg-white/[0.04] hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 cursor-pointer"
                title="清空当日统计数据"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto pr-1 space-y-2">
            {!data || data.top_apps.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-slate-500">
                正在无感记录你的活跃应用，稍等几秒即会显示排行…
              </div>
            ) : (
              data.top_apps.map((app, idx) => {
                const pct =
                  data.total_active_sec > 0
                    ? Math.max(1, Math.round((app.duration_sec / data.total_active_sec) * 100))
                    : 0;
                const barColor = CHART_PALETTE[idx % CHART_PALETTE.length];
                return (
                  <div key={app.app_name} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-5 h-5 rounded-md flex items-center justify-center text-[10px] font-bold shrink-0"
                          style={{
                            backgroundColor: `${barColor}22`,
                            color: barColor,
                          }}
                        >
                          {idx + 1}
                        </span>
                        <span className="font-medium text-slate-100 shrink-0">
                          {app.app_name}
                        </span>
                        {app.last_title && (
                          <span className="text-[11px] text-slate-500 truncate">
                            {app.last_title}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0 font-mono text-[11px]">
                        <span className="text-slate-200">{formatDuration(app.duration_sec)}</span>
                        <span className="text-slate-500 w-8 text-right">{pct}%</span>
                      </div>
                    </div>
                    <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{
                          width: `${pct}%`,
                          background: `linear-gradient(90deg, ${barColor}, #C4B5FD)`,
                        }}
                      />
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* 右侧 4 列：极简专注番茄钟 */}
      <div className="col-span-4 glass-panel rounded-2xl p-4 flex flex-col justify-between">
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <Timer className="w-4 h-4 text-emerald-300" />
              <h3 className="text-sm font-semibold text-slate-100">专注番茄钟</h3>
            </div>

            {/* 倒计时 / 正计时 切换 */}
            <div className="flex items-center p-0.5 rounded-lg bg-white/[0.05] border border-white/[0.08]">
              <button
                disabled={focusTimer.running}
                onClick={() => onChangeFocusMode("countdown")}
                className={`px-2 py-0.5 rounded-md text-[11px] cursor-pointer disabled:opacity-50 ${
                  focusTimer.mode === "countdown"
                    ? "bg-emerald-400/20 text-emerald-200 font-medium"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                倒计时
              </button>
              <button
                disabled={focusTimer.running}
                onClick={() => onChangeFocusMode("stopwatch")}
                className={`px-2 py-0.5 rounded-md text-[11px] cursor-pointer disabled:opacity-50 ${
                  focusTimer.mode === "stopwatch"
                    ? "bg-violet-400/25 text-violet-200 font-medium"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                正计时
              </button>
            </div>
          </div>

          {/* 时长预设（倒计时模式） */}
          {focusTimer.mode === "countdown" && (
            <div className="flex items-center gap-1.5">
              {PRESET_MINUTES.map((m) => (
                <button
                  key={m}
                  disabled={focusTimer.running}
                  onClick={() => onChangeFocusMinutes(m)}
                  className={`flex-1 py-1 rounded-lg text-xs border transition cursor-pointer disabled:opacity-45 ${
                    focusTimer.targetMinutes === m
                      ? "bg-emerald-400/18 border-emerald-300/45 text-emerald-200 font-medium"
                      : "bg-white/[0.03] border-white/[0.08] text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {m}m
                </button>
              ))}
              <input
                type="number"
                min={1}
                max={180}
                disabled={focusTimer.running}
                value={customMinInput}
                onChange={(e) => {
                  setCustomMinInput(e.target.value);
                  const n = Number(e.target.value);
                  if (!Number.isNaN(n) && n >= 1 && n <= 180) {
                    onChangeFocusMinutes(n);
                  }
                }}
                className="w-14 px-2 py-1 rounded-lg bg-white/[0.05] border border-white/10 text-xs text-center text-slate-100 focus:outline-none focus:border-emerald-300/50 disabled:opacity-45"
                title="自定义分钟数"
              />
            </div>
          )}

          {/* 专注任务标签 */}
          <input
            value={focusTimer.label}
            onChange={(e) => onChangeFocusLabel(e.target.value)}
            placeholder="本次专注目标（可选，如：写代码 / 读论文）"
            className="w-full px-3 py-1.5 rounded-xl bg-white/[0.05] border border-white/10 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-violet-300/50"
          />
        </div>

        {/* 中央薄荷紫丁香进度圆环 */}
        <div className="flex flex-col items-center justify-center my-2">
          <div className="relative w-40 h-40">
            <svg viewBox="0 0 150 150" className="w-full h-full -rotate-90">
              <defs>
                <linearGradient id="mintLilacRing" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#6EE7B7" />
                  <stop offset="100%" stopColor="#C4B5FD" />
                </linearGradient>
              </defs>
              <circle
                cx="75"
                cy="75"
                r={ringRadius}
                fill="none"
                stroke="rgba(255,255,255,0.08)"
                strokeWidth="8"
              />
              <circle
                cx="75"
                cy="75"
                r={ringRadius}
                fill="none"
                stroke="url(#mintLilacRing)"
                strokeWidth="8"
                strokeLinecap="round"
                strokeDasharray={ringCirc}
                strokeDashoffset={ringOffset}
                className="transition-all duration-500"
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-3xl font-mono font-bold tracking-tight text-slate-100">
                {clockText}
              </span>
              <span className="text-[11px] text-slate-400 mt-1">
                {focusTimer.running
                  ? "专注进行中 · 托盘同步"
                  : focusTimer.mode === "countdown"
                    ? `目标 ${focusTimer.targetMinutes} 分钟`
                    : "自由正计时模式"}
              </span>
            </div>
          </div>
        </div>

        {/* 底部控制按钮 */}
        <div className="space-y-2.5">
          <div className="flex items-center gap-2">
            <button
              onClick={onStartPauseFocus}
              className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-xs mint-lilac-btn cursor-pointer shadow-sm shadow-emerald-400/20"
            >
              {focusTimer.running ? (
                <>
                  <Pause className="w-4 h-4" />
                  <span>暂停专注</span>
                </>
              ) : (
                <>
                  <Play className="w-4 h-4" />
                  <span>{focusTimer.elapsedSec > 0 ? "继续专注" : "开始专注"}</span>
                </>
              )}
            </button>

            <button
              onClick={onResetFocus}
              title="重置计时器"
              className="p-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-slate-300 cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
          </div>

          {focusTimer.elapsedSec >= 60 && (
            <button
              onClick={onCompleteFocusEarly}
              className="w-full flex items-center justify-center gap-1.5 py-2 rounded-xl text-xs bg-violet-500/20 hover:bg-violet-500/30 border border-violet-300/40 text-violet-200 font-medium cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>完成并计入今日专注 ({Math.floor(focusTimer.elapsedSec / 60)} 分钟)</span>
            </button>
          )}

          <p className="text-[10px] text-slate-500 text-center leading-relaxed">
            切换页面或最小化到托盘均不中断计时，完成后自动发送系统通知并记入今日专注统计。
          </p>
        </div>
      </div>
    </div>
  );
}
