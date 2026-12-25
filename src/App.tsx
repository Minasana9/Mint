import { listen } from "@tauri-apps/api/event";
import { AnimatePresence, motion } from "framer-motion";
import { useCallback, useEffect, useRef, useState } from "react";
import { ClipboardView } from "./components/ClipboardView";
import { FileShelfView } from "./components/FileShelfView";
import { SettingsView } from "./components/SettingsView";
import { SubscriptionView } from "./components/SubscriptionView";
import { TitleBar } from "./components/TitleBar";
import { api } from "./lib/api";
import type { ActiveTab, AppSettings, ExpiryAlert } from "./types";

const DEFAULT_SETTINGS: AppSettings = {
  hotkey_clipboard: "Alt+V",
  hotkey_plain_paste: "Alt+Shift+V",
  hotkey_shelf_drawer: "Alt+D",
  clipboard_max_items: 500,
  mask_sensitive: true,
  proxy_url: "",
  proxy_config_path: "",
  autostart: false,
  gemini_api_key: "",
  gemini_model: "gemini-2.5-flash",
};

export function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>("clipboard");
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    try {
      return localStorage.getItem("mintlilac-theme") === "dark" ? "dark" : "light";
    } catch {
      return "light";
    }
  });
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [alertCount, setAlertCount] = useState(0);
  const [shelfCount, setShelfCount] = useState(0);
  const [refreshToken, setRefreshToken] = useState(0);
  const [shelfToken, setShelfToken] = useState(0);
  const [summonToken, setSummonToken] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<number | null>(null);

  // 同步浅色/深色主题到根元素并持久化
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("mintlilac-theme", theme);
    } catch {
      // ignore
    }
  }, [theme]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 2800);
  }, []);

  const refreshAlerts = useCallback(async () => {
    try {
      const alerts = await api.getExpiryAlerts();
      setAlertCount(alerts.length);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void api
      .getSettings()
      .then(setSettings)
      .catch(() => {});
    void api
      .listShelfItems()
      .then((list) => setShelfCount(list.length))
      .catch(() => {});
    void refreshAlerts();

    const unlistenPromises = [
      listen<number>("clipboard-updated", () => {
        setRefreshToken((n) => n + 1);
      }),
      listen<boolean>("shelf-updated", () => {
        setShelfToken((n) => n + 1);
        void api
          .listShelfItems()
          .then((list) => setShelfCount(list.length))
          .catch(() => {});
      }),
      listen<boolean>("window-summoned", () => {
        setSummonToken((n) => n + 1);
      }),
      listen<string>("switch-tab", (e) => {
        const next = e.payload;
        if (
          next === "clipboard" ||
          next === "shelf" ||
          next === "monitor" ||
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

  return (
    <div className="relative w-screen h-screen misa-window flex flex-col overflow-hidden">
      <TitleBar
        activeTab={activeTab}
        onTabChange={setActiveTab}
        alertCount={alertCount}
        shelfCount={shelfCount}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === "light" ? "dark" : "light"))}
      />

      <main className="flex-1 min-h-0 overflow-hidden relative">
        {activeTab === "clipboard" && (
          <div className="h-full">
            <ClipboardView
              settings={settings}
              refreshToken={refreshToken}
              summonToken={summonToken}
              onToast={showToast}
            />
          </div>
        )}

        {activeTab === "shelf" && (
          <div className="h-full">
            <FileShelfView
              refreshToken={shelfToken}
              drawerHotkey={settings.hotkey_shelf_drawer}
              onCountChanged={setShelfCount}
              onToast={showToast}
            />
          </div>
        )}

        {activeTab === "monitor" && (
          <div className="h-full">
            <SubscriptionView
              settings={settings}
              onSettingsUpdated={setSettings}
              onAlertsUpdated={() => void refreshAlerts()}
              onToast={showToast}
            />
          </div>
        )}

        {activeTab === "settings" && (
          <div className="h-full">
            <SettingsView
              settings={settings}
              onSettingsUpdated={setSettings}
              onToast={showToast}
            />
          </div>
        )}
      </main>

      {/* 极简底部提示气泡 */}
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: 10, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.96 }}
            transition={{ type: "spring", stiffness: 320, damping: 28 }}
            className="absolute bottom-4 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#1A1D24] text-xs font-medium text-white shadow-[0_10px_28px_-6px_rgba(15,23,42,0.38)] whitespace-nowrap max-w-[90%]"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-[#34D399] shrink-0" />
            <span className="truncate">{toast}</span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default App;
