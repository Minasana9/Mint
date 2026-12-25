import { getCurrentWindow } from "@tauri-apps/api/window";
import { motion } from "framer-motion";
import {
  ClipboardList,
  Inbox,
  Minus,
  Moon,
  Radar,
  Settings,
  Sun,
  X,
} from "lucide-react";
import type { ActiveTab } from "../types";

interface TitleBarProps {
  activeTab: ActiveTab;
  onTabChange: (tab: ActiveTab) => void;
  alertCount: number;
  shelfCount: number;
  theme: "light" | "dark";
  onToggleTheme: () => void;
}

export function TitleBar({
  activeTab,
  onTabChange,
  alertCount,
  shelfCount,
  theme,
  onToggleTheme,
}: TitleBarProps) {
  const handleMinimize = () => {
    void getCurrentWindow().minimize();
  };

  const handleHideToTray = () => {
    void getCurrentWindow().hide();
  };

  const tabs: {
    id: ActiveTab;
    label: string;
    icon: typeof ClipboardList;
    badge?: number;
    badgeTone?: "danger" | "mint";
  }[] = [
    { id: "clipboard", label: "剪贴板", icon: ClipboardList },
    { id: "shelf", label: "暂存", icon: Inbox, badge: shelfCount, badgeTone: "mint" },
    { id: "monitor", label: "监控", icon: Radar, badge: alertCount, badgeTone: "danger" },
    { id: "settings", label: "设置", icon: Settings },
  ];

  return (
    <header
      data-tauri-drag-region
      className="flex items-center justify-between px-3 pt-2.5 pb-1.5 gap-1.5 select-none shrink-0"
    >
      {/* 左侧薄荷绿+丁香紫双圆点品牌徽标（全程固定尺寸不跳动） */}
      <div data-tauri-drag-region className="flex items-center gap-1.5 shrink-0">
        <div
          data-tauri-drag-region
          className="w-7 h-7 rounded-full liquid-glass flex items-center justify-center shrink-0"
          title="MintLilac"
        >
          <span className="w-2.5 h-2.5 rounded-full bg-[#10B981] -mr-0.5 opacity-95" />
          <span className="w-2.5 h-2.5 rounded-full bg-[#8B5CF6] -ml-0.5 opacity-85" />
        </div>
      </div>

      {/* 中央高级 Segmented Control 悬浮胶囊导航（layoutId="nav-pill" 弹性滑块 + 薄荷紫柔和渐变） */}
      <nav className="nav-capsule-track flex items-center gap-0.5 shrink-0">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <motion.button
              key={tab.id}
              whileTap={{ scale: 0.97 }}
              onClick={() => onTabChange(tab.id)}
              className={`relative flex items-center gap-1 px-2.5 py-1 rounded-full text-[11.5px] font-medium transition-colors duration-200 cursor-pointer z-10 whitespace-nowrap ${
                active
                  ? "text-[var(--ink-primary)] font-semibold"
                  : "text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
              }`}
            >
              {active && (
                <motion.div
                  layoutId="nav-pill"
                  transition={{ type: "spring", stiffness: 380, damping: 30 }}
                  className="absolute inset-0 rounded-full nav-pill-active -z-10"
                />
              )}
              <Icon
                className={`w-3.5 h-3.5 shrink-0 transition-colors duration-200 ${
                  active ? "text-[var(--lilac-meta)]" : "text-[var(--ink-muted)]"
                }`}
                strokeWidth={active ? 2.2 : 1.85}
              />
              <span>{tab.label}</span>
              {tab.badge !== undefined && tab.badge > 0 && (
                <span
                  className={`flex items-center justify-center min-w-[14px] h-[14px] px-1 rounded-full text-[9px] font-semibold num-display ${
                    tab.badgeTone === "danger"
                      ? "bg-rose-500 text-white"
                      : "bg-[var(--lilac-soft)] text-[var(--lilac-ink)]"
                  }`}
                >
                  {tab.badge}
                </span>
              )}
            </motion.button>
          );
        })}
      </nav>

      {/* 右侧浅深主题切换 + 窗口控制按钮 */}
      <div className="flex items-center gap-0.5 shrink-0">
        <motion.button
          whileTap={{ scale: 0.97 }}
          onClick={onToggleTheme}
          title={theme === "light" ? "切换深色模式" : "切换浅色模式"}
          className="w-6.5 h-6.5 rounded-full hover:bg-[var(--surface-subtle)] flex items-center justify-center text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] transition cursor-pointer"
        >
          {theme === "light" ? (
            <Moon className="w-3.5 h-3.5" strokeWidth={2} />
          ) : (
            <Sun className="w-3.5 h-3.5 text-[#FBBF24]" strokeWidth={2} />
          )}
        </motion.button>

        <motion.button
          whileTap={{ scale: 0.97 }}
          onClick={handleMinimize}
          title="最小化"
          className="w-6.5 h-6.5 rounded-full hover:bg-[var(--surface-subtle)] flex items-center justify-center text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] transition cursor-pointer"
        >
          <Minus className="w-3.5 h-3.5" strokeWidth={2} />
        </motion.button>

        <motion.button
          whileTap={{ scale: 0.97 }}
          onClick={handleHideToTray}
          title="收起到系统托盘"
          className="w-6.5 h-6.5 rounded-full hover:bg-rose-500/12 flex items-center justify-center text-[var(--ink-secondary)] hover:text-rose-500 transition cursor-pointer"
        >
          <X className="w-3.5 h-3.5" strokeWidth={2} />
        </motion.button>
      </div>
    </header>
  );
}
