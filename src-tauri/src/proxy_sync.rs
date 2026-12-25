use chrono::{DateTime, Local, Utc};
use rusqlite::{Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

use crate::db::{Database, SubscriptionItem};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DetectedConfigFile {
    pub client: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncLocalProxiesResult {
    pub synced_count: usize,
    pub created_count: usize,
    pub updated_count: usize,
    pub detected_files: Vec<DetectedConfigFile>,
    pub subscriptions: Vec<SubscriptionItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ParsedProxyProfile {
    pub name: String,
    pub sub_url: String,
    pub home_url: String,
    pub used_traffic: i64,
    pub total_traffic: i64,
    pub expire_date: String,
    pub client: String,
    pub is_current: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScannedProxyCandidate {
    pub name: String,
    pub sub_url: String,
    pub home_url: String,
    pub used_traffic: i64,
    pub total_traffic: i64,
    pub expire_date: String,
    pub client: String,
    pub is_current: bool,
    pub already_added: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScanLocalProxiesResult {
    pub detected_files: Vec<DetectedConfigFile>,
    pub candidates: Vec<ScannedProxyCandidate>,
}

fn ts_to_date(ts: i64) -> String {
    if ts <= 0 {
        return String::new();
    }
    // 兼容毫秒时间戳
    let secs = if ts > 10_000_000_000 { ts / 1000 } else { ts };
    DateTime::<Utc>::from_timestamp(secs, 0)
        .map(|dt| dt.with_timezone(&Local).format("%Y-%m-%d").to_string())
        .unwrap_or_default()
}

fn yaml_i64(val: &serde_yaml::Value, key: &str) -> i64 {
    match val.get(key) {
        Some(serde_yaml::Value::Number(n)) => n
            .as_i64()
            .or_else(|| n.as_u64().map(|u| u as i64))
            .or_else(|| n.as_f64().map(|f| f as i64))
            .unwrap_or(0),
        Some(serde_yaml::Value::String(s)) => s
            .trim()
            .parse::<i64>()
            .ok()
            .or_else(|| s.trim().parse::<f64>().ok().map(|f| f as i64))
            .unwrap_or(0),
        _ => 0,
    }
}

fn yaml_str(val: &serde_yaml::Value, key: &str) -> String {
    val.get(key)
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .unwrap_or_default()
}

pub fn discover_local_proxy_files(custom_path: &str) -> Vec<DetectedConfigFile> {
    let mut found = Vec::new();
    let mut seen = HashSet::<String>::new();

    let mut push_if_exists = |client: &str, p: PathBuf| {
        if p.exists() && p.is_file() {
            let norm = p.to_string_lossy().to_string();
            let key = norm.to_ascii_lowercase();
            if seen.insert(key) {
                found.push(DetectedConfigFile {
                    client: client.to_string(),
                    path: norm,
                });
            }
        }
    };

    let custom = custom_path.trim();
    if !custom.is_empty() {
        let cp = PathBuf::from(custom);
        if cp.is_dir() {
            for fname in ["profiles.yaml", "profile.yaml", "list.yml", "guiNConfig.json", "guiNDB.db"] {
                push_if_exists("自定义目录", cp.join(fname));
            }
        } else {
            push_if_exists("自定义配置", cp);
        }
    }

    let appdata = std::env::var("APPDATA").ok().map(PathBuf::from);
    let local_appdata = std::env::var("LOCALAPPDATA").ok().map(PathBuf::from);
    let userprofile = std::env::var("USERPROFILE").ok().map(PathBuf::from);

    if let Some(ad) = appdata {
        push_if_exists(
            "Clash Verge Rev",
            ad.join("io.github.clash-verge-rev.clash-verge-rev")
                .join("profiles.yaml"),
        );
        push_if_exists("Clash Verge", ad.join("clash-verge").join("profiles.yaml"));
        push_if_exists(
            "Mihomo Party",
            ad.join("io.github.mihomo-party-org.mihomo-party")
                .join("profile.yaml"),
        );
        push_if_exists("Mihomo Party", ad.join("mihomo-party").join("profile.yaml"));
        push_if_exists(
            "Clash Nyanpasu",
            ad.join("clash-nyanpasu").join("profiles.yaml"),
        );
        push_if_exists("v2rayN", ad.join("v2rayN").join("guiNConfig.json"));
        push_if_exists(
            "v2rayN",
            ad.join("v2rayN").join("guiConfigs").join("guiNDB.db"),
        );
    }

    if let Some(lad) = local_appdata {
        push_if_exists(
            "v2rayN",
            lad.join("v2rayN").join("guiConfigs").join("guiNDB.db"),
        );
        push_if_exists("v2rayN", lad.join("v2rayN").join("guiNConfig.json"));
    }

    if let Some(up) = userprofile {
        push_if_exists(
            "Clash for Windows",
            up.join(".config").join("clash").join("profiles").join("list.yml"),
        );
    }

    found
}

pub fn parse_clash_yaml_str(content: &str, client: &str) -> Vec<ParsedProxyProfile> {
    let Ok(root) = serde_yaml::from_str::<serde_yaml::Value>(content) else {
        return Vec::new();
    };
    let mut results = Vec::new();

    // 格式 A：Clash Verge Rev / Mihomo Party / Clash Nyanpasu (`items:` + `current:`)
    let current_uid = yaml_str(&root, "current");
    if let Some(items) = root.get("items").and_then(|v| v.as_sequence()) {
        for item in items {
            let ptype = yaml_str(item, "type").to_ascii_lowercase();
            let sub_url = yaml_str(item, "url");
            let uid = yaml_str(item, "uid");
            let mut name = yaml_str(item, "name");

            // 过滤掉 merge/script/rules/proxies/groups 等辅助节点
            if !ptype.is_empty() && ptype != "remote" {
                continue;
            }
            if sub_url.is_empty() && item.get("extra").is_none() {
                continue;
            }
            if name.is_empty() {
                name = if !uid.is_empty() {
                    uid.clone()
                } else {
                    "未命名机场".to_string()
                };
            }

            let home_url = {
                let h = yaml_str(item, "home");
                if !h.is_empty() {
                    h
                } else {
                    yaml_str(item, "homeWeb")
                }
            };

            let (used, total, expire_date) = if let Some(extra) = item.get("extra") {
                let up = yaml_i64(extra, "upload").max(0);
                let down = yaml_i64(extra, "download").max(0);
                let tot = yaml_i64(extra, "total").max(0);
                let exp = yaml_i64(extra, "expire");
                (up.saturating_add(down), tot, ts_to_date(exp))
            } else {
                (0, 0, String::new())
            };

            results.push(ParsedProxyProfile {
                name,
                sub_url,
                home_url,
                used_traffic: used,
                total_traffic: total,
                expire_date,
                client: client.to_string(),
                is_current: !current_uid.is_empty() && uid == current_uid,
            });
        }
    }

    // 格式 B：Clash for Windows (`files:` + `index:` + `subInfo:` + `homeWeb:`)
    let active_index = root
        .get("index")
        .and_then(|v| v.as_i64())
        .unwrap_or(-1);
    if let Some(files) = root.get("files").and_then(|v| v.as_sequence()) {
        for (idx, item) in files.iter().enumerate() {
            let sub_url = yaml_str(item, "url");
            let name = yaml_str(item, "name");
            if sub_url.is_empty() && name.is_empty() {
                continue;
            }
            let home_url = yaml_str(item, "homeWeb");
            let info_node = item.get("subInfo").or_else(|| item.get("extra"));
            let (used, total, expire_date) = if let Some(info) = info_node {
                let up = yaml_i64(info, "upload").max(0);
                let down = yaml_i64(info, "download").max(0);
                let tot = yaml_i64(info, "total").max(0);
                let exp = yaml_i64(info, "expire");
                (up.saturating_add(down), tot, ts_to_date(exp))
            } else {
                (0, 0, String::new())
            };

            results.push(ParsedProxyProfile {
                name: if name.is_empty() {
                    "未命名机场".to_string()
                } else {
                    name
                },
                sub_url,
                home_url,
                used_traffic: used,
                total_traffic: total,
                expire_date,
                client: client.to_string(),
                is_current: active_index >= 0 && (idx as i64) == active_index,
            });
        }
    }

    results
}

pub fn parse_v2rayn_json_str(content: &str, client: &str) -> Vec<ParsedProxyProfile> {
    let Ok(root) = serde_json::from_str::<serde_json::Value>(content) else {
        return Vec::new();
    };
    let mut results = Vec::new();
    let Some(arr) = root.get("subItem").and_then(|v| v.as_array()) else {
        return results;
    };
    for item in arr {
        let url = item
            .get("url")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        if url.is_empty() {
            continue;
        }
        let name = item
            .get("remarks")
            .and_then(|v| v.as_str())
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .unwrap_or("v2rayN 订阅")
            .to_string();
        results.push(ParsedProxyProfile {
            name,
            sub_url: url,
            home_url: String::new(),
            used_traffic: 0,
            total_traffic: 0,
            expire_date: String::new(),
            client: client.to_string(),
            is_current: false,
        });
    }
    results
}

fn parse_v2rayn_db_file(path: &Path, client: &str) -> Vec<ParsedProxyProfile> {
    let Ok(conn) = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY) else {
        return Vec::new();
    };
    let mut results = Vec::new();
    if let Ok(mut stmt) =
        conn.prepare("SELECT COALESCE(remarks, ''), COALESCE(url, '') FROM SubItem WHERE url != ''")
    {
        if let Ok(rows) = stmt.query_map([], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        }) {
            for (remarks, url) in rows.flatten() {
                let u = url.trim().to_string();
                if u.is_empty() {
                    continue;
                }
                let name = if remarks.trim().is_empty() {
                    "v2rayN 订阅".to_string()
                } else {
                    remarks.trim().to_string()
                };
                results.push(ParsedProxyProfile {
                    name,
                    sub_url: u,
                    home_url: String::new(),
                    used_traffic: 0,
                    total_traffic: 0,
                    expire_date: String::new(),
                    client: client.to_string(),
                    is_current: false,
                });
            }
        }
    }
    results
}

pub fn parse_config_file(path: &Path, client: &str) -> Vec<ParsedProxyProfile> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();

    match ext.as_str() {
        "yaml" | "yml" => fs::read_to_string(path)
            .map(|s| parse_clash_yaml_str(&s, client))
            .unwrap_or_default(),
        "json" => fs::read_to_string(path)
            .map(|s| parse_v2rayn_json_str(&s, client))
            .unwrap_or_default(),
        "db" | "sqlite" => parse_v2rayn_db_file(path, client),
        _ => Vec::new(),
    }
}

pub fn scan_local_proxies(db: &Database) -> Result<ScanLocalProxiesResult, String> {
    let settings = db.get_settings()?;
    let detected_files = discover_local_proxy_files(&settings.proxy_config_path);
    let existing = db.list_subscriptions()?;
    let existing_urls: HashSet<String> = existing
        .iter()
        .map(|s| s.sub_url.trim().to_string())
        .filter(|u| !u.is_empty())
        .collect();
    let existing_names: HashSet<String> = existing
        .iter()
        .map(|s| s.name.trim().to_string())
        .collect();

    let mut candidates = Vec::new();
    let mut seen_urls = HashSet::<String>::new();

    for file in &detected_files {
        let profiles = parse_config_file(Path::new(&file.path), &file.client);
        for p in profiles {
            if !p.sub_url.is_empty() && !seen_urls.insert(p.sub_url.clone()) {
                continue;
            }
            let already_added = (!p.sub_url.is_empty() && existing_urls.contains(p.sub_url.trim()))
                || existing_names.contains(p.name.trim());
            candidates.push(ScannedProxyCandidate {
                name: p.name,
                sub_url: p.sub_url,
                home_url: p.home_url,
                used_traffic: p.used_traffic,
                total_traffic: p.total_traffic,
                expire_date: p.expire_date,
                client: p.client,
                is_current: p.is_current,
                already_added,
            });
        }
    }

    Ok(ScanLocalProxiesResult {
        detected_files,
        candidates,
    })
}

pub fn import_selected_proxies_to_db(
    db: &Database,
    selected: Vec<ParsedProxyProfile>,
) -> Result<SyncLocalProxiesResult, String> {
    let settings = db.get_settings()?;
    let detected_files = discover_local_proxy_files(&settings.proxy_config_path);

    let mut created_count = 0usize;
    let mut updated_count = 0usize;

    for p in selected {
        let notes = if p.is_current {
            format!("来源：{} · 当前启用", p.client)
        } else {
            format!("来源：{}", p.client)
        };
        let (_id, is_new) = db.upsert_synced_proxy(
            &p.name,
            &p.sub_url,
            &p.home_url,
            p.used_traffic,
            p.total_traffic,
            &p.expire_date,
            &notes,
        )?;
        if is_new {
            created_count += 1;
        } else {
            updated_count += 1;
        }
    }

    let subscriptions = db.list_subscriptions()?;
    Ok(SyncLocalProxiesResult {
        synced_count: created_count + updated_count,
        created_count,
        updated_count,
        detected_files,
        subscriptions,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_clash_verge_profiles_yaml() {
        let sample = r#"
current: RzKL4CQ1WRBg
items:
  - uid: Merge
    type: merge
    name: null
    file: Merge.yaml
  - uid: RzKL4CQ1WRBg
    type: remote
    name: XSUS
    url: https://example.com/sub?token=abc
    extra:
      upload: 1550103479
      download: 80121615566
      total: 180388626432
      expire: 1796960965
"#;
        let list = parse_clash_yaml_str(sample, "Clash Verge Rev");
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].name, "XSUS");
        assert_eq!(list[0].used_traffic, 1550103479 + 80121615566);
        assert_eq!(list[0].total_traffic, 180388626432);
        assert!(list[0].is_current);
        assert!(!list[0].expire_date.is_empty());
    }

    #[test]
    fn test_parse_clash_for_windows_list_yml() {
        let sample = r#"
files:
  - name: FCCloud
    url: https://example.com/cfw
    homeWeb: https://fccloud.example
    subInfo:
      upload: 65063291
      download: 3660121030
      total: 161061273600
      expire: 1716596457
index: 0
"#;
        let list = parse_clash_yaml_str(sample, "Clash for Windows");
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].name, "FCCloud");
        assert_eq!(list[0].home_url, "https://fccloud.example");
        assert_eq!(list[0].used_traffic, 65063291 + 3660121030);
        assert!(list[0].is_current);
    }

    #[test]
    fn test_parse_v2rayn_json() {
        let sample = r#"{"subItem":[{"remarks":"测试节点","url":"https://v2.example/sub"}]}"#;
        let list = parse_v2rayn_json_str(sample, "v2rayN");
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].name, "测试节点");
        assert_eq!(list[0].sub_url, "https://v2.example/sub");
    }
}
