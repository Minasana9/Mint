import { Database, Save, Shield } from "lucide-react";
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
      className="h-full overflow-y-auto p-5 max-w-2xl mx-auto space-y-4 animate-fade-in"
    >
      {/* 通用与快捷键 */}
      <section className="glass-panel rounded-2xl p-4 space-y-3.5">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-emerald-300">
          常规与全局快捷键
        </h3>

        <label className="flex items-center justify-between cursor-pointer">
          <div>
            <div className="text-xs font-medium text-slate-100">Windows 开机自启</div>
            <div className="text-[11px] text-slate-400">登录系统后自动在托盘后台启动 MintLilac</div>
          </div>
          <input
            type="checkbox"
            checked={form.autostart}
            onChange={(e) => setForm({ ...form, autostart: e.target.checked })}
            className="w-4 h-4 accent-emerald-400 cursor-pointer"
          />
        </label>

        <div className="grid grid-cols-2 gap-3 pt-1">
          <div>
            <label className="block text-xs text-slate-300 mb-1">呼出主窗口快捷键</label>
            <input
              value={form.hotkey_clipboard}
              onChange={(e) => setForm({ ...form, hotkey_clipboard: e.target.value })}
              placeholder="Alt+V"
              className="w-full px-3 py-2 rounded-xl bg-white/[0.05] border border-white/10 text-xs text-slate-100 focus:outline-none focus:border-emerald-300/50"
            />
            <div className="flex items-center gap-1.5 mt-1.5">
              {HOTKEY_PRESETS.map((sc) => (
                <button
                  key={sc}
                  type="button"
                  onClick={() => setForm({ ...form, hotkey_clipboard: sc })}
                  className="px-2 py-0.5 rounded-md text-[10px] bg-white/[0.05] hover:bg-white/10 text-slate-300 cursor-pointer"
                >
                  {sc}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs text-slate-300 mb-1">纯文本无格式粘贴快捷键</label>
            <input
              value={form.hotkey_plain_paste}
              onChange={(e) => setForm({ ...form, hotkey_plain_paste: e.target.value })}
              placeholder="Alt+Shift+V"
              className="w-full px-3 py-2 rounded-xl bg-white/[0.05] border border-white/10 text-xs text-slate-100 focus:outline-none focus:border-emerald-300/50"
            />
          </div>

          <div className="col-span-2">
            <label className="block text-xs text-slate-300 mb-1">
              一键呼出 / 关闭悬浮文件抽屉快捷键
            </label>
            <input
              value={form.hotkey_shelf_drawer}
              onChange={(e) => setForm({ ...form, hotkey_shelf_drawer: e.target.value })}
              placeholder="Alt+D"
              className="w-full px-3 py-2 rounded-xl bg-white/[0.05] border border-white/10 text-xs text-slate-100 focus:outline-none focus:border-emerald-300/50"
            />
            <div className="flex items-center gap-1.5 mt-1.5">
              {DRAWER_HOTKEY_PRESETS.map((sc) => (
                <button
                  key={sc}
                  type="button"
                  onClick={() => setForm({ ...form, hotkey_shelf_drawer: sc })}
                  className="px-2 py-0.5 rounded-md text-[10px] bg-white/[0.05] hover:bg-white/10 text-slate-300 cursor-pointer"
                >
                  {sc}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* 剪贴板与网络代理 */}
      <section className="glass-panel rounded-2xl p-4 space-y-3.5">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-violet-300 flex items-center gap-1.5">
          <Shield className="w-3.5 h-3.5" />
          剪贴板策略与网络代理
        </h3>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-slate-300 mb-1">非置顶最大保留条数</label>
            <input
              type="number"
              min={50}
              max={5000}
              step={50}
              value={form.clipboard_max_items}
              onChange={(e) =>
                setForm({ ...form, clipboard_max_items: Number(e.target.value) || 500 })
              }
              className="w-full px-3 py-2 rounded-xl bg-white/[0.05] border border-white/10 text-xs text-slate-100 focus:outline-none focus:border-emerald-300/50"
            />
          </div>

          <div>
            <label className="block text-xs text-slate-300 mb-1">
              本地代理地址（同步机场订阅用，可选）
            </label>
            <input
              value={form.proxy_url}
              onChange={(e) => setForm({ ...form, proxy_url: e.target.value })}
              placeholder="http://127.0.0.1:7890"
              className="w-full px-3 py-2 rounded-xl bg-white/[0.05] border border-white/10 text-xs text-slate-100 focus:outline-none focus:border-emerald-300/50"
            />
          </div>
        </div>

        <label className="flex items-center justify-between cursor-pointer pt-1">
          <div>
            <div className="text-xs font-medium text-slate-100">敏感凭证自动打码</div>
            <div className="text-[11px] text-slate-400">
              识别 sk- / AIza / ghp_ 等密钥时在列表中打码，点击眼睛图标才可见明文
            </div>
          </div>
          <input
            type="checkbox"
            checked={form.mask_sensitive}
            onChange={(e) => setForm({ ...form, mask_sensitive: e.target.checked })}
            className="w-4 h-4 accent-emerald-400 cursor-pointer"
          />
        </label>
      </section>

      {/* 底部数据库路径与保存按钮 */}
      <div className="flex items-center justify-between pt-1">
        <div className="flex items-center gap-1.5 text-[11px] text-slate-500 truncate max-w-[65%]">
          <Database className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">本地数据库：{dbPath || "data/mintlilac.db"}</span>
        </div>

        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl text-xs mint-lilac-btn cursor-pointer disabled:opacity-50"
        >
          <Save className="w-3.5 h-3.5" />
          <span>{saving ? "保存中…" : "保存配置"}</span>
        </button>
      </div>
    </form>
  );
}
