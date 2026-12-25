export interface TagItem {
  id: number;
  name: string;
  color: string;
}

export interface ClipboardItem {
  id: number;
  content_type: "text" | "html" | "image" | "file";
  content_text: string;
  html_content: string;
  file_path: string;
  content_hash: string;
  source_app: string;
  is_pinned: boolean;
  is_sensitive: boolean;
  use_count: number;
  created_at: string;
  updated_at: string;
  tags: TagItem[];
}

export type SubscriptionCategory = "vpn" | "other";

export interface SubscriptionItem {
  id: number;
  name: string;
  category: string;
  expire_date: string;
  cycle_days: number;
  price: number;
  url: string;
  sub_url: string;
  used_traffic: number;
  total_traffic: number;
  remind_days: number;
  notes: string;
  updated_at: string;
}

export interface SubscriptionInput {
  id?: number | null;
  name: string;
  category: SubscriptionCategory;
  expire_date: string;
  cycle_days: number;
  price: number;
  url: string;
  sub_url: string;
  used_traffic: number;
  total_traffic: number;
  remind_days: number;
  notes: string;
}

export interface ExpiryAlert {
  id: number;
  name: string;
  days_left: number;
  expire_date: string;
}

export interface DetectedConfigFile {
  client: string;
  path: string;
}

export interface ScannedProxyCandidate {
  name: string;
  sub_url: string;
  home_url: string;
  used_traffic: number;
  total_traffic: number;
  expire_date: string;
  client: string;
  is_current: boolean;
  already_added: boolean;
}

export interface ScanLocalProxiesResult {
  detected_files: DetectedConfigFile[];
  candidates: ScannedProxyCandidate[];
}

export interface SyncLocalProxiesResult {
  synced_count: number;
  created_count: number;
  updated_count: number;
  detected_files: DetectedConfigFile[];
  subscriptions: SubscriptionItem[];
}

export interface AppSettings {
  hotkey_clipboard: string;
  hotkey_plain_paste: string;
  hotkey_shelf_drawer: string;
  clipboard_max_items: number;
  mask_sensitive: boolean;
  proxy_url: string;
  proxy_config_path: string;
  autostart: boolean;
  gemini_api_key: string;
  gemini_model: string;
}

export interface ShelfItem {
  id: number;
  file_path: string;
  file_name: string;
  is_dir: boolean;
  file_size: number;
  ext: string;
  exists: boolean;
  added_at: string;
}

export type ActiveTab = "clipboard" | "shelf" | "monitor" | "settings";
