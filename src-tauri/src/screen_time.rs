use chrono::Local;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

use crate::db::Database;
use crate::win32;

const SAMPLE_INTERVAL_SECS: u64 = 4;
const IDLE_THRESHOLD_SECS: u64 = 180; // 3 分钟无键鼠操作视为挂机/闲置，自动暂停计时

pub struct ScreenTimeRuntime {
    state: Mutex<(String, bool)>,
}

impl ScreenTimeRuntime {
    pub fn new() -> Self {
        Self {
            state: Mutex::new((String::new(), false)),
        }
    }

    pub fn snapshot(&self) -> (String, bool) {
        self.state
            .lock()
            .map(|g| g.clone())
            .unwrap_or_else(|_| (String::new(), false))
    }

    fn update(&self, app_name: String, is_idle: bool) {
        if let Ok(mut guard) = self.state.lock() {
            *guard = (app_name, is_idle);
        }
    }
}

pub fn prettify_app_name(raw_process: &str) -> String {
    let trimmed = raw_process.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    match trimmed.to_ascii_lowercase().as_str() {
        "code" => "VS Code".to_string(),
        "chrome" => "Google Chrome".to_string(),
        "msedge" => "Microsoft Edge".to_string(),
        "firefox" => "Firefox".to_string(),
        "wechat" | "weixin" => "微信".to_string(),
        "qq" => "QQ".to_string(),
        "explorer" => "资源管理器".to_string(),
        "windowsterminal" => "Windows Terminal".to_string(),
        "powershell" | "pwsh" => "PowerShell".to_string(),
        "cmd" => "命令提示符".to_string(),
        "jianyingpro" => "剪映专业版".to_string(),
        "wps" => "WPS Office".to_string(),
        "winword" => "Microsoft Word".to_string(),
        "excel" => "Microsoft Excel".to_string(),
        "powerpnt" => "PowerPoint".to_string(),
        "clash-verge" => "Clash Verge".to_string(),
        "pixpin" => "PixPin".to_string(),
        "notepad" => "记事本".to_string(),
        "antigravity" => "Antigravity".to_string(),
        "cursor" => "Cursor".to_string(),
        "obsidian" => "Obsidian".to_string(),
        "notion" => "Notion".to_string(),
        "feishu" | "lark" => "飞书".to_string(),
        "dingtalk" => "钉钉".to_string(),
        "cloudmusic" => "网易云音乐".to_string(),
        "spotify" => "Spotify".to_string(),
        "steam" => "Steam".to_string(),
        "mintlilac" => "MintLilac".to_string(),
        _ => trimmed.to_string(),
    }
}

pub fn spawn_screen_time_tracker(
    db: Arc<Database>,
    runtime: Arc<ScreenTimeRuntime>,
    app_handle: AppHandle,
) {
    std::thread::spawn(move || {
        let mut ticks: u64 = 0;
        loop {
            std::thread::sleep(Duration::from_secs(SAMPLE_INTERVAL_SECS));
            ticks = ticks.wrapping_add(1);

            let idle_secs = win32::get_idle_seconds();
            if idle_secs >= IDLE_THRESHOLD_SECS {
                runtime.update(String::new(), true);
                if ticks % 3 == 0 {
                    let _ = app_handle.emit("screen-time-updated", true);
                }
                continue;
            }

            if let Some((raw_app, title)) = win32::get_active_window_info() {
                let pretty = prettify_app_name(&raw_app);
                let today = Local::now().format("%Y-%m-%d").to_string();
                let _ = db.record_app_usage(&today, &pretty, &title, SAMPLE_INTERVAL_SECS as i64);
                runtime.update(pretty, false);
                // 每 2 次采样（8 秒）通知前端刷新一次看板
                if ticks % 2 == 0 {
                    let _ = app_handle.emit("screen-time-updated", true);
                }
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_prettify_app_name() {
        assert_eq!(prettify_app_name("Code"), "VS Code");
        assert_eq!(prettify_app_name("msedge"), "Microsoft Edge");
        assert_eq!(prettify_app_name("WeChat"), "微信");
        assert_eq!(prettify_app_name("MyCustomTool"), "MyCustomTool");
    }
}
