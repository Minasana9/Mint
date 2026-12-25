import { motion } from "framer-motion";
import { Database, Keyboard, Save, Shield } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import type { AppSettings } from "../types";

interface SettingsViewProps {
  settings: AppSettings;
  onSettingsUpdated: (next: AppSettings) => void;
  onToast: (msg: string) => void;
}

const HOTKEY_PRESETS = ["Alt+V", "Ctrl+Shift+V", "Alt+Q"];
const DRAWER_HOTKEY_PRESETS = ["Alt+D", "Alt+F", "Ctrl+Shift+D"];

function SpringSwitch({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onChange(!checked)}
      className={`w-10 h-6 rounded-full p-0.5 transition-colors duration-200 cursor-pointer flex items-center ${
        checked ? "bg-[#10B981] justify-end" : "bg-[#D9DDE4] justify-start"
      }`}
    >
      <motion.span
        layout
        transition={{ type: "spring", stiffness: 520, damping: 32 }}
        className="w-5 h-5 rounded-full bg-white shadow-xs block"
      />
    </button>
  );
}

export function SettingsView({
  settings,
  onSettingsUpdated,
  onToast,
}: SettingsViewProps) {
  const [form, setForm] = useState<AppSettings>(settings);
  const [dbPath, setDbPath] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setForm(settings);
  }, [settings]);

  useEffect(() => {
    void api.getDbPath().then(setDbPath).catch(() => {});
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const msg = await api.saveSettings(form);
      onSettingsUpdated(form);
      onToast(msg ? `设置已保存（${msg}）` : "设置已保存并立即生效");
    } catch (err) {
      onToast(`保存失败: ${String(err)}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={handleSave}
      className="h-full overflow-y-auto px-3 pb-3 pt-1 space-y-3"
    >
      {/* 1. 常规与全局快捷键（单栏分组卡片） */}
      <section className="bento-card rounded-2xl p-4 space-y-3.5">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-[var(--mint-soft)] text-[var(--mint-ink)] flex items-center justify-center">
            <Keyboard className="w-4 h-4" />
          </div>
          <h3 className="text-[13px] font-semibold text-[var(--ink-primary)]">常规与全局快捷键</h3>
        </div>

        <div className="flex items-center justify-between py-0.5">
          <div>
            <div className="text-xs font-medium text-[var(--ink-primary)]">Windows 开机自启</div>
            <div className="text-[11px] text-[var(--ink-muted)] mt-0.5">
              登录系统后自动在托盘静默运行 MintLilac
            </div>
          </div>
          <SpringSwitch
            checked={form.autostart}
            onChange={(next) => setForm({ ...form, autostart: next })}
          />
        </div>

        <div className="space-y-3 pt-2.5 border-t border-[var(--border-subtle)]">
          <div>
            <label className="block text-[11.5px] font-medium text-[var(--ink-secondary)] mb-1">
              呼出剪贴板主窗口
            </label>
            <input
              value={form.hotkey_clipboard}
              onChange={(e) => setForm({ ...form, hotkey_clipboard: e.target.value })}
              placeholder="Alt+V"
              className="w-full px-3 py-1.5 rounded-lg bg-[var(--surface-subtle)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--ink-primary)] focus:outline-none focus:border-[#C4B5FD] transition"
            />
            <div className="flex items-center gap-1.5 mt-1.5">
              {HOTKEY_PRESETS.map((sc) => (
                <button
                  key={sc}
                  type="button"
                  onClick={() => setForm({ ...form, hotkey_clipboard: sc })}
                  className={`px-2 py-0.5 rounded-full text-[10px] font-medium transition cursor-pointer ${
                    form.hotkey_clipboard === sc
                      ? "bg-[var(--lilac-filter-bg)] text-[var(--lilac-filter-ink)] font-semibold"
                      : "bg-[var(--surface-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                  }`}
                >
                  {sc}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-[11.5px] font-medium text-[var(--ink-secondary)] mb-1">
              纯文本无格式粘贴
            </label>
            <input
              value={form.hotkey_plain_paste}
              onChange={(e) => setForm({ ...form, hotkey_plain_paste: e.target.value })}
              placeholder="Alt+Shift+V"
              className="w-full px-3 py-1.5 rounded-lg bg-[var(--surface-subtle)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--ink-primary)] focus:outline-none focus:border-[#C4B5FD] transition"
            />
          </div>

          <div>
            <label className="block text-[11.5px] font-medium text-[var(--ink-secondary)] mb-1">
              一键呼出 / 收起悬浮文件抽屉
            </label>
            <input
              value={form.hotkey_shelf_drawer}
              onChange={(e) => setForm({ ...form, hotkey_shelf_drawer: e.target.value })}
              placeholder="Alt+D"
              className="w-full px-3 py-1.5 rounded-lg bg-[var(--surface-subtle)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--ink-primary)] focus:outline-none focus:border-[#C4B5FD] transition"
            />
            <div className="flex items-center gap-1.5 mt-1.5">
              {DRAWER_HOTKEY_PRESETS.map((sc) => (
                <button
                  key={sc}
                  type="button"
                  onClick={() => setForm({ ...form, hotkey_shelf_drawer: sc })}
                  className={`px-2 py-0.5 rounded-full text-[10px] font-medium transition cursor-pointer ${
                    form.hotkey_shelf_drawer === sc
                      ? "bg-[var(--lilac-filter-bg)] text-[var(--lilac-filter-ink)] font-semibold"
                      : "bg-[var(--surface-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                  }`}
                >
                  {sc}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* 2. 剪贴板策略与网络代理 */}
      <section className="bento-card rounded-2xl p-4 space-y-3.5">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-[var(--lilac-soft)] text-[var(--lilac-meta)] flex items-center justify-center">
            <Shield className="w-4 h-4" />
          </div>
          <h3 className="text-[13px] font-semibold text-[var(--ink-primary)]">隐私保护与网络代理</h3>
        </div>

        <div className="space-y-3">
          <div>
            <label className="block text-[11.5px] font-medium text-[var(--ink-secondary)] mb-1">
              非置顶最大保留条数
            </label>
            <input
              type="number"
              min={50}
              max={5000}
              step={50}
              value={form.clipboard_max_items}
              onChange={(e) =>
                setForm({ ...form, clipboard_max_items: Number(e.target.value) || 500 })
              }
              className="w-full px-3 py-1.5 rounded-lg bg-[var(--surface-subtle)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--ink-primary)] focus:outline-none focus:border-[#C4B5FD] transition"
            />
          </div>

          <div>
            <label className="block text-[11.5px] font-medium text-[var(--ink-secondary)] mb-1">
              本地代理地址（刷新机场流量用，可选）
            </label>
            <input
              value={form.proxy_url}
              onChange={(e) => setForm({ ...form, proxy_url: e.target.value })}
              placeholder="http://127.0.0.1:7890"
              className="w-full px-3 py-1.5 rounded-lg bg-[var(--surface-subtle)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--ink-primary)] focus:outline-none focus:border-[#C4B5FD] transition"
            />
          </div>
        </div>

        <div className="flex items-center justify-between pt-2.5 border-t border-[var(--border-subtle)]">
          <div className="pr-3">
            <div className="text-xs font-medium text-[var(--ink-primary)]">敏感密钥防窥保护</div>
            <div className="text-[11px] text-[var(--ink-muted)] mt-0.5">
              自动遮罩 sk- / AIza / ghp_ 等凭证
            </div>
          </div>
          <SpringSwitch
            checked={form.mask_sensitive}
            onChange={(next) => setForm({ ...form, mask_sensitive: next })}
          />
        </div>
      </section>

      {/* 底部保存栏 */}
      <div className="flex items-center justify-between gap-2 pt-0.5 pb-1">
        <div className="flex items-center gap-1.5 text-[10.5px] text-[var(--ink-muted)] truncate min-w-0">
          <Database className="w-3.5 h-3.5 shrink-0 text-[var(--lilac-meta)]" />
          <span className="truncate">{dbPath || "data/mintlilac.db"}</span>
        </div>

        <motion.button
          whileTap={{ scale: 0.97 }}
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs misa-btn cursor-pointer disabled:opacity-50 shrink-0"
        >
          <Save className="w-3.5 h-3.5" />
          <span>{saving ? "保存中…" : "保存配置"}</span>
        </motion.button>
      </div>
    </form>
  );
}
