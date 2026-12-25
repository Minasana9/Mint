import { invoke } from "@tauri-apps/api/core";
import type {
  AppSettings,
  ClipboardItem,
  DetectedConfigFile,
  ExpiryAlert,
  ScanLocalProxiesResult,
  ScannedProxyCandidate,
  ScreenTimeDashboard,
  SubscriptionInput,
  SubscriptionItem,
  SyncLocalProxiesResult,
  TagItem,
} from "../types";

export const api = {
  // Clipboard
  listClipboardItems: (params: {
    search: string;
    contentType: string;
    tagId: number | null;
    pinnedOnly: boolean;
    limit?: number;
  }) =>
    invoke<ClipboardItem[]>("list_clipboard_items", {
      search: params.search,
      contentType: params.contentType,
      tagId: params.tagId,
      pinnedOnly: params.pinnedOnly,
      limit: params.limit ?? 250,
    }),

  getClipboardItem: (itemId: number) =>
    invoke<ClipboardItem | null>("get_clipboard_item", { itemId }),

  readImageDataUrl: (path: string) =>
    invoke<string>("read_image_data_url", { path }),

  togglePinItem: (itemId: number) =>
    invoke<boolean>("toggle_pin_item", { itemId }),

  deleteClipboardItem: (itemId: number) =>
    invoke<boolean>("delete_clipboard_item", { itemId }),

  clearUnpinnedItems: () => invoke<number>("clear_unpinned_items"),

  copyClipboardItem: (itemId: number, plainTextOnly = false) =>
    invoke<void>("copy_clipboard_item", { itemId, plainTextOnly }),

  pasteClipboardItem: (itemId: number, plainTextOnly = false, hideMain = true) =>
    invoke<void>("paste_clipboard_item", { itemId, plainTextOnly, hideMain }),

  openPinWindow: (itemId: number) =>
    invoke<void>("open_pin_window", { itemId }),

  revealInExplorer: (path: string) =>
    invoke<void>("reveal_in_explorer", { path }),

  // Tags
  listTags: () => invoke<TagItem[]>("list_tags"),
  createTag: (name: string, color: string) =>
    invoke<TagItem>("create_tag", { name, color }),
  deleteTag: (tagId: number) => invoke<void>("delete_tag", { tagId }),
  toggleItemTag: (itemId: number, tagId: number) =>
    invoke<boolean>("toggle_item_tag", { itemId, tagId }),

  // Subscriptions
  listSubscriptions: () => invoke<SubscriptionItem[]>("list_subscriptions"),
  saveSubscription: (input: SubscriptionInput) =>
    invoke<SubscriptionItem>("save_subscription", { input }),
  deleteSubscription: (id: number) => invoke<void>("delete_subscription", { id }),
  renewSubscription: (id: number) =>
    invoke<SubscriptionItem>("renew_subscription", { id }),
  syncSubscriptionUsage: (id: number) =>
    invoke<SubscriptionItem>("sync_subscription_usage", { id }),
  updateSubscriptionUrl: (id: number, url: string) =>
    invoke<SubscriptionItem>("update_subscription_url", { id, url }),
  getExpiryAlerts: () => invoke<ExpiryAlert[]>("get_expiry_alerts"),
  detectLocalProxyFiles: () =>
    invoke<DetectedConfigFile[]>("detect_local_proxy_files"),
  scanLocalProxies: () =>
    invoke<ScanLocalProxiesResult>("scan_local_proxies_cmd"),
  importSelectedProxies: (selected: Omit<ScannedProxyCandidate, "already_added">[]) =>
    invoke<SyncLocalProxiesResult>("import_selected_proxies", { selected }),
  setProxyConfigPath: (path: string) =>
    invoke<void>("set_proxy_config_path", { path }),

  // Screen Time & Focus Radar
  getScreenTimeDashboard: (date?: string | null) =>
    invoke<ScreenTimeDashboard>("get_screen_time_dashboard", { date: date ?? null }),
  recordFocusSession: (durationSec: number, mode: string, label: string) =>
    invoke<void>("record_focus_session", { durationSec, mode, label }),
  clearScreenTimeForDate: (date: string) =>
    invoke<void>("clear_screen_time_for_date", { date }),
  setTrayFocusStatus: (text: string | null) =>
    invoke<void>("set_tray_focus_status", { text }),
  notifyFocusDone: (durationSec: number, label: string) =>
    invoke<void>("notify_focus_done", { durationSec, label }),

  // Settings
  getSettings: () => invoke<AppSettings>("get_settings"),
  getDbPath: () => invoke<string>("get_db_path"),
  saveSettings: (settings: AppSettings) =>
    invoke<string>("save_settings", { settings }),
};
