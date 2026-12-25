mod db;
mod proxy_sync;
mod subscription;
mod win32;

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{
    AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
    WindowEvent,
};
use tauri_plugin_autostart::ManagerExt as AutostartExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};
use tauri_plugin_notification::NotificationExt;

use crate::db::{
    AppSettings, ClipboardItem, Database, ShelfItem, SubscriptionInput, SubscriptionItem, TagItem,
};
use crate::proxy_sync::{
    discover_local_proxy_files, import_selected_proxies_to_db, scan_local_proxies,
    DetectedConfigFile, ParsedProxyProfile, ScanLocalProxiesResult, SyncLocalProxiesResult,
};
use crate::subscription::{collect_expiry_alerts, fetch_subscription_userinfo, ExpiryAlert};

const DEFAULT_DRAG_ICON_PNG: &[u8] = include_bytes!("../icons/32x32.png");

pub struct AppState {
    pub db: Arc<Database>,
}

// ============================================================================
// Tauri Commands — 剪贴板
// ============================================================================
#[tauri::command]
fn list_clipboard_items(
    state: State<'_, AppState>,
    search: String,
    content_type: String,
    tag_id: Option<i64>,
    pinned_only: bool,
    limit: Option<i64>,
) -> Result<Vec<ClipboardItem>, String> {
    state
        .db
        .list_clipboard_items(&search, &content_type, tag_id, pinned_only, limit.unwrap_or(250))
}

#[tauri::command]
fn get_clipboard_item(state: State<'_, AppState>, item_id: i64) -> Result<Option<ClipboardItem>, String> {
    state.db.get_clipboard_item(item_id)
}

#[tauri::command]
fn read_image_data_url(path: String) -> Result<String, String> {
    let bytes = std::fs::read(&path).map_err(|e| format!("读取图片失败: {e}"))?;
    let mime = match Path::new(&path)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        Some("gif") => "image/gif",
        Some("bmp") => "image/bmp",
        _ => "image/png",
    };
    Ok(format!("data:{mime};base64,{}", BASE64.encode(bytes)))
}

#[tauri::command]
fn toggle_pin_item(state: State<'_, AppState>, item_id: i64) -> Result<bool, String> {
    state.db.toggle_pin(item_id)
}

#[tauri::command]
fn delete_clipboard_item(state: State<'_, AppState>, item_id: i64) -> Result<bool, String> {
    state.db.delete_clipboard_item(item_id)
}

#[tauri::command]
fn clear_unpinned_items(state: State<'_, AppState>) -> Result<usize, String> {
    state.db.clear_unpinned()
}

#[tauri::command]
fn copy_clipboard_item(
    state: State<'_, AppState>,
    item_id: i64,
    plain_text_only: bool,
) -> Result<(), String> {
    let item = state
        .db
        .get_clipboard_item(item_id)?
        .ok_or_else(|| "未找到该剪贴板记录".to_string())?;
    win32::write_item_to_clipboard(&item, plain_text_only)
}

#[tauri::command]
async fn paste_clipboard_item(
    app: AppHandle,
    state: State<'_, AppState>,
    item_id: i64,
    plain_text_only: bool,
    hide_main: bool,
) -> Result<(), String> {
    let mut item = state
        .db
        .get_clipboard_item(item_id)?
        .ok_or_else(|| "未找到该剪贴板记录".to_string())?;

    if !plain_text_only && item.content_type == "file" {
        let first = item.file_path.lines().next().unwrap_or("").trim();
        if !first.is_empty()
            && item.file_path.lines().count() == 1
            && win32::is_image_extension(Path::new(first))
            && Path::new(first).exists()
        {
            item.content_type = "image".to_string();
            item.file_path = first.to_string();
        }
    }

    win32::write_item_to_clipboard(&item, plain_text_only)?;
    let _ = state.db.mark_used(item_id);

    if hide_main {
        if let Some(win) = app.get_webview_window("main") {
            let _ = win.hide();
        }
    }

    let target_hwnd = win32::get_last_external_hwnd();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(100)).await;
        let cur_fg = win32::get_foreground_hwnd();
        if !win32::is_valid_external_window(cur_fg) && target_hwnd != 0 {
            win32::focus_window(target_hwnd);
            tokio::time::sleep(Duration::from_millis(70)).await;
        }
        win32::send_ctrl_v();
    });

    let _ = app.emit("clipboard-updated", item_id);
    Ok(())
}

