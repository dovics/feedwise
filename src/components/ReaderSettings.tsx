"use client";

import { useState, useEffect } from "react";
import { useTranslations } from "next-intl";
import { useThemeSettings } from "@/components/ThemeProvider";
import { FONT_FAMILIES, DEFAULT_READING_SETTINGS, ThemeSettings } from "@/types/reader";
import { PalettePicker } from "@/components/PalettePicker";

interface ReaderSettingsProps {
  isOpen: boolean;
  onClose: () => void;
}

export function ReaderSettings({ isOpen, onClose }: ReaderSettingsProps) {
  const t = useTranslations("reader");
  const { settings: currentSettings, updateSettings } = useThemeSettings();
  const [localSettings, setLocalSettings] = useState<ThemeSettings>(DEFAULT_READING_SETTINGS);
  const [saving, setSaving] = useState(false);
  // Store a message key, not a string: the text must follow a locale switch
  // that happens while the toast is still visible.
  const [message, setMessage] = useState<{ type: "success" | "error"; key: string } | null>(null);

  useEffect(() => {
    if (isOpen) {
      setLocalSettings(currentSettings);
    }
  }, [isOpen, currentSettings]);

  const handleSave = async () => {
    setSaving(true);
    setMessage(null);

    try {
      const res = await fetch("/api/reading-settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(localSettings)
      });

      if (res.ok) {
        updateSettings(localSettings);
        setMessage({ type: "success", key: "settingsSaved" });
        setTimeout(() => setMessage(null), 2000);
      } else {
        setMessage({ type: "error", key: "settingsSaveFailed" });
      }
    } catch {
      setMessage({ type: "error", key: "settingsNetworkError" });
    } finally {
      setSaving(false);
    }
  };

  const handleReset = () => {
    const resetSettings = DEFAULT_READING_SETTINGS;
    setLocalSettings(resetSettings);
    updateSettings(resetSettings);
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
      <div className="bg-theme-surface rounded-lg shadow-xl max-w-2xl w-full max-h-[90vh] overflow-y-auto">
        <div className="sticky top-0 bg-theme-surface border-b border-theme px-6 py-4 flex items-center justify-between">
          <h2 className="text-xl font-semibold text-theme-primary">{t("settings")}</h2>
          <button
            onClick={onClose}
            className="text-theme-secondary hover:text-theme-primary"
          >
            <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="p-6 space-y-6">
          <div>
            <label className="block text-sm font-medium text-theme-primary mb-2">
              {t("fontSize")}: {localSettings.fontSize}px
            </label>
            <input
              type="range"
              min="12"
              max="32"
              value={localSettings.fontSize}
              onChange={(e) =>
                setLocalSettings({ ...localSettings, fontSize: parseInt(e.target.value) })
              }
              className="w-full h-2 bg-theme-surface rounded-lg appearance-none cursor-pointer"
            />
            <div className="flex justify-between text-xs text-theme-muted mt-1">
              <span>12px</span>
              <span>32px</span>
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-theme-primary mb-2">
              {t("lineHeight")}: {localSettings.lineHeight}
            </label>
            <input
              type="range"
              min="1.2"
              max="2.5"
              step="0.1"
              value={localSettings.lineHeight}
              onChange={(e) =>
                setLocalSettings({ ...localSettings, lineHeight: parseFloat(e.target.value) })
              }
              className="w-full h-2 bg-theme-surface rounded-lg appearance-none cursor-pointer"
            />
            <div className="flex justify-between text-xs text-theme-muted mt-1">
              <span>1.2</span>
              <span>2.5</span>
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-theme-primary mb-2">
              {t("fontFamily")}
            </label>
            <div className="grid grid-cols-2 gap-2">
              {FONT_FAMILIES.map((font) => (
                <button
                  key={font.label}
                  onClick={() =>
                    setLocalSettings({
                      ...localSettings,
                      fontFamily: font.value,
                      fontFamilyName: font.label
                    })
                  }
                  className={`px-4 py-3 rounded-md text-left transition-colors ${
                    localSettings.fontFamilyName === font.label
                      ? "bg-accent/20 text-accent border-2 border-accent"
                      : "bg-theme-surface text-theme-primary border-2 border-transparent hover:border-theme"
                  }`}
                  style={{ fontFamily: font.value }}
                >
                  {font.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-theme-primary mb-2">
              {t("colorScheme")}
            </label>
            <PalettePicker
              value={localSettings.themeId}
              onChange={(themeId, bg, text) =>
                setLocalSettings({
                  ...localSettings,
                  themeId,
                  backgroundColor: bg,
                  textColor: text
                })
              }
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-theme-primary mb-2">
              {t("customColors")}
            </label>

            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-theme-primary mb-2">
                  {t("backgroundColor")}
                </label>
                <div className="flex items-center gap-4">
                  <input
                    type="color"
                    value={localSettings.backgroundColor}
                    onChange={(e) =>
                      setLocalSettings({ ...localSettings, backgroundColor: e.target.value })
                    }
                    className="w-16 h-10 rounded cursor-pointer border-2 border-theme"
                  />
                  <input
                    type="text"
                    value={localSettings.backgroundColor}
                    onChange={(e) =>
                      setLocalSettings({ ...localSettings, backgroundColor: e.target.value })
                    }
                    className="flex-1 px-3 py-2 border border-theme rounded-md focus-ring bg-theme-surface text-theme-primary"
                    placeholder="#FFFFFF"
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-theme-primary mb-2">
                  {t("textColor")}
                </label>
                <div className="flex items-center gap-4">
                  <input
                    type="color"
                    value={localSettings.textColor}
                    onChange={(e) =>
                      setLocalSettings({ ...localSettings, textColor: e.target.value })
                    }
                    className="w-16 h-10 rounded cursor-pointer border-2 border-theme"
                  />
                  <input
                    type="text"
                    value={localSettings.textColor}
                    onChange={(e) =>
                      setLocalSettings({ ...localSettings, textColor: e.target.value })
                    }
                    className="flex-1 px-3 py-2 border border-theme rounded-md focus-ring bg-theme-surface text-theme-primary"
                    placeholder="#000000"
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="pt-4 border-t border-theme-subtle">
            <div className="flex gap-3">
              <button
                onClick={handleReset}
                className="px-4 py-2 text-theme-primary bg-theme-surface hover:bg-theme-surface/80 rounded-md transition-colors"
              >
                {t("reset")}
              </button>
              <button
                onClick={handleSave}
                disabled={saving}
                className="flex-1 px-4 py-2 text-white bg-accent hover:bg-opacity-80 rounded-md transition-colors disabled:opacity-50"
              >
                {saving ? t("saving") : t("save")}
              </button>
            </div>
          </div>

          {message && (
            <div
              className={`p-3 rounded-md ${
                message.type === "success"
                  ? "bg-success-bg text-success"
                  : "bg-danger-bg text-danger"
              }`}
            >
              {t(message.key)}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
