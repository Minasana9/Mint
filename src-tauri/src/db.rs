use chrono::{Duration, Local, NaiveDate, Utc};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

const SCHEMA_SQL: &str = r#"
CREATE TABLE IF NOT EXISTS subscriptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'other'
        CHECK(category IN ('vpn', 'ai', 'api', 'other')),
    expire_date TEXT,
    cycle_days INTEGER NOT NULL DEFAULT 30,
    price REAL NOT NULL DEFAULT 0.0,
    url TEXT NOT NULL DEFAULT '',
    sub_url TEXT NOT NULL DEFAULT '',
    used_traffic INTEGER NOT NULL DEFAULT 0,
    total_traffic INTEGER NOT NULL DEFAULT 0,
    remind_days INTEGER NOT NULL DEFAULT 7,
    notes TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS clipboard_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    content_type TEXT NOT NULL
        CHECK(content_type IN ('text', 'html', 'image', 'file')),
    content_text TEXT NOT NULL DEFAULT '',
    html_content TEXT NOT NULL DEFAULT '',
    file_path TEXT NOT NULL DEFAULT '',
    content_hash TEXT NOT NULL UNIQUE,
    source_app TEXT NOT NULL DEFAULT '',
    is_pinned INTEGER NOT NULL DEFAULT 0,
    is_sensitive INTEGER NOT NULL DEFAULT 0,
    use_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tags (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    color TEXT NOT NULL DEFAULT '#C4B5FD'
);