#[tauri::command]
async fn open_pin_window(app: AppHandle, state: State<'_, AppState>, item_id: i64) -> Result<(), String> {
    let item = state
        .db
        .get_clipboard_item(item_id)?
        .ok_or_else(|| "未找到该记录".to_string())?;
    let path_str = item.file_path.lines().next().unwrap_or("").trim().to_string();
    let img_path = Path::new(&path_str);
    if !img_path.exists() {
        return Err("图片文件不存在".to_string());
    }

    let (mut w, mut h) = image::image_dimensions(img_path)
        .map(|(iw, ih)| (iw as f64, ih as f64))
        .unwrap_or((420.0, 320.0));
    let max_dim = 560.0;
    if w > max_dim || h > max_dim {
        let scale = (max_dim / w).min(max_dim / h);
        w = (w * scale).max(160.0);
        h = (h * scale).max(120.0);
    }

    let label = format!("pin-{item_id}-{}", chrono::Utc::now().timestamp_millis() % 100_000);
    let url = WebviewUrl::App("index.html".into());
    WebviewWindowBuilder::new(&app, label, url)
        .title("Mint 桌面贴图")
        .inner_size(w + 6.0, h + 6.0)
        .decorations(false)
        .transparent(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(true)
        .center()
        .build()
        .map_err(|e| format!("创建桌面贴图窗口失败: {e}"))?;

    if let Some(main_win) = app.get_webview_window("main") {
        let _ = main_win.hide();
    }
    Ok(())
}

fn close_all_pin_windows(app: &AppHandle) {
    for (label, win) in app.webview_windows() {
        if label.starts_with("pin-") {
            let _ = win.close();
        }
    }
}

// ============================================================================
// Tauri Commands — 文件暂存架（File Shelf）
// ============================================================================
#[tauri::command]
fn list_shelf_items(state: State<'_, AppState>) -> Result<Vec<ShelfItem>, String> {
    state.db.list_shelf_items()
}

#[tauri::command]
fn add_shelf_files(
    app: AppHandle,
    state: State<'_, AppState>,
    paths: Vec<String>,
) -> Result<Vec<ShelfItem>, String> {
    let items = state.db.add_shelf_files(&paths)?;
    let _ = app.emit("shelf-updated", true);
    Ok(items)
}

#[tauri::command]
fn remove_shelf_item(
    app: AppHandle,
    state: State<'_, AppState>,
    id: i64,
) -> Result<(), String> {
    state.db.remove_shelf_item(id)?;
    let _ = app.emit("shelf-updated", true);
    Ok(())
}

#[tauri::command]
fn clear_shelf_items(app: AppHandle, state: State<'_, AppState>) -> Result<usize, String> {
    let count = state.db.clear_shelf_items()?;
    let _ = app.emit("shelf-updated", true);
    Ok(count)
}

#[tauri::command]
fn copy_files_to_clipboard(paths: Vec<String>) -> Result<(), String> {
    win32::write_files_to_clipboard(&paths)
}

#[tauri::command]
fn start_file_drag(window: WebviewWindow, paths: Vec<String>) -> Result<(), String> {
    let valid_paths: Vec<PathBuf> = paths
        .into_iter()
        .map(|s| PathBuf::from(s.trim()))
        .filter(|p| p.exists())
        .collect();
    if valid_paths.is_empty() {
        return Err("文件不存在，无法拖出".to_string());
    }

    let preview = if valid_paths.len() == 1 && win32::is_image_extension(&valid_paths[0]) {
        drag::Image::File(valid_paths[0].clone())
    } else {
        drag::Image::Raw(DEFAULT_DRAG_ICON_PNG.to_vec())
    };

    let win_clone = window.clone();
    window
        .run_on_main_thread(move || {
            let item = drag::DragItem::Files(valid_paths);
            let options = drag::Options {
                skip_animatation_on_cancel_or_failure: true,
                mode: drag::DragMode::Copy,
            };
            let _ = drag::start_drag(&win_clone, item, preview, |_, _| {}, options);
        })
        .map_err(|e| format!("启动原生文件拖出失败: {e}"))
}

#[tauri::command]
async fn open_shelf_drawer(app: AppHandle) -> Result<(), String> {
    if let Some(existing) = app.get_webview_window("shelf-drawer") {
        let _ = existing.unminimize();
        let _ = existing.show();
        let _ = existing.set_focus();
        return Ok(());
    }

    let url = WebviewUrl::App("index.html".into());
    let drawer = WebviewWindowBuilder::new(&app, "shelf-drawer", url)
        .title("Mint 文件暂存抽屉")
        .inner_size(320.0, 440.0)
        .min_inner_size(280.0, 300.0)
        .decorations(false)
        .transparent(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(true)
        .position(48.0, 120.0)
        .build()
        .map_err(|e| format!("打开悬浮文件抽屉失败: {e}"))?;

    #[cfg(target_os = "windows")]
    {
        let _ = window_vibrancy::apply_acrylic(&drawer, Some((15, 17, 23, 220)));
    }
    Ok(())
}

async fn toggle_shelf_drawer(app: AppHandle) {
    if let Some(existing) = app.get_webview_window("shelf-drawer") {
        let _ = existing.close();
    } else {
        let _ = open_shelf_drawer(app).await;
    }
}

// ============================================================================
// Tauri Commands — 标签
// ============================================================================
#[tauri::command]
fn list_tags(state: State<'_, AppState>) -> Result<Vec<TagItem>, String> {
    state.db.list_tags()
}

#[tauri::command]
fn create_tag(state: State<'_, AppState>, name: String, color: String) -> Result<TagItem, String> {
    state.db.create_tag(&name, &color)
}

#[tauri::command]
fn delete_tag(state: State<'_, AppState>, tag_id: i64) -> Result<(), String> {
    state.db.delete_tag(tag_id)
}

#[tauri::command]
fn toggle_item_tag(state: State<'_, AppState>, item_id: i64, tag_id: i64) -> Result<bool, String> {
    state.db.toggle_item_tag(item_id, tag_id)
}

// ============================================================================
// Tauri Commands — 代理监控
// ============================================================================
#[tauri::command]
fn list_subscriptions(state: State<'_, AppState>) -> Result<Vec<SubscriptionItem>, String> {
    state.db.list_subscriptions()
}

#[tauri::command]
fn save_subscription(
    state: State<'_, AppState>,
    input: SubscriptionInput,
) -> Result<SubscriptionItem, String> {
    state.db.save_subscription(&input)
}

#[tauri::command]
fn delete_subscription(state: State<'_, AppState>, id: i64) -> Result<(), String> {
    state.db.delete_subscription(id)
}

#[tauri::command]
fn renew_subscription(state: State<'_, AppState>, id: i64) -> Result<SubscriptionItem, String> {
    state.db.renew_subscription(id)
}

#[tauri::command]
async fn sync_subscription_usage(
    state: State<'_, AppState>,
    id: i64,
) -> Result<SubscriptionItem, String> {
    let settings = state.db.get_settings()?;
    let item = state
        .db
        .list_subscriptions()?
        .into_iter()
        .find(|s| s.id == id)
        .ok_or_else(|| "未找到该订阅记录".to_string())?;

    let parsed = fetch_subscription_userinfo(&item.sub_url, &settings.proxy_url).await?;
    state.db.update_subscription_sync(
        id,
        parsed.used_traffic,
        parsed.total_traffic,
        parsed.expire_date,
        parsed.web_page_url,
    )
}

#[tauri::command]
fn update_subscription_url(
    state: State<'_, AppState>,
    id: i64,
    url: String,
) -> Result<SubscriptionItem, String> {
    state.db.update_subscription_url(id, &url)
}

#[tauri::command]
fn get_expiry_alerts(state: State<'_, AppState>) -> Result<Vec<ExpiryAlert>, String> {
    let items = state.db.list_subscriptions()?;
    Ok(collect_expiry_alerts(&items))
}

#[tauri::command]
fn detect_local_proxy_files(state: State<'_, AppState>) -> Result<Vec<DetectedConfigFile>, String> {
    let settings = state.db.get_settings()?;
    Ok(discover_local_proxy_files(&settings.proxy_config_path))
}

#[tauri::command]
fn scan_local_proxies_cmd(state: State<'_, AppState>) -> Result<ScanLocalProxiesResult, String> {
    scan_local_proxies(&state.db)
}

#[tauri::command]
fn import_selected_proxies(
    app: AppHandle,
    state: State<'_, AppState>,
    selected: Vec<ParsedProxyProfile>,
) -> Result<SyncLocalProxiesResult, String> {
    let result = import_selected_proxies_to_db(&state.db, selected)?;
    let alerts = collect_expiry_alerts(&result.subscriptions);
    let _ = app.emit("expiry-alerts", &alerts);
    Ok(result)
}

#[tauri::command]
fn set_proxy_config_path(state: State<'_, AppState>, path: String) -> Result<(), String> {
    state.db.set_setting_value("proxy_config_path", &path)
}

#[tauri::command]
fn reveal_in_explorer(path: String) -> Result<(), String> {
    #[cfg(windows)]
    {
        let target = path.lines().next().unwrap_or("").trim();
        if target.is_empty() {
            return Err("路径为空".to_string());
        }
        let p = Path::new(target);
        if p.exists() {
            let _ = std::process::Command::new("explorer")
                .args(["/select,", target])
                .spawn();
        } else if let Some(parent) = p.parent().filter(|pp| pp.exists()) {
            let _ = std::process::Command::new("explorer").arg(parent).spawn();
        }
    }
    Ok(())
}

// ============================================================================
// Tauri Commands — 设置
// ============================================================================
#[tauri::command]
fn get_settings(state: State<'_, AppState>) -> Result<AppSettings, String> {
    state.db.get_settings()
}

#[tauri::command]
fn get_db_path(state: State<'_, AppState>) -> String {
    state.db.data_dir.join("mint.db").to_string_lossy().to_string()
}

#[tauri::command]
fn save_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    settings: AppSettings,
) -> Result<String, String> {
    state.db.save_settings(&settings)?;

    let autostart = app.autolaunch();
    if settings.autostart {
        let _ = autostart.enable();
    } else {
        let _ = autostart.disable();
    }

    register_app_hotkeys(&app, &settings)
}

// ============================================================================
// 窗口显隐、全局热键与到期巡检
// ============================================================================
fn show_main_window(app: &AppHandle, tab: Option<&str>) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
        #[cfg(windows)]
        if let Ok(hwnd) = win.hwnd() {
            win32::focus_window(hwnd.0 as isize);
        }
        if let Some(t) = tab {
            let _ = app.emit("switch-tab", t);
        }
        let _ = app.emit("window-summoned", true);
    }
}

