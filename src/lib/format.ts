import type { ClipboardItem } from "../types";

export function formatRelativeTime(isoUtc: string): string {
  const dt = new Date(isoUtc);
  if (Number.isNaN(dt.getTime())) return isoUtc;
  const diffSec = Math.floor((Date.now() - dt.getTime()) / 1000);
  if (diffSec < 60) return "刚刚";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
  const now = new Date();
  const hh = String(dt.getHours()).padStart(2, "0");
  const mm = String(dt.getMinutes()).padStart(2, "0");
  if (dt.toDateString() === now.toDateString()) return `${hh}:${mm}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (dt.toDateString() === yesterday.toDateString()) return `昨天 ${hh}:${mm}`;
  return `${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")} ${hh}:${mm}`;
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val >= 100 ? val.toFixed(0) : val.toFixed(val >= 10 ? 1 : 2)} ${units[idx]}`;
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  if (s < 60) return `${s}秒`;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h === 0) return `${m}分钟`;
  return m > 0 ? `${h}小时 ${m}分` : `${h}小时`;
}

export function formatDurationShort(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  if (s < 60) return `${s}s`;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h === 0) return `${m}m`;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(rem).padStart(2, "0");
  return h > 0 ? `${String(h).padStart(2, "0")}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function getDaysLeft(expireDate: string): number | null {
  if (!expireDate || !expireDate.trim()) return null;
  const parts = expireDate.trim().split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
  const target = new Date(parts[0], parts[1] - 1, parts[2]);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((target.getTime() - today.getTime()) / 86_400_000);
}

export function maskSensitive(text: string): string {
  const compact = text.replace(/\s+/g, " ").trim();
  if (compact.length <= 8) return "••••••••";
  return `${compact.slice(0, 4)}${"•".repeat(Math.min(16, compact.length - 8))}${compact.slice(-4)}`;
}

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|bmp|gif)$/i;

export function getPinnableImagePath(item: ClipboardItem): string | null {
  if (item.content_type === "image" && item.file_path) return item.file_path;
  if (item.content_type === "file" && item.file_path) {
    const lines = item.file_path
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (lines.length === 1 && IMAGE_EXT_RE.test(lines[0])) {
      return lines[0];
    }
  }
  return null;
}

export function looksLikeCode(text: string): boolean {
  if (!text || text.length < 14 || text.length > 20_000) return false;
  return /(?:^\s*(?:def |class |import |from .+ import |function |const |let |var |fn |pub |struct |impl |SELECT |CREATE TABLE|<!DOCTYPE|<html|\{|\[)|=>|::|;\s*$)/m.test(
    text,
  );
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** 适配清透浅色卡片的柔和语法着色 */
export function highlightCodeHtml(text: string): string {
  const escaped = escapeHtml(text);
  return escaped
    .replace(
      /(\/\/[^\n]*|#[^\n]*)/g,
      '<span class="text-slate-400 italic">$1</span>',
    )
    .replace(
      /(&quot;(?:[^&]|&(?!quot;))*?&quot;|'(?:[^'\\]|\\.)*')/g,
      '<span class="text-teal-600">$1</span>',
    )
    .replace(
      /\b(const|let|var|function|return|async|await|import|export|from|type|interface|class|def|fn|pub|struct|impl|enum|match|if|else|for|while|in|try|catch|true|false|null|None|SELECT|FROM|WHERE|INSERT|UPDATE|DELETE|CREATE|TABLE)\b/g,
      '<span class="text-violet-600 font-semibold">$1</span>',
    )
    .replace(
      /\b(\d+(?:\.\d+)?)\b/g,
      '<span class="text-amber-600 font-medium">$1</span>',
    );
}