CREATE TABLE IF NOT EXISTS clipboard_item_tags (
    item_id INTEGER NOT NULL,
    tag_id INTEGER NOT NULL,
    PRIMARY KEY (item_id, tag_id),
    FOREIGN KEY (item_id) REFERENCES clipboard_items(id) ON DELETE CASCADE,
    FOREIGN KEY (tag_id) REFERENCES tags(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_usage (
    date TEXT NOT NULL,
    app_name TEXT NOT NULL,
    last_title TEXT NOT NULL DEFAULT '',
    duration_sec INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (date, app_name)
);

CREATE TABLE IF NOT EXISTS focus_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date TEXT NOT NULL,
    duration_sec INTEGER NOT NULL,
    mode TEXT NOT NULL DEFAULT 'pomodoro',
    label TEXT NOT NULL DEFAULT '',
    completed_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_subscriptions_expire ON subscriptions(expire_date);
CREATE INDEX IF NOT EXISTS idx_clipboard_pinned_updated ON clipboard_items(is_pinned DESC, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_clipboard_type ON clipboard_items(content_type);
CREATE INDEX IF NOT EXISTS idx_clipboard_item_tags_tag ON clipboard_item_tags(tag_id);
CREATE INDEX IF NOT EXISTS idx_app_usage_date ON app_usage(date);
CREATE INDEX IF NOT EXISTS idx_focus_sessions_date ON focus_sessions(date);
"#;

pub fn utc_now_iso() -> String {
    Utc::now().format("%Y-%m-%dT%H:%M:%SZ").to_string()
}

pub fn resolve_data_dir() -> PathBuf {
    let exe = std::env::current_exe().unwrap_or_else(|_| PathBuf::from("."));
    let exe_dir = exe.parent().unwrap_or_else(|| Path::new(".")).to_path_buf();
    // 开发模式（target/debug）下优先放到项目根目录 data/，打包发布后放在 exe 同级 data/
    if cfg!(debug_assertions) {
        if let Ok(cwd) = std::env::current_dir() {
            if cwd.join("src-tauri").exists() {
                return cwd.join("data");
            }
            if cwd.file_name().map(|n| n == "src-tauri").unwrap_or(false) {
                if let Some(parent) = cwd.parent() {
                    return parent.join("data");
                }
            }
        }
    }
    exe_dir.join("data")
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TagItem {
    pub id: i64,
    pub name: String,
    pub color: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ClipboardItem {
    pub id: i64,
    pub content_type: String,
    pub content_text: String,
    pub html_content: String,
    pub file_path: String,
    pub content_hash: String,
    pub source_app: String,
    pub is_pinned: bool,
    pub is_sensitive: bool,
    pub use_count: i64,
    pub created_at: String,
    pub updated_at: String,
    pub tags: Vec<TagItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SubscriptionItem {
    pub id: i64,
    pub name: String,
    pub category: String,
    pub expire_date: String,
    pub cycle_days: i64,
    pub price: f64,
    pub url: String,
    pub sub_url: String,
    pub used_traffic: i64,
    pub total_traffic: i64,
    pub remind_days: i64,
    pub notes: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SubscriptionInput {
    pub id: Option<i64>,
    pub name: String,
    pub category: String,
    pub expire_date: String,
    pub cycle_days: i64,
    pub price: f64,
    pub url: String,
    pub sub_url: String,
    pub used_traffic: i64,
    pub total_traffic: i64,
    pub remind_days: i64,
    pub notes: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppUsageEntry {
    pub app_name: String,
    pub last_title: String,
    pub duration_sec: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DailyTrendPoint {
    pub date: String,
    pub active_sec: i64,
    pub focus_sec: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScreenTimeDashboard {
    pub selected_date: String,
    pub total_active_sec: i64,
    pub total_focus_sec: i64,
    pub focus_sessions_count: i64,
    pub top_apps: Vec<AppUsageEntry>,
    pub trend_7d: Vec<DailyTrendPoint>,
    pub current_app: String,
    pub is_idle: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppSettings {
    pub hotkey_clipboard: String,
    pub hotkey_plain_paste: String,
    pub clipboard_max_items: i64,
    pub mask_sensitive: bool,
    pub proxy_url: String,
    pub proxy_config_path: String,
    pub autostart: bool,
    pub gemini_api_key: String,
    pub gemini_model: String,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            hotkey_clipboard: "Alt+V".to_string(),
            hotkey_plain_paste: "Alt+Shift+V".to_string(),
            clipboard_max_items: 500,
            mask_sensitive: true,
            proxy_url: String::new(),
            proxy_config_path: String::new(),
            autostart: false,
            gemini_api_key: String::new(),
            gemini_model: "gemini-2.5-flash".to_string(),
        }
    }
}

pub struct Database {
    conn: Mutex<Connection>,
    pub data_dir: PathBuf,
    pub images_dir: PathBuf,
}

impl Database {
    pub fn open() -> Result<Self, String> {
        let data_dir = resolve_data_dir();
        let images_dir = data_dir.join("clipboard_images");
        fs::create_dir_all(&images_dir).map_err(|e| format!("创建数据目录失败: {e}"))?;

        let db_path = data_dir.join("mintlilac.db");
        let conn = Connection::open(&db_path).map_err(|e| format!("打开数据库失败: {e}"))?;
        conn.execute_batch(
            "PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;",
        )
        .map_err(|e| format!("设置 SQLite PRAGMA 失败: {e}"))?;

        conn.execute_batch(SCHEMA_SQL)
            .map_err(|e| format!("初始化表结构失败: {e}"))?;

        let now = utc_now_iso();
        let defaults = [
            ("hotkey_clipboard", "Alt+V"),
            ("hotkey_plain_paste", "Alt+Shift+V"),
            ("clipboard_max_items", "500"),
            ("mask_sensitive", "true"),
            ("proxy_url", ""),
            ("proxy_config_path", ""),
            ("autostart", "false"),
            ("gemini_api_key", ""),
            ("gemini_model", "gemini-2.5-flash"),
        ];
        for (k, v) in defaults {
            let _ = conn.execute(
                "INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3)",
                params![k, v, now],
            );
        }

        let default_tags = [
            ("常用", "#34D399"),
            ("代码", "#818CF8"),
            ("链接", "#38BDF8"),
            ("灵感", "#C084FC"),
            ("重要", "#FB7185"),
        ];
        for (name, color) in default_tags {
            let _ = conn.execute(
                "INSERT OR IGNORE INTO tags (name, color) VALUES (?1, ?2)",
                params![name, color],
            );
        }

        Ok(Self {
            conn: Mutex::new(conn),
            data_dir,
            images_dir,
        })
    }

    // ------------------------------------------------------------------
    // Settings
    // ------------------------------------------------------------------
    pub fn get_settings(&self) -> Result<AppSettings, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare("SELECT key, value FROM settings")
            .map_err(|e| e.to_string())?;
        let mut map = HashMap::<String, String>::new();
        let rows = stmt
            .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
            .map_err(|e| e.to_string())?;
        for row in rows.flatten() {
            map.insert(row.0, row.1);
        }

        let def = AppSettings::default();
        let get_bool = |k: &str, d: bool| -> bool {
            map.get(k)
                .map(|v| matches!(v.trim().to_lowercase().as_str(), "1" | "true" | "yes" | "on"))
                .unwrap_or(d)
        };

        Ok(AppSettings {
            hotkey_clipboard: map
                .get("hotkey_clipboard")
                .cloned()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or(def.hotkey_clipboard),
            hotkey_plain_paste: map
                .get("hotkey_plain_paste")
                .cloned()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or(def.hotkey_plain_paste),
            clipboard_max_items: map
                .get("clipboard_max_items")
                .and_then(|v| v.parse::<i64>().ok())
                .unwrap_or(def.clipboard_max_items),
            mask_sensitive: get_bool("mask_sensitive", def.mask_sensitive),
            proxy_url: map.get("proxy_url").cloned().unwrap_or(def.proxy_url),
            proxy_config_path: map
                .get("proxy_config_path")
                .cloned()
                .unwrap_or(def.proxy_config_path),
            autostart: get_bool("autostart", def.autostart),
            gemini_api_key: map
                .get("gemini_api_key")
                .cloned()
                .unwrap_or(def.gemini_api_key),
            gemini_model: map
                .get("gemini_model")
                .cloned()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or(def.gemini_model),
        })
    }

    pub fn save_settings(&self, s: &AppSettings) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let now = utc_now_iso();
        let pairs = [
            ("hotkey_clipboard", s.hotkey_clipboard.trim().to_string()),
            ("hotkey_plain_paste", s.hotkey_plain_paste.trim().to_string()),
            ("clipboard_max_items", s.clipboard_max_items.max(50).to_string()),
            ("mask_sensitive", s.mask_sensitive.to_string()),
            ("proxy_url", s.proxy_url.trim().to_string()),
            ("proxy_config_path", s.proxy_config_path.trim().to_string()),
            ("autostart", s.autostart.to_string()),
            ("gemini_api_key", s.gemini_api_key.trim().to_string()),
            (
                "gemini_model",
                if s.gemini_model.trim().is_empty() {
                    "gemini-2.5-flash".to_string()
                } else {
                    s.gemini_model.trim().to_string()
                },
            ),
        ];
        for (k, v) in pairs {
            conn.execute(
                "INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
                params![k, v, now],
            )
            .map_err(|e| e.to_string())?;
        }
        drop(conn);
        let _ = self.prune_unpinned(s.clipboard_max_items);
        Ok(())
    }

    // ------------------------------------------------------------------
    // Clipboard Items
    // ------------------------------------------------------------------
    #[allow(clippy::too_many_arguments)]
    pub fn upsert_clipboard_item(
        &self,
        content_type: &str,
        content_hash: &str,
        content_text: &str,
        html_content: &str,
        file_path: &str,
        source_app: &str,
        is_sensitive: bool,
    ) -> Result<(i64, bool), String> {
        let max_items = self.get_settings().map(|s| s.clipboard_max_items).unwrap_or(500);
        let now = utc_now_iso();

        let (item_id, is_new) = {
            let conn = self.conn.lock().map_err(|e| e.to_string())?;
            let existing: Option<(i64, String)> = conn
                .query_row(
                    "SELECT id, file_path FROM clipboard_items WHERE content_hash = ?1",
                    params![content_hash],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()
                .map_err(|e| e.to_string())?;

            if let Some((id, old_path)) = existing {
                let keep_path = if old_path.is_empty() { file_path } else { &old_path };
                conn.execute(
                    "UPDATE clipboard_items
                     SET updated_at = ?1,
                         source_app = CASE WHEN ?2 != '' THEN ?2 ELSE source_app END,
                         file_path = ?3,
                         is_sensitive = CASE WHEN ?4 = 1 THEN 1 ELSE is_sensitive END
                     WHERE id = ?5",
                    params![now, source_app, keep_path, is_sensitive as i64, id],
                )
                .map_err(|e| e.to_string())?;
                (id, false)
            } else {
                conn.execute(
                    "INSERT INTO clipboard_items (
                        content_type, content_text, html_content, file_path,
                        content_hash, source_app, is_pinned, is_sensitive,
                        use_count, created_at, updated_at
                    ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, ?7, 0, ?8, ?9)",
                    params![
                        content_type,
                        content_text,
                        html_content,
                        file_path,
                        content_hash,
                        source_app,
                        is_sensitive as i64,
                        now,
                        now
                    ],
                )
                .map_err(|e| e.to_string())?;
                (conn.last_insert_rowid(), true)
            }
        };

        if is_new && max_items > 0 {
            let _ = self.prune_unpinned(max_items);
        }

        Ok((item_id, is_new))
    }

    pub fn get_clipboard_item(&self, item_id: i64) -> Result<Option<ClipboardItem>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let item_opt = conn
            .query_row(
                "SELECT id, content_type, content_text, html_content, file_path, content_hash,
                        source_app, is_pinned, is_sensitive, use_count, created_at, updated_at
                 FROM clipboard_items WHERE id = ?1",
                params![item_id],
                Self::map_clipboard_row,
            )
            .optional()
            .map_err(|e| e.to_string())?;

        if let Some(mut item) = item_opt {
            let tags_map = Self::fetch_tags_map(&conn, &[item.id])?;
            item.tags = tags_map.get(&item.id).cloned().unwrap_or_default();
            Ok(Some(item))
        } else {
            Ok(None)
        }
    }

    pub fn get_latest_clipboard_item(&self) -> Result<Option<ClipboardItem>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let item_opt = conn
            .query_row(
                "SELECT id, content_type, content_text, html_content, file_path, content_hash,
                        source_app, is_pinned, is_sensitive, use_count, created_at, updated_at
                 FROM clipboard_items ORDER BY updated_at DESC, id DESC LIMIT 1",
                [],
                Self::map_clipboard_row,
            )
            .optional()
            .map_err(|e| e.to_string())?;
        Ok(item_opt)
    }

    pub fn list_clipboard_items(
        &self,
        search: &str,
        content_type: &str,
        tag_id: Option<i64>,
        pinned_only: bool,
        limit: i64,
    ) -> Result<Vec<ClipboardItem>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut where_parts: Vec<String> = Vec::new();
        let mut bind_values: Vec<rusqlite::types::Value> = Vec::new();

        if pinned_only {
            where_parts.push("ci.is_pinned = 1".to_string());
        }
        if !content_type.is_empty() && content_type != "all" {
            if content_type == "image" {
                where_parts.push(
                    "(ci.content_type = 'image' OR (ci.content_type = 'file' AND (
                        lower(ci.file_path) LIKE '%.png' OR lower(ci.file_path) LIKE '%.jpg'
                        OR lower(ci.file_path) LIKE '%.jpeg' OR lower(ci.file_path) LIKE '%.webp'
                        OR lower(ci.file_path) LIKE '%.bmp' OR lower(ci.file_path) LIKE '%.gif'
                    )))"
                    .to_string(),
                );
            } else {
                where_parts.push("ci.content_type = ?".to_string());
                bind_values.push(rusqlite::types::Value::Text(content_type.to_string()));
            }
        }

        let kw = search.trim();
        if !kw.is_empty() {
            let pat = format!("%{kw}%");
            where_parts.push(
                "(ci.content_text LIKE ? OR ci.file_path LIKE ? OR ci.source_app LIKE ?)".to_string(),
            );
            bind_values.push(rusqlite::types::Value::Text(pat.clone()));
            bind_values.push(rusqlite::types::Value::Text(pat.clone()));
            bind_values.push(rusqlite::types::Value::Text(pat));
        }

        let join_sql = if let Some(tid) = tag_id {
            where_parts.push("cit.tag_id = ?".to_string());
            bind_values.push(rusqlite::types::Value::Integer(tid));
            "INNER JOIN clipboard_item_tags cit ON cit.item_id = ci.id"
        } else {
            ""
        };

        let where_sql = if where_parts.is_empty() {
            String::new()
        } else {
            format!("WHERE {}", where_parts.join(" AND "))
        };

        let sql = format!(
            "SELECT ci.id, ci.content_type, ci.content_text, ci.html_content, ci.file_path,
                    ci.content_hash, ci.source_app, ci.is_pinned, ci.is_sensitive, ci.use_count,
                    ci.created_at, ci.updated_at
             FROM clipboard_items ci
             {join_sql}
             {where_sql}
             ORDER BY ci.is_pinned DESC, ci.updated_at DESC, ci.id DESC
             LIMIT ?"
        );
        bind_values.push(rusqlite::types::Value::Integer(limit.max(1)));

        let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(rusqlite::params_from_iter(bind_values), Self::map_clipboard_row)
            .map_err(|e| e.to_string())?;

        let mut items: Vec<ClipboardItem> = Vec::new();
        for r in rows {
            items.push(r.map_err(|e| e.to_string())?);
        }

        let ids: Vec<i64> = items.iter().map(|i| i.id).collect();
        let tags_map = Self::fetch_tags_map(&conn, &ids)?;
        for item in &mut items {
            item.tags = tags_map.get(&item.id).cloned().unwrap_or_default();
        }
        Ok(items)
    }

    pub fn toggle_pin(&self, item_id: i64) -> Result<bool, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let current: i64 = conn
            .query_row(
                "SELECT is_pinned FROM clipboard_items WHERE id = ?1",
                params![item_id],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        let next = if current == 0 { 1 } else { 0 };
        conn.execute(
            "UPDATE clipboard_items SET is_pinned = ?1 WHERE id = ?2",
            params![next, item_id],
        )
        .map_err(|e| e.to_string())?;
        Ok(next == 1)
    }

    pub fn mark_used(&self, item_id: i64) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let now = utc_now_iso();
        conn.execute(
            "UPDATE clipboard_items SET use_count = use_count + 1, updated_at = ?1 WHERE id = ?2",
            params![now, item_id],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn delete_clipboard_item(&self, item_id: i64) -> Result<bool, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let row: Option<(i64, String, String)> = conn
            .query_row(
                "SELECT is_pinned, content_type, file_path FROM clipboard_items WHERE id = ?1",
                params![item_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()
            .map_err(|e| e.to_string())?;

        let Some((is_pinned, content_type, file_path)) = row else {
            return Ok(false);
        };
        if is_pinned == 1 {
            return Ok(false);
        }

        conn.execute("DELETE FROM clipboard_items WHERE id = ?1", params![item_id])
            .map_err(|e| e.to_string())?;
        if content_type == "image" && !file_path.is_empty() {
            Self::cleanup_orphan_image(&conn, &self.images_dir, &file_path);
        }
        Ok(true)
    }

    pub fn clear_unpinned(&self) -> Result<usize, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare("SELECT file_path FROM clipboard_items WHERE is_pinned = 0 AND content_type = 'image'")
            .map_err(|e| e.to_string())?;
        let paths: Vec<String> = stmt
            .query_map([], |r| r.get(0))
            .map_err(|e| e.to_string())?
            .flatten()
            .collect();
        drop(stmt);

        let count = conn
            .execute("DELETE FROM clipboard_items WHERE is_pinned = 0", [])
            .map_err(|e| e.to_string())?;

        for p in paths {
            Self::cleanup_orphan_image(&conn, &self.images_dir, &p);
        }
        Ok(count)
    }

    pub fn prune_unpinned(&self, max_unpinned: i64) -> Result<usize, String> {
        if max_unpinned <= 0 {
            return Ok(0);
        }
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, content_type, file_path FROM clipboard_items
                 WHERE is_pinned = 0
                 ORDER BY updated_at DESC, id DESC
                 LIMIT -1 OFFSET ?1",
            )
            .map_err(|e| e.to_string())?;
        let rows: Vec<(i64, String, String)> = stmt
            .query_map(params![max_unpinned], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .map_err(|e| e.to_string())?
            .flatten()
            .collect();
        drop(stmt);

        let mut deleted = 0;
        for (id, ctype, fpath) in rows {
            conn.execute("DELETE FROM clipboard_items WHERE id = ?1", params![id])
                .map_err(|e| e.to_string())?;
            if ctype == "image" && !fpath.is_empty() {
                Self::cleanup_orphan_image(&conn, &self.images_dir, &fpath);
            }
            deleted += 1;
        }
        Ok(deleted)
    }

    // ------------------------------------------------------------------
    // Tags
    // ------------------------------------------------------------------
    pub fn list_tags(&self) -> Result<Vec<TagItem>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare("SELECT id, name, color FROM tags ORDER BY id ASC")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| {
                Ok(TagItem {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    color: r.get(2)?,
                })
            })
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
    }

    pub fn create_tag(&self, name: &str, color: &str) -> Result<TagItem, String> {
        let clean = name.trim();
        if clean.is_empty() {
            return Err("标签名不能为空".to_string());
        }
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO tags (name, color) VALUES (?1, ?2)",
            params![clean, color],
        )
        .map_err(|e| format!("创建标签失败（可能已存在同名标签）: {e}"))?;
        Ok(TagItem {
            id: conn.last_insert_rowid(),
            name: clean.to_string(),
            color: color.to_string(),
        })
    }

    pub fn delete_tag(&self, tag_id: i64) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM tags WHERE id = ?1", params![tag_id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn toggle_item_tag(&self, item_id: i64, tag_id: i64) -> Result<bool, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let exists: Option<i64> = conn
            .query_row(
                "SELECT 1 FROM clipboard_item_tags WHERE item_id = ?1 AND tag_id = ?2",
                params![item_id, tag_id],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        if exists.is_some() {
            conn.execute(
                "DELETE FROM clipboard_item_tags WHERE item_id = ?1 AND tag_id = ?2",
                params![item_id, tag_id],
            )
            .map_err(|e| e.to_string())?;
            Ok(false)
        } else {
            conn.execute(
                "INSERT OR IGNORE INTO clipboard_item_tags (item_id, tag_id) VALUES (?1, ?2)",
                params![item_id, tag_id],
            )
            .map_err(|e| e.to_string())?;
            Ok(true)
        }
    }

    // ------------------------------------------------------------------
    // Subscriptions (VPN & AI Monitor)
    // ------------------------------------------------------------------
    pub fn list_subscriptions(&self) -> Result<Vec<SubscriptionItem>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, name, category, COALESCE(expire_date, ''), cycle_days, price,
                        url, sub_url, used_traffic, total_traffic, remind_days, notes, updated_at
                 FROM subscriptions
                 ORDER BY CASE WHEN expire_date IS NULL OR expire_date = '' THEN 1 ELSE 0 END,
                          expire_date ASC, id DESC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| {
                Ok(SubscriptionItem {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    category: r.get(2)?,
                    expire_date: r.get(3)?,
                    cycle_days: r.get(4)?,
                    price: r.get(5)?,
                    url: r.get(6)?,
                    sub_url: r.get(7)?,
                    used_traffic: r.get(8)?,
                    total_traffic: r.get(9)?,
                    remind_days: r.get(10)?,
                    notes: r.get(11)?,
                    updated_at: r.get(12)?,
                })
            })
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
    }

    pub fn save_subscription(&self, input: &SubscriptionInput) -> Result<SubscriptionItem, String> {
        let name = input.name.trim();
        if name.is_empty() {
            return Err("订阅名称不能为空".to_string());
        }
        let category = match input.category.as_str() {
            "vpn" | "ai" | "api" | "other" => input.category.as_str(),
            _ => "other",
        };
        let now = utc_now_iso();
        let conn = self.conn.lock().map_err(|e| e.to_string())?;

        let id = if let Some(existing_id) = input.id {
            conn.execute(
                "UPDATE subscriptions
                 SET name = ?1, category = ?2, expire_date = ?3, cycle_days = ?4, price = ?5,
                     url = ?6, sub_url = ?7, used_traffic = ?8, total_traffic = ?9,
                     remind_days = ?10, notes = ?11, updated_at = ?12
                 WHERE id = ?13",
                params![
                    name,
                    category,
                    input.expire_date.trim(),
                    input.cycle_days.max(0),
                    input.price.max(0.0),
                    input.url.trim(),
                    input.sub_url.trim(),
                    input.used_traffic.max(0),
                    input.total_traffic.max(0),
                    input.remind_days.max(1),
                    input.notes.trim(),
                    now,
                    existing_id
                ],
            )
            .map_err(|e| e.to_string())?;
            existing_id
        } else {
            conn.execute(
                "INSERT INTO subscriptions (
                    name, category, expire_date, cycle_days, price, url, sub_url,
                    used_traffic, total_traffic, remind_days, notes, updated_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
                params![
                    name,
                    category,
                    input.expire_date.trim(),
                    input.cycle_days.max(0),
                    input.price.max(0.0),
                    input.url.trim(),
                    input.sub_url.trim(),
                    input.used_traffic.max(0),
                    input.total_traffic.max(0),
                    input.remind_days.max(1),
                    input.notes.trim(),
                    now
                ],
            )
            .map_err(|e| e.to_string())?;
            conn.last_insert_rowid()
        };

        drop(conn);
        self.list_subscriptions()?
            .into_iter()
            .find(|s| s.id == id)
            .ok_or_else(|| "保存订阅后未找到记录".to_string())
    }

    pub fn delete_subscription(&self, id: i64) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM subscriptions WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn renew_subscription(&self, id: i64) -> Result<SubscriptionItem, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let (expire_str, cycle_days): (String, i64) = conn
            .query_row(
                "SELECT COALESCE(expire_date, ''), cycle_days FROM subscriptions WHERE id = ?1",
                params![id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .map_err(|e| e.to_string())?;

        let add_days = if cycle_days > 0 { cycle_days } else { 30 };
        let today = Local::now().date_naive();
        let base_date = NaiveDate::parse_from_str(expire_str.trim(), "%Y-%m-%d")
            .ok()
            .filter(|d| *d >= today)
            .unwrap_or(today);
        let new_expire = (base_date + Duration::days(add_days))
            .format("%Y-%m-%d")
            .to_string();
        let now = utc_now_iso();

        conn.execute(
            "UPDATE subscriptions SET expire_date = ?1, used_traffic = 0, updated_at = ?2 WHERE id = ?3",
            params![new_expire, now, id],
        )
        .map_err(|e| e.to_string())?;
        drop(conn);

        self.list_subscriptions()?
            .into_iter()
            .find(|s| s.id == id)
            .ok_or_else(|| "续费后未找到记录".to_string())
    }

    pub fn update_subscription_sync(
        &self,
        id: i64,
        used_traffic: i64,
        total_traffic: i64,
        expire_date: Option<String>,
        web_page_url: Option<String>,
    ) -> Result<SubscriptionItem, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let now = utc_now_iso();
        let new_exp = expire_date.unwrap_or_default();
        let new_web = web_page_url.unwrap_or_default();
        conn.execute(
            "UPDATE subscriptions
             SET used_traffic = ?1,
                 total_traffic = ?2,
                 expire_date = CASE WHEN ?3 != '' THEN ?3 ELSE expire_date END,
                 url = CASE WHEN url = '' AND ?4 != '' THEN ?4 ELSE url END,
                 updated_at = ?5
             WHERE id = ?6",
            params![
                used_traffic.max(0),
                total_traffic.max(0),
                new_exp.trim(),
                new_web.trim(),
                now,
                id
            ],
        )
        .map_err(|e| e.to_string())?;
        drop(conn);

        self.list_subscriptions()?
            .into_iter()
            .find(|s| s.id == id)
            .ok_or_else(|| "同步流量后未找到记录".to_string())
    }

    pub fn update_subscription_url(&self, id: i64, url: &str) -> Result<SubscriptionItem, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let now = utc_now_iso();
        conn.execute(
            "UPDATE subscriptions SET url = ?1, updated_at = ?2 WHERE id = ?3",
            params![url.trim(), now, id],
        )
        .map_err(|e| e.to_string())?;
        drop(conn);

        self.list_subscriptions()?
            .into_iter()
            .find(|s| s.id == id)
            .ok_or_else(|| "更新购买链接后未找到记录".to_string())
    }

    pub fn set_setting_value(&self, key: &str, value: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let now = utc_now_iso();
        conn.execute(
            "INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
            params![key, value.trim(), now],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    pub fn upsert_synced_proxy(
        &self,
        name: &str,
        sub_url: &str,
        home_url: &str,
        used_traffic: i64,
        total_traffic: i64,
        expire_date: &str,
        notes: &str,
    ) -> Result<(i64, bool), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let now = utc_now_iso();
        let clean_name = name.trim();
        let clean_sub = sub_url.trim();

        // 优先按订阅链接匹配去重，若无订阅链接则按名称匹配
        let existing_id: Option<i64> = if !clean_sub.is_empty() {
            conn.query_row(
                "SELECT id FROM subscriptions WHERE sub_url = ?1 LIMIT 1",
                params![clean_sub],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?
        } else {
            None
        }
        .or_else(|| {
            conn.query_row(
                "SELECT id FROM subscriptions WHERE name = ?1 AND category = 'vpn' LIMIT 1",
                params![clean_name],
                |r| r.get(0),
            )
            .optional()
            .ok()
            .flatten()
        });

        if let Some(id) = existing_id {
            conn.execute(
                "UPDATE subscriptions
                 SET name = ?1,
                     category = 'vpn',
                     expire_date = CASE WHEN ?2 != '' THEN ?2 ELSE expire_date END,
                     url = CASE WHEN ?3 != '' THEN ?3 ELSE url END,
                     sub_url = CASE WHEN ?4 != '' THEN ?4 ELSE sub_url END,
                     used_traffic = CASE WHEN ?5 > 0 OR ?6 > 0 THEN ?5 ELSE used_traffic END,
                     total_traffic = CASE WHEN ?6 > 0 THEN ?6 ELSE total_traffic END,
                     notes = ?7,
                     updated_at = ?8
                 WHERE id = ?9",
                params![
                    clean_name,
                    expire_date.trim(),
                    home_url.trim(),
                    clean_sub,
                    used_traffic.max(0),
                    total_traffic.max(0),
                    notes.trim(),
                    now,
                    id
                ],
            )
            .map_err(|e| e.to_string())?;
            Ok((id, false))
        } else {
            conn.execute(
                "INSERT INTO subscriptions (
                    name, category, expire_date, cycle_days, price, url, sub_url,
                    used_traffic, total_traffic, remind_days, notes, updated_at
                ) VALUES (?1, 'vpn', ?2, 30, 0.0, ?3, ?4, ?5, ?6, 7, ?7, ?8)",
                params![
                    clean_name,
                    expire_date.trim(),
                    home_url.trim(),
                    clean_sub,
                    used_traffic.max(0),
                    total_traffic.max(0),
                    notes.trim(),
                    now
                ],
            )
            .map_err(|e| e.to_string())?;
            Ok((conn.last_insert_rowid(), true))
        }
    }

    // ------------------------------------------------------------------
    // Screen Time & Focus Radar
    // ------------------------------------------------------------------
    pub fn record_app_usage(
        &self,
        date: &str,
        app_name: &str,
        last_title: &str,
        delta_sec: i64,
    ) -> Result<(), String> {
        if delta_sec <= 0 || app_name.trim().is_empty() {
            return Ok(());
        }
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let now = utc_now_iso();
        conn.execute(
            "INSERT INTO app_usage (date, app_name, last_title, duration_sec, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(date, app_name) DO UPDATE SET
                 duration_sec = duration_sec + excluded.duration_sec,
                 last_title = CASE WHEN excluded.last_title != '' THEN excluded.last_title ELSE app_usage.last_title END,
                 updated_at = excluded.updated_at",
            params![date, app_name.trim(), last_title.trim(), delta_sec, now],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn record_focus_session(
        &self,
        duration_sec: i64,
        mode: &str,
        label: &str,
    ) -> Result<(), String> {
        if duration_sec <= 0 {
            return Ok(());
        }
        let date = Local::now().format("%Y-%m-%d").to_string();
        let now = utc_now_iso();
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO focus_sessions (date, duration_sec, mode, label, completed_at)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![date, duration_sec, mode, label.trim(), now],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn get_screen_time_dashboard(
        &self,
        date_opt: Option<&str>,
        current_app: String,
        is_idle: bool,
    ) -> Result<ScreenTimeDashboard, String> {
        let today = Local::now().date_naive();
        let selected_date = date_opt
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
            .unwrap_or_else(|| today.format("%Y-%m-%d").to_string());

        let conn = self.conn.lock().map_err(|e| e.to_string())?;

        // 1. 选中日期的应用耗时排行
        let mut stmt = conn
            .prepare(
                "SELECT app_name, last_title, duration_sec
                 FROM app_usage
                 WHERE date = ?1
                 ORDER BY duration_sec DESC, app_name ASC
                 LIMIT 30",
            )
            .map_err(|e| e.to_string())?;
        let top_apps: Vec<AppUsageEntry> = stmt
            .query_map(params![&selected_date], |r| {
                Ok(AppUsageEntry {
                    app_name: r.get(0)?,
                    last_title: r.get(1)?,
                    duration_sec: r.get(2)?,
                })
            })
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;

        let total_active_sec: i64 = conn
            .query_row(
                "SELECT COALESCE(SUM(duration_sec), 0) FROM app_usage WHERE date = ?1",
                params![&selected_date],
                |r| r.get(0),
            )
            .unwrap_or(0);

        let (total_focus_sec, focus_sessions_count): (i64, i64) = conn
            .query_row(
                "SELECT COALESCE(SUM(duration_sec), 0), COUNT(*) FROM focus_sessions WHERE date = ?1",
                params![&selected_date],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap_or((0, 0));

        // 2. 近 7 天趋势（含今日，按时间升序）
        let mut trend_7d = Vec::with_capacity(7);
        for offset in (0..7).rev() {
            let d = (today - Duration::days(offset)).format("%Y-%m-%d").to_string();
            let active_sec: i64 = conn
                .query_row(
                    "SELECT COALESCE(SUM(duration_sec), 0) FROM app_usage WHERE date = ?1",
                    params![&d],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            let focus_sec: i64 = conn
                .query_row(
                    "SELECT COALESCE(SUM(duration_sec), 0) FROM focus_sessions WHERE date = ?1",
                    params![&d],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            trend_7d.push(DailyTrendPoint {
                date: d,
                active_sec,
                focus_sec,
            });
        }

        Ok(ScreenTimeDashboard {
            selected_date,
            total_active_sec,
            total_focus_sec,
            focus_sessions_count,
            top_apps,
            trend_7d,
            current_app,
            is_idle,
        })
    }

    pub fn clear_screen_time_for_date(&self, date: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM app_usage WHERE date = ?1", params![date])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------
    fn map_clipboard_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<ClipboardItem> {
        Ok(ClipboardItem {
            id: r.get(0)?,
            content_type: r.get(1)?,
            content_text: r.get(2)?,
            html_content: r.get(3)?,
            file_path: r.get(4)?,
            content_hash: r.get(5)?,
            source_app: r.get(6)?,
            is_pinned: r.get::<_, i64>(7)? != 0,
            is_sensitive: r.get::<_, i64>(8)? != 0,
            use_count: r.get(9)?,
            created_at: r.get(10)?,
            updated_at: r.get(11)?,
            tags: Vec::new(),
        })
    }

    fn fetch_tags_map(
        conn: &Connection,
        item_ids: &[i64],
    ) -> Result<HashMap<i64, Vec<TagItem>>, String> {
        let mut map: HashMap<i64, Vec<TagItem>> = HashMap::new();
        if item_ids.is_empty() {
            return Ok(map);
        }
        let placeholders = vec!["?"; item_ids.len()].join(",");
        let sql = format!(
            "SELECT cit.item_id, t.id, t.name, t.color
             FROM clipboard_item_tags cit
             INNER JOIN tags t ON t.id = cit.tag_id
             WHERE cit.item_id IN ({placeholders})
             ORDER BY t.id ASC"
        );
        let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
        let params_iter = item_ids
            .iter()
            .map(|id| rusqlite::types::Value::Integer(*id));
        let rows = stmt
            .query_map(rusqlite::params_from_iter(params_iter), |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    TagItem {
                        id: r.get(1)?,
                        name: r.get(2)?,
                        color: r.get(3)?,
                    },
                ))
            })
            .map_err(|e| e.to_string())?;
        for row in rows.flatten() {
            map.entry(row.0).or_default().push(row.1);
        }
        Ok(map)
    }

    fn cleanup_orphan_image(conn: &Connection, images_dir: &Path, path_str: &str) {
        let path = Path::new(path_str);
        // 仅清理位于本应用 clipboard_images 目录下的缓存文件，绝不误删用户原文件
        if !path.starts_with(images_dir) {
            return;
        }
        let still_ref: Option<i64> = conn
            .query_row(
                "SELECT 1 FROM clipboard_items WHERE file_path = ?1 LIMIT 1",
                params![path_str],
                |r| r.get(0),
            )
            .optional()
            .unwrap_or(None);
        if still_ref.is_none() {
            let _ = fs::remove_file(path);
        }
    }
}
