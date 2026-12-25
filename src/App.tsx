import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useRef, useState } from "react";
import { ClipboardView } from "./components/ClipboardView";
import { ScreenTimeView } from "./components/ScreenTimeView";
import { SettingsView } from "./components/SettingsView";
import { SubscriptionView } from "./components/SubscriptionView";
import { TitleBar } from "./components/TitleBar";
import { api } from "./lib/api";
import { formatClock } from "./lib/format";
import type {
  ActiveTab,
  AppSettings,
  ExpiryAlert,
  FocusMode,
  FocusTimerState,
} from "./types";

const DEFAULT_SETTINGS: AppSettings = {
  hotkey_clipboard: "Alt+V",
  hotkey_plain_paste: "Alt+Shift+V",
  clipboard_max_items: 500,
  mask_sensitive: true,
  proxy_url: "",
  proxy_config_path: "",
  autostart: false,
  gemini_api_key: "",
  gemini_model: "gemini-2.5-flash",
};

const INITIAL_FOCUS: FocusTimerState = {
  mode: "countdown",
  targetMinutes: 25,
  remainingSec: 25 * 60,
  elapsedSec: 0,
  running: false,
  label: "",
};

export function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>("clipboard");
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [alertCount, setAlertCount] = useState(0);
  const [refreshToken, setRefreshToken] = useState(0);
  const [screenTimeToken, setScreenTimeToken] = useState(0);
  const [summonToken, setSummonToken] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<number | null>(null);

  // 顶层维护专注番茄钟状态，切 Tab / 隐藏至托盘都不中断计时
  const [focusTimer, setFocusTimer] = useState<FocusTimerState>(INITIAL_FOCUS);
  const focusRef = useRef<FocusTimerState>(INITIAL_FOCUS);
  focusRef.current = focusTimer;

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  const refreshAlerts = useCallback(async () => {
    try {
      const alerts = await api.getExpiryAlerts();
      setAlertCount(alerts.length);
    } catch {
      // ignore
    }
  }, []);

  const finishFocusSession = useCallback(
    async (durationSec: number, mode: FocusMode, label: string) => {
      try {
        await api.recordFocusSession(durationSec, mode, label);
        await api.notifyFocusDone(durationSec, label);
        await api.setTrayFocusStatus(null);
        setScreenTimeToken((n) => n + 1);
        showToast(`专注完成！已计入 ${Math.max(1, Math.round(durationSec / 60))} 分钟`);
      } catch (err) {
        showToast(`记录专注失败: ${String(err)}`);
      }
    },
    [showToast],
  );

  // 番茄钟每秒滴答 + 每 10 秒同步一次托盘 Tooltip
  useEffect(() => {
    if (!focusTimer.running) {
      void api.setTrayFocusStatus(null).catch(() => {});
      return;
    }

    const syncTray = (st: FocusTimerState) => {
      const clock =
        st.mode === "countdown" ? formatClock(st.remainingSec) : formatClock(st.elapsedSec);
      const tag = st.label.trim() ? `「${st.label.trim()}」` : "";
      void api.setTrayFocusStatus(`专注中${tag} ${clock}`).catch(() => {});
    };

    syncTray(focusRef.current);

    const timer = window.setInterval(() => {
      const cur = focusRef.current;
      if (!cur.running) return;

      if (cur.mode === "countdown") {
        const nextRem = cur.remainingSec - 1;
        const nextElapsed = cur.elapsedSec + 1;
        if (nextRem <= 0) {
          const doneSec = cur.targetMinutes * 60;
          setFocusTimer({
            ...cur,
            running: false,
            remainingSec: cur.targetMinutes * 60,
            elapsedSec: 0,
          });
          void finishFocusSession(doneSec, "countdown", cur.label);
        } else {
          const next = { ...cur, remainingSec: nextRem, elapsedSec: nextElapsed };
          setFocusTimer(next);
          if (nextElapsed % 10 === 0) syncTray(next);
        }
      } else {
        const nextElapsed = cur.elapsedSec + 1;
        const next = { ...cur, elapsedSec: nextElapsed };
        setFocusTimer(next);
        if (nextElapsed % 10 === 0) syncTray(next);
      }
    }, 1000);

    return () => window.clearInterval(timer);
  }, [focusTimer.running, finishFocusSession]);

  useEffect(() => {
    void api
      .getSettings()
      .then(setSettings)
      .catch(() => {});
    void refreshAlerts();

    const unlistenPromises = [
      listen<number>("clipboard-updated", () => {
        setRefreshToken((n) => n + 1);
      }),
      listen<boolean>("screen-time-updated", () => {
        setScreenTimeToken((n) => n + 1);
      }),
      listen<boolean>("window-summoned", () => {
        setSummonToken((n) => n + 1);
      }),
      listen<string>("switch-tab", (e) => {
        const next = e.payload;
        if (
          next === "clipboard" ||
          next === "monitor" ||
          next === "screentime" ||
          next === "settings"
        ) {
          setActiveTab(next);
        }
      }),
      listen<ExpiryAlert[]>("expiry-alerts", (e) => {
        setAlertCount(e.payload.length);
      }),
    ];

    return () => {
      void Promise.all(unlistenPromises).then((fns) => fns.forEach((fn) => fn()));
    };
  }, [refreshAlerts]);

  const handleStartPauseFocus = () => {
    setFocusTimer((prev) => {
      const nextRunning = !prev.running;
      if (nextRunning && prev.elapsedSec === 0) {
        showToast("已开启专注计时，切到后台也会持续运行并在托盘显示进度");
      }
      return { ...prev, running: nextRunning };
    });
  };

  const handleResetFocus = () => {
    setFocusTimer((prev) => ({
      ...prev,
      running: false,
      remainingSec: prev.targetMinutes * 60,
      elapsedSec: 0,
    }));
    void api.setTrayFocusStatus(null).catch(() => {});
  };

  const handleCompleteFocusEarly = () => {
    const cur = focusRef.current;
    if (cur.elapsedSec < 60) return;
    const doneSec = cur.elapsedSec;
    setFocusTimer((prev) => ({
      ...prev,
      running: false,
      remainingSec: prev.targetMinutes * 60,
      elapsedSec: 0,
    }));
    void finishFocusSession(doneSec, cur.mode, cur.label);
  };

  const handleChangeFocusMode = (mode: FocusMode) => {
    setFocusTimer((prev) => ({
      ...prev,
      mode,
      running: false,
      remainingSec: prev.targetMinutes * 60,
      elapsedSec: 0,
    }));
  };

  const handleChangeFocusMinutes = (minutes: number) => {
    const clamped = Math.max(1, Math.min(180, Math.round(minutes)));
    setFocusTimer((prev) => ({
      ...prev,
      targetMinutes: clamped,
      remainingSec: clamped * 60,
      elapsedSec: 0,
      running: false,
    }));
  };

  return (
    <div className="w-screen h-screen p-0.5 bg-transparent">
      <div className="relative w-full h-full rounded-2xl glass-window flex flex-col overflow-hidden shadow-2xl">
        {/* 顶部 Mint & Lilac 微光饰条 */}
        <div className="h-[2px] w-full mint-lilac-gradient opacity-80 shrink-0" />

        <TitleBar
          activeTab={activeTab}
          onTabChange={setActiveTab}
          alertCount={alertCount}
          hotkeyLabel={settings.hotkey_clipboard}
          focusTimer={focusTimer}
        />

        <main className="flex-1 min-h-0 overflow-hidden">
          {activeTab === "clipboard" && (
            <ClipboardView
              settings={settings}
              refreshToken={refreshToken}
              summonToken={summonToken}
              onToast={showToast}
            />
          )}
          {activeTab === "monitor" && (
            <SubscriptionView
              settings={settings}
              onSettingsUpdated={setSettings}
              onAlertsUpdated={() => void refreshAlerts()}
              onToast={showToast}
            />
          )}
          {activeTab === "screentime" && (
            <ScreenTimeView
              refreshToken={screenTimeToken}
              focusTimer={focusTimer}
              onStartPauseFocus={handleStartPauseFocus}
              onResetFocus={handleResetFocus}
              onCompleteFocusEarly={handleCompleteFocusEarly}
              onChangeFocusMode={handleChangeFocusMode}
              onChangeFocusMinutes={handleChangeFocusMinutes}
              onChangeFocusLabel={(label) => setFocusTimer((p) => ({ ...p, label }))}
              onToast={showToast}
            />
          )}
          {activeTab === "settings" && (
            <SettingsView
              settings={settings}
              onSettingsUpdated={setSettings}
              onToast={showToast}
            />
          )}
        </main>

        {toast && (
          <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-xl bg-slate-950/92 border border-emerald-300/40 text-xs text-emerald-200 shadow-xl animate-fade-in">
            {toast}
          </div>
        )}
      </div>
    </div>
  );
}

export default App;
