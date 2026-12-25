use chrono::{DateTime, Local, NaiveDate, Utc};
use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::time::Duration;

use crate::db::SubscriptionItem;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ParsedSubUsage {
    pub used_traffic: i64,
    pub total_traffic: i64,
    pub expire_date: Option<String>,
    pub web_page_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExpiryAlert {
    pub id: i64,
    pub name: String,
    pub days_left: i64,
    pub expire_date: String,
}

pub fn build_http_client(proxy_url: &str, user_agent: &str) -> Result<Client, String> {
    let mut builder = Client::builder()
        .timeout(Duration::from_secs(15))
        .user_agent(user_agent);

    let trimmed = proxy_url.trim();
    if !trimmed.is_empty() {
        let proxy = reqwest::Proxy::all(trimmed).map_err(|e| format!("代理地址无效: {e}"))?;
        builder = builder.proxy(proxy);
    }

    builder
        .build()
        .map_err(|e| format!("创建 HTTP 客户端失败: {e}"))
}

pub fn parse_userinfo_header(header_val: &str) -> Option<ParsedSubUsage> {
    let mut upload: i64 = 0;
    let mut download: i64 = 0;
    let mut total: i64 = 0;
    let mut expire: Option<i64> = None;
    let mut matched = false;

    for part in header_val.split(';') {
        let mut kv = part.trim().splitn(2, '=');
        let key = kv.next().unwrap_or("").trim().to_lowercase();
        let val = kv.next().unwrap_or("").trim();
        if key.is_empty() || val.is_empty() {
            continue;
        }
        let parsed_num = val
            .parse::<i64>()
            .ok()
            .or_else(|| val.parse::<f64>().ok().map(|f| f as i64));
        if let Some(num) = parsed_num {
            match key.as_str() {
                "upload" => {
                    upload = num.max(0);
                    matched = true;
                }
                "download" => {
                    download = num.max(0);
                    matched = true;
                }
                "total" => {
                    total = num.max(0);
                    matched = true;
                }
                "expire" => {
                    if num > 0 {
                        expire = Some(num);
                    }
                    matched = true;
                }
                _ => {}
            }
        }
    }

    if !matched {
        return None;
    }

    let expire_date = expire.and_then(|ts| {
        DateTime::<Utc>::from_timestamp(ts, 0)
            .map(|dt| dt.with_timezone(&Local).format("%Y-%m-%d").to_string())
    });

    Some(ParsedSubUsage {
        used_traffic: upload.saturating_add(download),
        total_traffic: total,
        expire_date,
        web_page_url: None,
    })
}

pub async fn fetch_subscription_userinfo(
    sub_url: &str,
    proxy_url: &str,
) -> Result<ParsedSubUsage, String> {
    let url = sub_url.trim();
    if url.is_empty() {
        return Err("订阅链接为空".to_string());
    }

    // 兼容各类机场后端（V2Board / Xboard / SSPanel / Flybit 等），按主流客户端 UA 依次尝试
    let user_agents = [
        "clash-verge/v2.2.3",
        "mihomo/1.19.0",
        "ClashMetaForAndroid/2.11.0",
        "ClashforWindows/0.20.39",
    ];

    let mut last_err = String::from("未能从订阅响应头读取流量信息");
    for ua in user_agents {
        let client = build_http_client(proxy_url, ua)?;
        let resp = match client.get(url).send().await {
            Ok(r) => r,
            Err(e) => {
                last_err = format!("请求订阅链接失败: {e}");
                continue;
            }
        };

        if !resp.status().is_success() {
            last_err = format!("订阅服务器返回状态码 {}", resp.status());
            // 422 / 403 / 400 常见于机场校验特定客户端 UA，继续尝试下一个 UA
            if resp.status().as_u16() == 422
                || resp.status().as_u16() == 403
                || resp.status().as_u16() == 400
            {
                continue;
            }
            return Err(last_err);
        }

        let web_page_url = resp
            .headers()
            .get("profile-web-page-url")
            .and_then(|v| v.to_str().ok())
            .map(|s| s.trim().to_string())
            .filter(|s| s.starts_with("http://") || s.starts_with("https://"));

        if let Some(header) = resp
            .headers()
            .get("subscription-userinfo")
            .and_then(|v| v.to_str().ok())
        {
            if let Some(mut parsed) = parse_userinfo_header(header) {
                parsed.web_page_url = web_page_url;
                return Ok(parsed);
            }
            last_err = format!("无法解析 subscription-userinfo: {header}");
        } else {
            last_err = "响应头中未找到 subscription-userinfo 字段".to_string();
        }
    }

    Err(last_err)
}

pub fn collect_expiry_alerts(items: &[SubscriptionItem]) -> Vec<ExpiryAlert> {
    let today = Local::now().date_naive();
    let mut alerts = Vec::new();
    for item in items {
        let Ok(exp) = NaiveDate::parse_from_str(item.expire_date.trim(), "%Y-%m-%d") else {
            continue;
        };
        let days_left = (exp - today).num_days();
        let threshold = item.remind_days.max(1);
        if days_left <= threshold {
            alerts.push(ExpiryAlert {
                id: item.id,
                name: item.name.clone(),
                days_left,
                expire_date: item.expire_date.clone(),
            });
        }
    }
    alerts.sort_by_key(|a| a.days_left);
    alerts
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_userinfo_header() {
        let parsed = parse_userinfo_header(
            "upload=1073741824; download=2147483648; total=107374182400; expire=1798761600",
        )
        .expect("should parse userinfo");
        assert_eq!(parsed.used_traffic, 3_221_225_472);
        assert_eq!(parsed.total_traffic, 107_374_182_400);
        assert!(parsed.expire_date.is_some());
    }
}