fn toggle_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let visible = win.is_visible().unwrap_or(false);
        let focused = win.is_focused().unwrap_or(false);
        if visible && focused {
            let _ = win.hide();
        } else {
            show_main_window(app, Some("clipboard"));
        }
    }
}

fn register_app_hotkeys(app: &AppHandle, settings: &AppSettings) -> Result<String, String> {
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();

    let mut messages = Vec::new();
    let clip_sc = settings.hotkey_clipboard.trim();
    if !clip_sc.is_empty() {
        match clip_sc.parse::<Shortcut>() {
            Ok(shortcut) => {
                if let Err(e) = gs.on_shortcut(shortcut, |app_handle, _sc, event| {
                    if event.state == ShortcutState::Pressed {
                        toggle_main_window(app_handle);
                    }
                }) {
                    messages.push(format!("呼出快捷键 {clip_sc} 注册失败（可能被其他软件占用）: {e}"));
                } else {
                    messages.push(format!("已注册 {clip_sc}"));
                }
            }
            Err(e) => messages.push(format!("无效快捷键 {clip_sc}: {e}")),
        }
    }

    let plain_sc = settings.hotkey_plain_paste.trim();
    if !plain_sc.is_empty() && !plain_sc.eq_ignore_ascii_case(clip_sc) {
        if let Ok(shortcut) = plain_sc.parse::<Shortcut>() {
            let _ = gs.on_shortcut(shortcut, |app_handle, _sc, event| {
                if event.state == ShortcutState::Pressed {
                    let state = app_handle.state::<AppState>();
                    if let Ok(Some(latest)) = state.db.get_latest_clipboard_item() {
                        if win32::write_item_to_clipboard(&latest, true).is_ok() {
                            let _ = state.db.mark_used(latest.id);
                            std::thread::spawn(|| {
                                std::thread::sleep(Duration::from_millis(45));
                                win32::send_ctrl_v();
                            });
                        }
                    }
                }
            });
        }
    }

    let drawer_sc = settings.hotkey_shelf_drawer.trim();
    if !drawer_sc.is_empty()
        && !drawer_sc.eq_ignore_ascii_case(clip_sc)
        && !drawer_sc.eq_ignore_ascii_case(plain_sc)
    {
        match drawer_sc.parse::<Shortcut>() {
            Ok(shortcut) => {
                if let Err(e) = gs.on_shortcut(shortcut, |app_handle, _sc, event| {
                    if event.state == ShortcutState::Pressed {
                        let h = app_handle.clone();
                        tauri::async_runtime::spawn(async move {
                            toggle_shelf_drawer(h).await;
                        });
                    }
                }) {
                    messages.push(format!("悬浮抽屉快捷键 {drawer_sc} 注册失败: {e}"));
                } else {
                    messages.push(format!("悬浮抽屉 {drawer_sc}"));
                }
            }
            Err(e) => messages.push(format!("无效快捷键 {drawer_sc}: {e}")),
        }
    }

    Ok(messages.join("；"))
}

