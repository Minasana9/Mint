use image::{DynamicImage, ImageFormat, RgbaImage};
use once_cell::sync::Lazy;
use regex::Regex;
use sha2::{Digest, Sha256};
use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicI64, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use crate::db::{ClipboardItem, Database};

static SUPPRESS_UNTIL_MS: AtomicU64 = AtomicU64::new(0);
static LAST_EXTERNAL_HWND: AtomicI64 = AtomicI64::new(0);

static SENSITIVE_PATTERNS: Lazy<Vec<Regex>> = Lazy::new(|| {
    [
        r"\bAIza[0-9A-Za-z_\-]{25,}\b",
        r"\bsk-[A-Za-z0-9_\-]{16,}\b",
        r"\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b",
        r"\bAKIA[0-9A-Z]{16}\b",
        r"-----BEGIN [A-Z ]*PRIVATE KEY-----",
        r"(?i)\bbearer\s+[A-Za-z0-9\-._~+/]+=*\b",
    ]
    .iter()
    .filter_map(|p| Regex::new(p).ok())
    .collect()
});

pub fn detect_sensitive_text(text: &str) -> bool {
    if text.is_empty() || text.len() > 100_000 {
        return false;
    }
    SENSITIVE_PATTERNS.iter().any(|re| re.is_match(text))
}

fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

pub fn suppress_capture_for(ms: u64) {
    let target = now_epoch_ms().saturating_add(ms);
    SUPPRESS_UNTIL_MS.fetch_max(target, Ordering::SeqCst);
}

fn is_suppressed() -> bool {
    now_epoch_ms() < SUPPRESS_UNTIL_MS.load(Ordering::SeqCst)
}

pub fn get_last_external_hwnd() -> isize {
    LAST_EXTERNAL_HWND.load(Ordering::SeqCst) as isize
}

pub fn set_last_external_hwnd(hwnd: isize) {
    if hwnd != 0 {
        LAST_EXTERNAL_HWND.store(hwnd as i64, Ordering::SeqCst);
    }
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
}

pub fn is_image_extension(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|s| {
            matches!(
                s.to_ascii_lowercase().as_str(),
                "png" | "jpg" | "jpeg" | "bmp" | "webp" | "gif"
            )
        })
        .unwrap_or(false)
}

