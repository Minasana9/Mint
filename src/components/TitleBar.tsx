import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  Activity,
  ClipboardList,
  Minus,
  Radar,
  Settings,
  Sparkles,
  Timer,
  X,
} from "lucide-react";
import { formatClock } from "../lib/format";
import type { ActiveTab, FocusTimerState } from "../types";

interface TitleBarProps {
  activeTab: ActiveTab;
  onTabChange: (tab: ActiveTab) => void;
  alertCount: number;
  hotkeyLabel: string;
  focusTimer: FocusTimerState;
}

export function TitleBar({
  activeTab,
  onTabChange,
  alertCount,
  hotkeyLabel,
  focusTimer,
}: TitleBarProps) {
  const handleMinimize = () => {
    void getCurrentWindow().minimize();
  };

  const handleHideToTray = () => {
    void getCurrentWindow().hide();
  };

  const tabs: { id: ActiveTab; label: string; icon: typeof ClipboardList; badge?: number }[] = [
    { id: "clipboard", label: "超级剪贴板", icon: ClipboardList },
    { id: "monitor", label: "代理监控", icon: Radar, badge: alertCount },
    { id: "screentime", label: "屏幕时间", icon: Activity },
    { id: "settings", label: "设置", icon: Settings },
  ];

  const liveFocusClock =
    focusTimer.mode === "countdown"
      ? formatClock(focusTimer.remainingSec)
      : formatClock(focusTimer.elapsedSec);

  return (
    <header
      data-tauri-drag-region
      className="flex items-center justify-between px-4 h-12 border-b border-white/[0.07] select-none shrink-0"
    >
      {/* 左侧品牌 */}
      <div data-tauri-drag-region className="flex items-center gap-2.5">
        <div className="w-7 h-7 rounded-lg mint-lilac-gradient flex items-center justify-center shadow-sm shadow-emerald-400/20">
          <Sparkles className="w-4 h-4 text-slate-950" strokeWidth={2.4} />
        </div>
        <div data-tauri-drag-region className="flex items-baseline gap-2">
          <span className="font-bold text-sm tracking-wide bg-gradient-to-r from-emerald-300 via-teal-200 to-violet-300 bg-clip-text text-transparent">
            MintLilac
          </span>
          <span className="text-[11px] text-slate-400/80 hidden md:inline">
            {hotkeyLabel || "Alt+V"}
          </span>
        </div>
      </div>

      {/* 中间胶囊 Tab 切换 */}
      <nav className="flex items-center gap-1 p-1 rounded-xl bg-white/[0.04] border border-white/[0.06]">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => onTabChange(tab.id)}
              className={`relative flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                active
                  ? "bg-gradient-to-r from-emerald-400/20 to-violet-400/25 text-emerald-200 border border-emerald-300/30 shadow-sm"
                  : "text-slate-400 hover:text-slate-200 hover:bg-white/[0.05] border border-transparent"
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
              {tab.badge !== undefined && tab.badge > 0 && (
                <span className="ml-0.5 flex items-center justify-center min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-[10px] font-bold text-white shadow-sm shadow-rose-500/50">
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* 右侧专注运行胶囊 + 最小化/收起到托盘 */}
      <div className="flex items-center gap-1.5">
        {focusTimer.running && activeTab !== "screentime" && (
          <button
            onClick={() => onTabChange("screentime")}
            className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-400/18 border border-emerald-300/40 text-[11px] font-mono font-semibold text-emerald-200 hover:bg-emerald-400/28 transition cursor-pointer"
            title="点击返回专注计时器"
          >
            <Timer className="w-3 h-3 animate-pulse" />
            <span>{liveFocusClock}</span>
          </button>
        )}

        <button
          onClick={handleMinimize}
          title="最小化"
          className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-100 hover:bg-white/[0.08] transition cursor-pointer"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={handleHideToTray}
          title="隐藏到系统托盘"
          className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-400 hover:text-rose-300 hover:bg-rose-500/15 transition cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </header>
  );
}
