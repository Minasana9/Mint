import { listen } from "@tauri-apps/api/event";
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
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [alertCount, setAlertCount] = useState(0);
  const [shelfCount, setShelfCount] = useState(0);
  const [refreshToken, setRefreshToken] = useState(0);
  const [shelfToken, setShelfToken] = useState(0);
  const [summonToken, setSummonToken] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<number | null>(null);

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
    <div className="w-screen h-screen p-0.5 bg-transparent">
      <div className="relative w-full h-full rounded-2xl glass-window flex flex-col overflow-hidden shadow-2xl">
        {/* 顶部 Mint & Lilac 微光饰条 */}
        <div className="h-[2px] w-full mint-lilac-gradient opacity-80 shrink-0" />

        <TitleBar
          activeTab={activeTab}
          onTabChange={setActiveTab}
          alertCount={alertCount}
          shelfCount={shelfCount}
          hotkeyLabel={settings.hotkey_clipboard}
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
          {activeTab === "shelf" && (
            <FileShelfView
              refreshToken={shelfToken}
              drawerHotkey={settings.hotkey_shelf_drawer}
              onCountChanged={setShelfCount}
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