// ============================================================================
// Windows 原生实现
// ============================================================================
#[cfg(windows)]
mod imp {
    use super::*;
    use std::ffi::OsString;
    use std::os::windows::ffi::{OsStrExt, OsStringExt};
    use std::ptr::{copy_nonoverlapping, null_mut};
    use windows::core::{w, PCWSTR, PWSTR};
    use windows::Win32::Foundation::{HANDLE, HGLOBAL, HWND, LPARAM, LRESULT, MAX_PATH, WPARAM};
    use windows::Win32::Graphics::Gdi::BITMAPINFOHEADER;
    use windows::Win32::System::DataExchange::{
        AddClipboardFormatListener, CloseClipboard, EmptyClipboard, GetClipboardData,
        IsClipboardFormatAvailable, OpenClipboard, RegisterClipboardFormatW, SetClipboardData,
    };
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock, GMEM_MOVEABLE};
    use windows::Win32::System::Threading::{
        AttachThreadInput, GetCurrentThreadId, OpenProcess, QueryFullProcessImageNameW,
        PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        GetAsyncKeyState, MapVirtualKeyW, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT,
        KEYEVENTF_KEYUP, MAP_VIRTUAL_KEY_TYPE, VIRTUAL_KEY, VK_CONTROL, VK_MENU, VK_SHIFT, VK_V,
    };
    use windows::Win32::UI::Shell::{DragQueryFileW, DROPFILES, HDROP};
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DispatchMessageW, GetClassNameW, GetForegroundWindow,
        GetMessageW, GetWindowThreadProcessId, IsIconic, IsWindow, RegisterClassW,
        SetForegroundWindow, ShowWindow, TranslateMessage, HWND_MESSAGE, MSG, SW_RESTORE,
        WINDOW_EX_STYLE, WINDOW_STYLE, WM_CLIPBOARDUPDATE, WNDCLASSW,
    };

    const CF_DIB: u32 = 8;
    const CF_UNICODETEXT: u32 = 13;
    const CF_HDROP: u32 = 15;
    const BI_RGB: u32 = 0;
    const BI_BITFIELDS: u32 = 3;

    pub fn get_foreground_hwnd() -> isize {
        unsafe { GetForegroundWindow().0 as isize }
    }

    pub fn get_window_pid(hwnd: isize) -> u32 {
        if hwnd == 0 {
            return 0;
        }
        unsafe {
            let mut pid = 0u32;
            GetWindowThreadProcessId(HWND(hwnd as *mut _), Some(&mut pid));
            pid
        }
    }

    pub fn get_window_class_name(hwnd: isize) -> String {
        if hwnd == 0 {
            return String::new();
        }
        unsafe {
            let mut buf = [0u16; 256];
            let len = GetClassNameW(HWND(hwnd as *mut _), &mut buf);
            if len <= 0 {
                return String::new();
            }
            String::from_utf16_lossy(&buf[..len as usize])
        }
    }

    pub fn is_valid_external_window(hwnd: isize) -> bool {
        if hwnd == 0 {
            return false;
        }
        let pid = get_window_pid(hwnd);
        if pid == 0 || pid == std::process::id() {
            return false;
        }
        let cls = get_window_class_name(hwnd);
        if matches!(
            cls.as_str(),
            "Shell_TrayWnd"
                | "Shell_SecondaryTrayWnd"
                | "NotifyIconOverflowWindow"
                | "TopLevelWindowForOverflowXamlIsland"
                | "Windows.UI.Core.CoreWindow"
                | "Progman"
                | "WorkerW"
                | "Xaml_WindowedPopupClass"
                | "MintLilacClipboardListenerClass"
        ) {
            return false;
        }
        true
    }

    pub fn get_foreground_app_name() -> String {
        let hwnd = get_foreground_hwnd();
        let pid = get_window_pid(hwnd);
        if pid == 0 {
            return String::new();
        }
        unsafe {
            let Ok(handle) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
                return String::new();
            };
            let mut buf = vec![0u16; 512];
            let mut size = buf.len() as u32;
            let ok = QueryFullProcessImageNameW(
                handle,
                PROCESS_NAME_WIN32,
                PWSTR(buf.as_mut_ptr()),
                &mut size,
            )
            .is_ok();
            let _ = windows::Win32::Foundation::CloseHandle(handle);
            if !ok || size == 0 {
                return String::new();
            }
            let full = OsString::from_wide(&buf[..size as usize]);
            PathBuf::from(full)
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_string()
        }
    }

    pub fn focus_window(hwnd_raw: isize) -> bool {
        if hwnd_raw == 0 {
            return false;
        }
        unsafe {
            let target = HWND(hwnd_raw as *mut _);
            if !IsWindow(target).as_bool() {
                return false;
            }
            if IsIconic(target).as_bool() {
                let _ = ShowWindow(target, SW_RESTORE);
            }
            let cur_fg = GetForegroundWindow();
            if cur_fg == target {
                return true;
            }
            let cur_tid = GetCurrentThreadId();
            let fg_tid = if !cur_fg.0.is_null() {
                GetWindowThreadProcessId(cur_fg, None)
            } else {
                0
            };
            let target_tid = GetWindowThreadProcessId(target, None);

            let attached_fg = fg_tid != 0 && fg_tid != cur_tid
                && AttachThreadInput(cur_tid, fg_tid, true).as_bool();
            let attached_target = target_tid != 0 && target_tid != cur_tid && target_tid != fg_tid
                && AttachThreadInput(cur_tid, target_tid, true).as_bool();

            let ok = SetForegroundWindow(target).as_bool();

            if attached_target {
                let _ = AttachThreadInput(cur_tid, target_tid, false);
            }
            if attached_fg {
                let _ = AttachThreadInput(cur_tid, fg_tid, false);
            }
            ok
        }
    }

    fn key_event(vk: VIRTUAL_KEY, key_up: bool) -> INPUT {
        let scan = unsafe { MapVirtualKeyW(vk.0 as u32, MAP_VIRTUAL_KEY_TYPE(0)) as u16 };
        INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: vk,
                    wScan: scan,
                    dwFlags: if key_up {
                        KEYEVENTF_KEYUP
                    } else {
                        Default::default()
                    },
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        }
    }

    pub fn send_ctrl_v() {
        unsafe {
            // 先释放可能尚未松开的 Alt/Shift，防止触发异常组合键
            let mut releases = Vec::new();
            if (GetAsyncKeyState(VK_MENU.0 as i32) as u16 & 0x8000) != 0 {
                releases.push(key_event(VK_MENU, true));
            }
            if (GetAsyncKeyState(VK_SHIFT.0 as i32) as u16 & 0x8000) != 0 {
                releases.push(key_event(VK_SHIFT, true));
            }
            if !releases.is_empty() {
                SendInput(&releases, std::mem::size_of::<INPUT>() as i32);
                std::thread::sleep(Duration::from_millis(20));
            }

            // 分步发送 Ctrl↓ -> V↓ -> V↑ -> Ctrl↑，确保 Electron / Chromium / Antigravity 稳定接收
            let ctrl_down = [key_event(VK_CONTROL, false)];
            let v_down = [key_event(VK_V, false)];
            let v_up = [key_event(VK_V, true)];
            let ctrl_up = [key_event(VK_CONTROL, true)];

            SendInput(&ctrl_down, std::mem::size_of::<INPUT>() as i32);
            std::thread::sleep(Duration::from_millis(20));
            SendInput(&v_down, std::mem::size_of::<INPUT>() as i32);
            std::thread::sleep(Duration::from_millis(25));
            SendInput(&v_up, std::mem::size_of::<INPUT>() as i32);
            std::thread::sleep(Duration::from_millis(20));
            SendInput(&ctrl_up, std::mem::size_of::<INPUT>() as i32);
        }
    }

    fn open_clipboard_retry() -> bool {
        for _ in 0..8 {
            if unsafe { OpenClipboard(HWND(null_mut())) }.is_ok() {
                return true;
            }
            std::thread::sleep(Duration::from_millis(15));
        }
        false
    }

    fn alloc_global(bytes: &[u8]) -> Result<HGLOBAL, String> {
        unsafe {
            let hmem = GlobalAlloc(GMEM_MOVEABLE, bytes.len())
                .map_err(|e| format!("GlobalAlloc 失败: {e}"))?;
            let ptr = GlobalLock(hmem) as *mut u8;
            if ptr.is_null() {
                return Err("GlobalLock 返回空指针".to_string());
            }
            copy_nonoverlapping(bytes.as_ptr(), ptr, bytes.len());
            let _ = GlobalUnlock(hmem);
            Ok(hmem)
        }
    }

    fn encode_utf16_nul(s: &str) -> Vec<u8> {
        let mut wide: Vec<u16> = s.encode_utf16().collect();
        wide.push(0);
        let mut bytes = Vec::with_capacity(wide.len() * 2);
        for w in wide {
            bytes.extend_from_slice(&w.to_le_bytes());
        }
        bytes
    }

    fn build_cf_html(fragment: &str) -> Vec<u8> {
        let prefix = "Version:0.9\r\nStartHTML:0000000000\r\nEndHTML:0000000000\r\nStartFragment:0000000000\r\nEndFragment:0000000000\r\n";
        let html_head = "<html><body><!--StartFragment-->";
        let html_tail = "<!--EndFragment--></body></html>";
        let start_html = prefix.len();
        let start_frag = start_html + html_head.len();
        let end_frag = start_frag + fragment.len();
        let end_html = end_frag + html_tail.len();
        let header = format!(
            "Version:0.9\r\nStartHTML:{start_html:010}\r\nEndHTML:{end_html:010}\r\nStartFragment:{start_frag:010}\r\nEndFragment:{end_frag:010}\r\n"
        );
        let mut full = format!("{header}{html_head}{fragment}{html_tail}").into_bytes();
        full.push(0);
        full
    }

    fn encode_image_to_dib(img: &DynamicImage) -> Vec<u8> {
        let rgba = img.to_rgba8();
        let (w, h) = rgba.dimensions();
        let pixel_bytes = (w * h * 4) as usize;
        let header_size = std::mem::size_of::<BITMAPINFOHEADER>();
        let mut out = vec![0u8; header_size + pixel_bytes];

        let bih = BITMAPINFOHEADER {
            biSize: header_size as u32,
            biWidth: w as i32,
            biHeight: h as i32, // 正值代表标准 bottom-up DIB
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB,
            biSizeImage: pixel_bytes as u32,
            biXPelsPerMeter: 0,
            biYPelsPerMeter: 0,
            biClrUsed: 0,
            biClrImportant: 0,
        };
        unsafe {
            copy_nonoverlapping(
                (&bih as *const BITMAPINFOHEADER) as *const u8,
                out.as_mut_ptr(),
                header_size,
            );
        }

        let mut offset = header_size;
        for y in (0..h).rev() {
            for x in 0..w {
                let p = rgba.get_pixel(x, y).0;
                out[offset] = p[2]; // B
                out[offset + 1] = p[1]; // G
                out[offset + 2] = p[0]; // R
                out[offset + 3] = p[3]; // A
                offset += 4;
            }
        }
        out
    }

    pub fn write_files_to_clipboard(paths: &[String]) -> Result<(), String> {
        let valid: Vec<&str> = paths
            .iter()
            .map(|s| s.trim())
            .filter(|s| !s.is_empty() && Path::new(s).exists())
            .collect();
        if valid.is_empty() {
            return Err("没有可复制的有效文件".to_string());
        }
        suppress_capture_for(1100);
        if !open_clipboard_retry() {
            return Err("无法打开 Windows 剪贴板".to_string());
        }

        let res = (|| -> Result<(), String> {
            unsafe {
                EmptyClipboard().map_err(|e| format!("清空剪贴板失败: {e}"))?;
            }
            let df_size = std::mem::size_of::<DROPFILES>();
            let mut wide_paths: Vec<u16> = Vec::new();
            for p in &valid {
                wide_paths.extend(std::ffi::OsStr::new(p).encode_wide());
                wide_paths.push(0);
            }
            wide_paths.push(0);
            let mut buf = vec![0u8; df_size + wide_paths.len() * 2];
            let df = DROPFILES {
                pFiles: df_size as u32,
                pt: Default::default(),
                fNC: false.into(),
                fWide: true.into(),
            };
            unsafe {
                copy_nonoverlapping(
                    (&df as *const DROPFILES) as *const u8,
                    buf.as_mut_ptr(),
                    df_size,
                );
            }
            let mut off = df_size;
            for w in wide_paths {
                buf[off..off + 2].copy_from_slice(&w.to_le_bytes());
                off += 2;
            }
            let hmem = alloc_global(&buf)?;
            unsafe {
                SetClipboardData(CF_HDROP, HANDLE(hmem.0))
                    .map_err(|e| format!("写入文件到剪贴板失败: {e}"))?;
            }
            let joined = valid.join("\n");
            let htxt = alloc_global(&encode_utf16_nul(&joined))?;
            let _ = unsafe { SetClipboardData(CF_UNICODETEXT, HANDLE(htxt.0)) };
            Ok(())
        })();

        unsafe {
            let _ = CloseClipboard();
        }
        res
    }

    pub fn write_item_to_clipboard(item: &ClipboardItem, plain_text_only: bool) -> Result<(), String> {
        suppress_capture_for(1100);

        if !open_clipboard_retry() {
            return Err("无法打开 Windows 剪贴板（可能正被其他应用占用）".to_string());
        }

        let result = (|| -> Result<(), String> {
            unsafe {
                EmptyClipboard().map_err(|e| format!("清空剪贴板失败: {e}"))?;
            }

            if plain_text_only {
                let txt = if item.content_type == "file" && !item.file_path.is_empty() {
                    &item.file_path
                } else {
                    &item.content_text
                };
                let hmem = alloc_global(&encode_utf16_nul(txt))?;
                unsafe {
                    SetClipboardData(CF_UNICODETEXT, HANDLE(hmem.0))
                        .map_err(|e| format!("写入纯文本失败: {e}"))?;
                }
                return Ok(());
            }

            match item.content_type.as_str() {
                "image" => {
                    let img = image::open(&item.file_path)
                        .map_err(|e| format!("读取本地图片失败: {e}"))?;
                    let dib = encode_image_to_dib(&img);
                    let hmem = alloc_global(&dib)?;
                    unsafe {
                        SetClipboardData(CF_DIB, HANDLE(hmem.0))
                            .map_err(|e| format!("写入图片到剪贴板失败: {e}"))?;
                    }
                }
                "file" => {
                    let paths: Vec<&str> = item
                        .file_path
                        .lines()
                        .map(|s| s.trim())
                        .filter(|s| !s.is_empty())
                        .collect();
                    let df_size = std::mem::size_of::<DROPFILES>();
                    let mut wide_paths: Vec<u16> = Vec::new();
                    for p in &paths {
                        wide_paths.extend(std::ffi::OsStr::new(p).encode_wide());
                        wide_paths.push(0);
                    }
                    wide_paths.push(0);
                    let mut buf = vec![0u8; df_size + wide_paths.len() * 2];
                    let df = DROPFILES {
                        pFiles: df_size as u32,
                        pt: Default::default(),
                        fNC: false.into(),
                        fWide: true.into(),
                    };
                    unsafe {
                        copy_nonoverlapping(
                            (&df as *const DROPFILES) as *const u8,
                            buf.as_mut_ptr(),
                            df_size,
                        );
                    }
                    let mut off = df_size;
                    for w in wide_paths {
                        buf[off..off + 2].copy_from_slice(&w.to_le_bytes());
                        off += 2;
                    }
                    let hmem = alloc_global(&buf)?;
                    unsafe {
                        SetClipboardData(CF_HDROP, HANDLE(hmem.0))
                            .map_err(|e| format!("写入文件列表失败: {e}"))?;
                    }
                    let htxt = alloc_global(&encode_utf16_nul(&item.file_path))?;
                    let _ = unsafe { SetClipboardData(CF_UNICODETEXT, HANDLE(htxt.0)) };
                }
                "html" if !item.html_content.is_empty() => {
                    if !item.content_text.is_empty() {
                        let htxt = alloc_global(&encode_utf16_nul(&item.content_text))?;
                        let _ = unsafe { SetClipboardData(CF_UNICODETEXT, HANDLE(htxt.0)) };
                    }
                    let cf_html = unsafe { RegisterClipboardFormatW(w!("HTML Format")) };
                    if cf_html != 0 {
                        let html_bytes = build_cf_html(&item.html_content);
                        let hhtml = alloc_global(&html_bytes)?;
                        let _ = unsafe { SetClipboardData(cf_html, HANDLE(hhtml.0)) };
                    }
                }
                _ => {
                    let hmem = alloc_global(&encode_utf16_nul(&item.content_text))?;
                    unsafe {
                        SetClipboardData(CF_UNICODETEXT, HANDLE(hmem.0))
                            .map_err(|e| format!("写入文本失败: {e}"))?;
                    }
                }
            }
            Ok(())
        })();

        unsafe {
            let _ = CloseClipboard();
        }
        result
    }

    // ------------------------------------------------------------------
    // 读取剪贴板多格式内容（CF_HDROP / CF_DIB / HTML Format / CF_UNICODETEXT）
    // ------------------------------------------------------------------
    fn read_clipboard_files() -> Option<Vec<PathBuf>> {
        unsafe {
            if IsClipboardFormatAvailable(CF_HDROP).is_err() {
                return None;
            }
            let handle = GetClipboardData(CF_HDROP).ok()?;
            let hdrop = HDROP(handle.0);
            let count = DragQueryFileW(hdrop, 0xFFFF_FFFF, None);
            if count == 0 {
                return None;
            }
            let mut result = Vec::with_capacity(count as usize);
            let mut buf = vec![0u16; MAX_PATH as usize * 4];
            for idx in 0..count {
                let len = DragQueryFileW(hdrop, idx, Some(&mut buf));
                if len > 0 {
                    let os = OsString::from_wide(&buf[..len as usize]);
                    result.push(PathBuf::from(os));
                }
            }
            if result.is_empty() {
                None
            } else {
                Some(result)
            }
        }
    }

    fn read_clipboard_dib() -> Option<DynamicImage> {
        unsafe {
            if IsClipboardFormatAvailable(CF_DIB).is_err() {
                return None;
            }
            let handle = GetClipboardData(CF_DIB).ok()?;
            let hglobal = HGLOBAL(handle.0);
            let size = GlobalSize(hglobal);
            if size < std::mem::size_of::<BITMAPINFOHEADER>() {
                return None;
            }
            let ptr = GlobalLock(hglobal) as *const u8;
            if ptr.is_null() {
                return None;
            }
            let slice = std::slice::from_raw_parts(ptr, size);
            let parsed = decode_dib_slice(slice);
            let _ = GlobalUnlock(hglobal);
            parsed
        }
    }

    fn decode_dib_slice(data: &[u8]) -> Option<DynamicImage> {
        if data.len() < std::mem::size_of::<BITMAPINFOHEADER>() {
            return None;
        }
        let bih: BITMAPINFOHEADER = unsafe {
            std::ptr::read_unaligned(data.as_ptr() as *const BITMAPINFOHEADER)
        };
        let width = bih.biWidth;
        let height_signed = bih.biHeight;
        let height = height_signed.unsigned_abs();
        if width <= 0 || height == 0 || width > 16384 || height > 16384 {
            return None;
        }
        let width_u = width as u32;
        let top_down = height_signed < 0;
        let bpp = bih.biBitCount;
        let header_size = bih.biSize as usize;
        if header_size < 40 || header_size > data.len() {
            return None;
        }

        let mask_offset = if bih.biCompression == BI_BITFIELDS && header_size == 40 {
            12
        } else {
            0
        };
        let palette_bytes = if bpp <= 8 {
            let colors = if bih.biClrUsed > 0 {
                bih.biClrUsed as usize
            } else {
                1usize << bpp
            };
            colors * 4
        } else {
            0
        };
        let pixel_start = header_size + mask_offset + palette_bytes;
        if pixel_start >= data.len() {
            return None;
        }
        let pixels = &data[pixel_start..];

        let mut rgba = RgbaImage::new(width_u, height);
        match bpp {
            32 => {
                let stride = (width_u as usize) * 4;
                if pixels.len() < stride * (height as usize) {
                    return None;
                }
                // 部分 Windows 截图 32bpp alpha 全为 0，需要自动修正为不透明 255
                let mut any_nonzero_alpha = false;
                for row in 0..height {
                    let src_row = if top_down { row } else { height - 1 - row };
                    let row_slice = &pixels[(src_row as usize) * stride..][..stride];
                    for x in 0..width_u {
                        let base = (x as usize) * 4;
                        let a = row_slice[base + 3];
                        if a != 0 {
                            any_nonzero_alpha = true;
                        }
                        rgba.put_pixel(
                            x,
                            row,
                            image::Rgba([row_slice[base + 2], row_slice[base + 1], row_slice[base], a]),
                        );
                    }
                }
                if !any_nonzero_alpha {
                    for p in rgba.pixels_mut() {
                        p.0[3] = 255;
                    }
                }
                Some(DynamicImage::ImageRgba8(rgba))
            }
            24 => {
                let stride = ((width_u as usize) * 3 + 3) & !3;
                if pixels.len() < stride * (height as usize) {
                    return None;
                }
                for row in 0..height {
                    let src_row = if top_down { row } else { height - 1 - row };
                    let row_slice = &pixels[(src_row as usize) * stride..][..stride];
                    for x in 0..width_u {
                        let base = (x as usize) * 3;
                        rgba.put_pixel(
                            x,
                            row,
                            image::Rgba([row_slice[base + 2], row_slice[base + 1], row_slice[base], 255]),
                        );
                    }
                }
                Some(DynamicImage::ImageRgba8(rgba))
            }
            _ => None,
        }
    }

    fn read_clipboard_text() -> Option<String> {
        unsafe {
            if IsClipboardFormatAvailable(CF_UNICODETEXT).is_err() {
                return None;
            }
            let handle = GetClipboardData(CF_UNICODETEXT).ok()?;
            let hglobal = HGLOBAL(handle.0);
            let ptr = GlobalLock(hglobal) as *const u16;
            if ptr.is_null() {
                return None;
            }
            let max_chars = GlobalSize(hglobal) / 2;
            let slice = std::slice::from_raw_parts(ptr, max_chars);
            let len = slice.iter().position(|&c| c == 0).unwrap_or(slice.len());
            let s = String::from_utf16_lossy(&slice[..len]);
            let _ = GlobalUnlock(hglobal);
            Some(s)
        }
    }

    fn read_clipboard_html() -> Option<String> {
        unsafe {
            let cf_html = RegisterClipboardFormatW(w!("HTML Format"));
            if cf_html == 0 || IsClipboardFormatAvailable(cf_html).is_err() {
                return None;
            }
            let handle = GetClipboardData(cf_html).ok()?;
            let hglobal = HGLOBAL(handle.0);
            let size = GlobalSize(hglobal);
            if size == 0 {
                return None;
            }
            let ptr = GlobalLock(hglobal) as *const u8;
            if ptr.is_null() {
                return None;
            }
            let slice = std::slice::from_raw_parts(ptr, size);
            let len = slice.iter().position(|&b| b == 0).unwrap_or(slice.len());
            let raw = String::from_utf8_lossy(&slice[..len]).to_string();
            let _ = GlobalUnlock(hglobal);

            if let (Some(s), Some(e)) = (raw.find("<!--StartFragment-->"), raw.find("<!--EndFragment-->")) {
                let start = s + "<!--StartFragment-->".len();
                if start < e {
                    return Some(raw[start..e].trim().to_string());
                }
            }
            if let Some(idx) = raw.find('<') {
                return Some(raw[idx..].trim().to_string());
            }
            None
        }
    }

    fn save_dynamic_image(
        db: &Database,
        img: &DynamicImage,
        source_app: &str,
        label_prefix: &str,
    ) -> Option<(i64, bool)> {
        let mut png_bytes = Vec::new();
        img.write_to(&mut Cursor::new(&mut png_bytes), ImageFormat::Png)
            .ok()?;
        let mut hash_input = b"image:".to_vec();
        hash_input.extend_from_slice(&png_bytes);
        let content_hash = sha256_hex(&hash_input);
        let file_path = db.images_dir.join(format!("{}.png", &content_hash[..24]));
        if !file_path.exists() {
            std::fs::write(&file_path, &png_bytes).ok()?;
        }
        let kb = (png_bytes.len() / 1024).max(1);
        let prefix = if label_prefix.is_empty() {
            "图片 ".to_string()
        } else {
            format!("{label_prefix} · ")
        };
        let summary = format!("{prefix}{} × {} ({kb} KB)", img.width(), img.height());
        db.upsert_clipboard_item(
            "image",
            &content_hash,
            &summary,
            "",
            &file_path.to_string_lossy(),
            source_app,
            false,
        )
        .ok()
    }

    fn capture_current_clipboard(db: &Database) -> Option<(i64, bool)> {
        if is_suppressed() {
            return None;
        }
        let source_app = get_foreground_app_name();
        if !open_clipboard_retry() {
            return None;
        }

        let files = read_clipboard_files();
        let dib = if files.as_ref().map(|v| v.len()).unwrap_or(0) <= 1 {
            read_clipboard_dib()
        } else {
            None
        };
        let html = read_clipboard_html();
        let text = read_clipboard_text();

        unsafe {
            let _ = CloseClipboard();
        }

        // 1. 单张图片文件（兼容 PixPin 临时图 & 资源管理器复制图片）优先存为 image 并持久化到 clipboard_images/
        if let Some(ref paths) = files {
            if paths.len() == 1 && is_image_extension(&paths[0]) && paths[0].exists() {
                if let Ok(img) = image::open(&paths[0]) {
                    let name = paths[0]
                        .file_name()
                        .and_then(|n| n.to_str())
                        .unwrap_or("");
                    return save_dynamic_image(db, &img, &source_app, name);
                }
            }
        }

        // 2. 位图图片（截图/浏览器复制图片）
        if let Some(img) = dib {
            return save_dynamic_image(db, &img, &source_app, "");
        }

        // 3. 普通文件/文件夹路径
        if let Some(paths) = files {
            let normalized = paths
                .iter()
                .map(|p| p.to_string_lossy().to_string())
                .collect::<Vec<_>>()
                .join("\n");
            let first_name = paths[0]
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("文件");
            let summary = if paths.len() == 1 {
                first_name.to_string()
            } else {
                format!("{first_name} 等 {} 个文件/文件夹", paths.len())
            };
            let content_text = format!("{summary}\n{normalized}");
            let content_hash = sha256_hex(format!("file:{normalized}").as_bytes());
            return db
                .upsert_clipboard_item(
                    "file",
                    &content_hash,
                    &content_text,
                    "",
                    &normalized,
                    &source_app,
                    false,
                )
                .ok();
        }

        // 4. 富文本（HTML）
        let plain = text.unwrap_or_default();
        if let Some(html_str) = html.filter(|h| !h.trim().is_empty()) {
            let dedup_key = if !plain.trim().is_empty() {
                format!("html:{plain}")
            } else {
                format!("html_raw:{html_str}")
            };
            let content_hash = sha256_hex(dedup_key.as_bytes());
            let sensitive = detect_sensitive_text(&plain);
            return db
                .upsert_clipboard_item(
                    "html",
                    &content_hash,
                    &plain,
                    &html_str,
                    "",
                    &source_app,
                    sensitive,
                )
                .ok();
        }

        // 5. 纯文本
        if !plain.trim().is_empty() {
            let content_hash = sha256_hex(format!("text:{plain}").as_bytes());
            let sensitive = detect_sensitive_text(&plain);
            return db
                .upsert_clipboard_item(
                    "text",
                    &content_hash,
                    &plain,
                    "",
                    "",
                    &source_app,
                    sensitive,
                )
                .ok();
        }

        None
    }

    struct ListenerContext {
        db: Arc<Database>,
        on_captured: Box<dyn Fn(i64, bool) + Send + Sync>,
    }

    static LISTENER_CTX: Lazy<std::sync::Mutex<Option<ListenerContext>>> =
        Lazy::new(|| std::sync::Mutex::new(None));

    unsafe extern "system" fn clipboard_wnd_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        if msg == WM_CLIPBOARDUPDATE {
            if let Ok(guard) = LISTENER_CTX.lock() {
                if let Some(ctx) = guard.as_ref() {
                    if let Some((id, is_new)) = capture_current_clipboard(&ctx.db) {
                        (ctx.on_captured)(id, is_new);
                    }
                }
            }
            return LRESULT(0);
        }
        DefWindowProcW(hwnd, msg, wparam, lparam)
    }

    pub fn spawn_clipboard_listener<F>(db: Arc<Database>, on_captured: F)
    where
        F: Fn(i64, bool) + Send + Sync + 'static,
    {
        if let Ok(mut guard) = LISTENER_CTX.lock() {
            *guard = Some(ListenerContext {
                db,
                on_captured: Box::new(on_captured),
            });
        }

        std::thread::spawn(|| unsafe {
            let hinstance = GetModuleHandleW(None).unwrap_or_default();
            let class_name = w!("MintLilacClipboardListenerClass");
            let wc = WNDCLASSW {
                lpfnWndProc: Some(clipboard_wnd_proc),
                hInstance: hinstance.into(),
                lpszClassName: class_name,
                ..Default::default()
            };
            RegisterClassW(&wc);

            let Ok(hwnd) = CreateWindowExW(
                WINDOW_EX_STYLE(0),
                class_name,
                PCWSTR::null(),
                WINDOW_STYLE(0),
                0,
                0,
                0,
                0,
                HWND_MESSAGE,
                None,
                hinstance,
                None,
            ) else {
                return;
            };

            let _ = AddClipboardFormatListener(hwnd);

            let mut msg = MSG::default();
            while GetMessageW(&mut msg, HWND(null_mut()), 0, 0).as_bool() {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        });
    }
}