fn check_and_notify_expiries(app: &AppHandle, db: &Database, notify_system: bool) {
    let Ok(items) = db.list_subscriptions() else {
        return;
    };
    let alerts = collect_expiry_alerts(&items);
    let _ = app.emit("expiry-alerts", &alerts);

    if notify_system && !alerts.is_empty() {
        let summary = alerts
            .iter()
            .take(3)
            .map(|a| {
                if a.days_left < 0 {
                    format!("{}（已过期 {} 天）", a.name, -a.days_left)
                } else if a.days_left == 0 {
                    format!("{}（今日到期）", a.name)
                } else {
                    format!("{}（剩 {} 天）", a.name, a.days_left)
                }
            })
            .collect::<Vec<_>>()
            .join("、");
        let _ = app
            .notification()
            .builder()
            .title("Mint 代理到期提醒")
            .body(summary)
            .show();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let db = Arc::new(Database::open().expect("无法初始化 Mint SQLite 数据库"));

    // 将 WebView2 用户数据目录隔离到 exe 同级 data/webview2，
    // 彻底避免在不同目录运行便携版 exe 时触发 Windows WebView2 0x800700AA (资源在使用中) 崩溃
    let wv2_dir = db.data_dir.join("webview2");
    let _ = std::fs::create_dir_all(&wv2_dir);
    std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", &wv2_dir);

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main_window(app, None);
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .manage(AppState { db: db.clone() })
        .setup(move |app| {
            let handle = app.handle().clone();

            if let Some(main_win) = app.get_webview_window("main") {
                #[cfg(target_os = "windows")]
                {
                    let _ = window_vibrancy::apply_acrylic(&main_win, Some((15, 17, 23, 215)));
                }
            }

            let i_show = MenuItem::with_id(app, "show", "打开 Mint", true, None::<&str>)?;
            let i_clip = MenuItem::with_id(app, "clipboard", "超级剪贴板", true, None::<&str>)?;
            let i_shelf = MenuItem::with_id(app, "shelf", "文件暂存架", true, None::<&str>)?;
            let i_drawer = MenuItem::with_id(app, "shelf_drawer", "弹出悬浮文件抽屉", true, None::<&str>)?;
            let i_mon = MenuItem::with_id(app, "monitor", "代理监控", true, None::<&str>)?;
            let i_set = MenuItem::with_id(app, "settings", "偏好设置", true, None::<&str>)?;
            let i_close_pins =
                MenuItem::with_id(app, "close_pins", "关闭所有桌面贴图", true, None::<&str>)?;
            let sep = PredefinedMenuItem::separator(app)?;
            let i_quit = MenuItem::with_id(app, "quit", "退出 Mint", true, None::<&str>)?;
            let tray_menu = Menu::with_items(
                app,
                &[&i_show, &i_clip, &i_shelf, &i_drawer, &i_mon, &i_set, &i_close_pins, &sep, &i_quit],
            )?;

            let mut tray_builder = TrayIconBuilder::with_id("main-tray")
                .tooltip("Mint — 效率与代理监控中心")
                .menu(&tray_menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app_h, event| match event.id.as_ref() {
                    "show" => show_main_window(app_h, None),
                    "clipboard" => show_main_window(app_h, Some("clipboard")),
                    "shelf" => show_main_window(app_h, Some("shelf")),
                    "shelf_drawer" => {
                        let app_clone = app_h.clone();
                        tauri::async_runtime::spawn(async move {
                            let _ = open_shelf_drawer(app_clone).await;
                        });
                    }
                    "monitor" => show_main_window(app_h, Some("monitor")),
                    "settings" => show_main_window(app_h, Some("settings")),
                    "close_pins" => close_all_pin_windows(app_h),
                    "quit" => app_h.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        toggle_main_window(tray.app_handle());
                    }
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }
            let _ = tray_builder.build(app)?;

            if let Ok(settings) = db.get_settings() {
                let _ = register_app_hotkeys(&handle, &settings);
            }

            win32::spawn_foreground_tracker();
            let emit_handle = handle.clone();
            win32::spawn_clipboard_listener(db.clone(), move |item_id, _is_new| {
                let _ = emit_handle.emit("clipboard-updated", item_id);
            });

            let bg_handle = handle.clone();
            let bg_db = db.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_secs(3)).await;
                check_and_notify_expiries(&bg_handle, &bg_db, true);
                loop {
                    tokio::time::sleep(Duration::from_secs(6 * 3600)).await;
                    check_and_notify_expiries(&bg_handle, &bg_db, true);
                }
            });

            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main" {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            list_clipboard_items,
            get_clipboard_item,
            read_image_data_url,
            toggle_pin_item,
            delete_clipboard_item,
            clear_unpinned_items,
            copy_clipboard_item,
            paste_clipboard_item,
            open_pin_window,
            list_shelf_items,
            add_shelf_files,
            remove_shelf_item,
            clear_shelf_items,
            copy_files_to_clipboard,
            start_file_drag,
            open_shelf_drawer,
            list_tags,
            create_tag,
            delete_tag,
            toggle_item_tag,
            list_subscriptions,
            save_subscription,
            delete_subscription,
            renew_subscription,
            sync_subscription_usage,
            update_subscription_url,
            get_expiry_alerts,
            detect_local_proxy_files,
            scan_local_proxies_cmd,
            import_selected_proxies,
            set_proxy_config_path,
            reveal_in_explorer,
            get_settings,
            get_db_path,
            save_settings,
        ])
        .run(tauri::generate_context!())
        .expect("运行 Mint Tauri 应用失败");
}