#[cfg(not(windows))]
mod imp {
    use super::*;
    pub fn get_foreground_hwnd() -> isize { 0 }
    pub fn get_window_pid(_hwnd: isize) -> u32 { 0 }
    pub fn is_valid_external_window(_hwnd: isize) -> bool { false }
    pub fn focus_window(_hwnd: isize) -> bool { false }
    pub fn send_ctrl_v() {}
    pub fn write_files_to_clipboard(_paths: &[String]) -> Result<(), String> { Ok(()) }
    pub fn write_item_to_clipboard(_item: &ClipboardItem, _plain_text_only: bool) -> Result<(), String> { Ok(()) }
    pub fn spawn_clipboard_listener<F>(_db: Arc<Database>, _on_captured: F)
    where
        F: Fn(i64, bool) + Send + Sync + 'static,
    {}
}

pub use imp::{
    focus_window, get_foreground_hwnd, is_valid_external_window, send_ctrl_v,
    spawn_clipboard_listener, write_files_to_clipboard, write_item_to_clipboard,
};

pub fn spawn_foreground_tracker() {
    std::thread::spawn(move || loop {
        let hwnd = get_foreground_hwnd();
        if is_valid_external_window(hwnd) {
            set_last_external_hwnd(hwnd);
        }
        std::thread::sleep(Duration::from_millis(250));
    });
}
