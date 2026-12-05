"use client";

import { useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import { useTranslations, useLocale } from "next-intl";
import Link from "next/link";
import { UserMenu } from "@/components/UserMenu";
import { useThemeSettings } from "@/components/ThemeProvider";
import { DEFAULT_READING_SETTINGS, FONT_FAMILIES } from "@/types/reader";
import { PalettePicker } from "@/components/PalettePicker";

export default function ProfilePage() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const t = useTranslations('profile');
  const tLanguage = useTranslations('settings.language');
  const tReader = useTranslations('reader');
  const { settings: themeSettings, updateSettings: updateThemeSettings, isLoading: themeLoading } = useThemeSettings();
  const locale = useLocale();
  const [mounted, setMounted] = useState(false);
  const [savingThemeSettings, setSavingThemeSettings] = useState(false);
  const [themeSettingsMessage, setThemeSettingsMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [summaryLanguage, setSummaryLanguage] = useState("zh");
  const [savingSummarySettings, setSavingSummarySettings] = useState(false);
  const [summaryMessage, setSummaryMessage] = useState<string>("");

  useEffect(() => {
    if (status === "unauthenticated") {
      router.push("/auth/signin");
    } else if (status === "authenticated") {
      fetchUserSettings();
    }
    setMounted(true);
  }, [status, router]);

  const fetchUserSettings = async () => {
    try {
      const res = await fetch("/api/user/settings");
      const data = await res.json();
      if (res.ok && data.user?.summaryLanguage) {
        setSummaryLanguage(data.user.summaryLanguage);
      }
    } catch (error) {
      console.error("Failed to fetch user settings:", error);
    }
  };

  const saveSummarySettings = async () => {
    setSavingSummarySettings(true);
    setSummaryMessage("");
    try {
      const res = await fetch("/api/user/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ summaryLanguage })
      });

      if (res.ok) {
        setSummaryMessage("保存成功");
        setTimeout(() => setSummaryMessage(""), 2000);
      } else {
        const data = await res.json();
        setSummaryMessage(data.error || "保存失败");
      }
    } catch (error) {
      setSummaryMessage("网络错误");
    } finally {
      setSavingSummarySettings(false);
    }
  };

  const handleLanguageChange = (newLocale: string) => {
    document.cookie = `locale=${newLocale}; path=/; max-age=31536000`;
    router.refresh();
  };

  const handleThemeSettingsSave = async () => {
    setSavingThemeSettings(true);
    setThemeSettingsMessage(null);

    try {
      const res = await fetch("/api/reading-settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(themeSettings)
      });

      if (res.ok) {
        updateThemeSettings(themeSettings);
        setThemeSettingsMessage({ type: "success", text: tReader('saved') });
        setTimeout(() => setThemeSettingsMessage(null), 2000);
      } else {
        setThemeSettingsMessage({ type: "error", text: "保存失败，请重试" });
      }
    } catch (error) {
      setThemeSettingsMessage({ type: "error", text: "网络错误，请重试" });
    } finally {
      setSavingThemeSettings(false);
    }
  };

  const handleThemeSettingsReset = () => {
    const resetSettings = DEFAULT_READING_SETTINGS;
    updateThemeSettings(resetSettings);
  };

  if (status === "loading" || !mounted) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-theme-secondary">Loading...</div>
      </div>
    );
  }

  if (!session) {
    return null;
  }

  return (
    <div className="min-h-screen">
      <nav className="bg-theme-surface-transparent backdrop-blur-sm border-b border-theme px-6 py-4">
        <div className="max-w-7xl mx-auto flex items-center justify-between">
          <Link
            href="/"
            className="text-2xl font-bold text-theme-primary hover:text-theme-secondary"
          >
            FeedWise
          </Link>
          <div className="flex items-center gap-4">
            <Link
              href="/"
              className="text-sm text-theme-secondary hover:text-theme-primary font-medium transition-colors"
            >
              {t('back') || 'Back'}
            </Link>
            <UserMenu />
          </div>
        </div>
      </nav>

      <div className="max-w-4xl mx-auto px-6 py-8">
        <h1 className="text-3xl font-bold text-theme-primary mb-8">
          {t('title')}
        </h1>

        <div className="space-y-6">
          <div className="bg-theme-surface rounded-lg shadow-theme border border-theme p-6">
            <h2 className="text-xl font-semibold text-theme-primary mb-4">
              {tLanguage('title')}
            </h2>
            <div className="space-y-3">
              <label className="block text-sm font-medium text-theme-secondary">
                {tLanguage('label')}
              </label>
              <div className="flex gap-3">
                <button
                  onClick={() => handleLanguageChange('zh')}
                  className={`px-4 py-2 rounded-md font-medium transition-colors ${
                    locale === 'zh'
                      ? 'bg-theme-button-primary text-on-accent'
                      : 'bg-theme-hover text-theme-secondary'
                  }`}
                >
                  {tLanguage('zh')}
                </button>
                <button
                  onClick={() => handleLanguageChange('en')}
                  className={`px-4 py-2 rounded-md font-medium transition-colors ${
                    locale === 'en'
                      ? 'bg-theme-button-primary text-on-accent'
                      : 'bg-theme-hover text-theme-secondary'
                  }`}
                >
                  {tLanguage('en')}
                </button>
              </div>
            </div>
          </div>

          <div className="bg-theme-surface rounded-lg shadow-theme border border-theme p-6">
            <h2 className="text-xl font-semibold text-theme-primary mb-4">
              {tReader('settings')}
            </h2>
            <div className="space-y-6">
              <div>
                <label className="block text-sm font-medium text-theme-secondary mb-2">
                  {tReader('fontSize')}: {themeSettings.fontSize}px
                </label>
                <input
                  type="range"
                  min="12"
                  max="32"
                  value={themeSettings.fontSize}
                  onChange={(e) =>
                    updateThemeSettings({ ...themeSettings, fontSize: parseInt(e.target.value) })
                  }
                  className="w-full h-2 bg-theme-hover rounded-lg appearance-none cursor-pointer"
                />
                <div className="flex justify-between text-xs text-theme-muted mt-1">
                  <span>12px</span>
                  <span>32px</span>
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-theme-secondary mb-2">
                  {tReader('lineHeight')}: {themeSettings.lineHeight}
                </label>
                <input
                  type="range"
                  min="1.2"
                  max="2.5"
                  step="0.1"
                  value={themeSettings.lineHeight}
                  onChange={(e) =>
                    updateThemeSettings({ ...themeSettings, lineHeight: parseFloat(e.target.value) })
                  }
                  className="w-full h-2 bg-theme-hover rounded-lg appearance-none cursor-pointer"
                />
                <div className="flex justify-between text-xs text-theme-muted mt-1">
                  <span>1.2</span>
                  <span>2.5</span>
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-theme-secondary mb-2">
                  {tReader('fontFamily')}
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {FONT_FAMILIES.map((font) => (
                    <button
                      key={font.label}
                      onClick={() =>
                        updateThemeSettings({
                          ...themeSettings,
                          fontFamily: font.value,
                          fontFamilyName: font.label
                        })
                      }
                      className={`px-4 py-3 rounded-md text-left transition-colors ${
                        themeSettings.fontFamilyName === font.label
                          ? "bg-theme-button-primary text-on-accent border-2 border-theme-button-primary"
                          : "bg-theme-hover text-theme-primary border-2 border-transparent hover:border-theme"
                      }`}
                      style={{ fontFamily: font.value }}
                    >
                      {font.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-theme-secondary mb-2">
                  {tReader('colorScheme')}
                </label>
                <PalettePicker
                  value={themeSettings.themeId}
                  onChange={(themeId, bg, text) =>
                    updateThemeSettings({
                      ...themeSettings,
                      themeId,
                      backgroundColor: bg,
                      textColor: text
                    })
                  }
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-theme-secondary mb-2">
                  {tReader('customColors')}
                </label>

                <div className="space-y-4">
                  <div>
                    <label className="block text-sm font-medium text-theme-secondary mb-2">
                      {tReader('backgroundColor')}
                    </label>
                    <div className="flex items-center gap-4">
                      <input
                        type="color"
                        value={themeSettings.backgroundColor}
                        onChange={(e) =>
                          updateThemeSettings({ ...themeSettings, backgroundColor: e.target.value })
                        }
                        className="w-16 h-10 rounded cursor-pointer border-2 border-theme"
                      />
                      <input
                        type="text"
                        value={themeSettings.backgroundColor}
                        onChange={(e) =>
                          updateThemeSettings({ ...themeSettings, backgroundColor: e.target.value })
                        }
                        className="flex-1 px-3 py-2 border border-theme rounded-md focus-ring bg-theme-input text-theme-primary"
                        placeholder="#FFFFFF"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-theme-secondary mb-2">
                      {tReader('textColor')}
                    </label>
                    <div className="flex items-center gap-4">
                      <input
                        type="color"
                        value={themeSettings.textColor}
                        onChange={(e) =>
                          updateThemeSettings({ ...themeSettings, textColor: e.target.value })
                        }
                        className="w-16 h-10 rounded cursor-pointer border-2 border-theme"
                      />
                      <input
                        type="text"
                        value={themeSettings.textColor}
                        onChange={(e) =>
                          updateThemeSettings({ ...themeSettings, textColor: e.target.value })
                        }
                        className="flex-1 px-3 py-2 border border-theme rounded-md focus-ring bg-theme-input text-theme-primary"
                        placeholder="#000000"
                      />
                    </div>
                  </div>
                </div>
              </div>

              <div className="pt-4 border-t border-theme-subtle">
                <div className="flex gap-3">
                  <button
                    onClick={handleThemeSettingsReset}
                    className="px-4 py-2 text-theme-secondary bg-theme-hover rounded-md transition-colors"
                  >
                    {tReader('reset')}
                  </button>
                  <button
                    onClick={handleThemeSettingsSave}
                    disabled={savingThemeSettings}
                    className="flex-1 px-4 py-2 text-on-accent bg-theme-button-primary hover:bg-theme-button-primary-hover rounded-md transition-colors disabled:opacity-50"
                  >
                    {savingThemeSettings ? tReader('saving') : tReader('save')}
                  </button>
                </div>
              </div>

              {themeSettingsMessage && (
                <div
                  className={`p-3 rounded-md ${
                    themeSettingsMessage.type === "success"
                      ? "bg-success-bg text-success"
                      : "bg-danger-bg text-danger"
                  }`}
                >
                  {themeSettingsMessage.text}
                </div>
              )}
            </div>
          </div>

          <div className="bg-theme-surface rounded-lg shadow-theme border border-theme p-6">
            <h2 className="text-xl font-semibold text-theme-primary mb-4">
              每日摘要设置
            </h2>
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-theme-primary mb-2">
                  摘要语言
                </label>
                <div className="flex items-center gap-4">
                  <select
                    value={summaryLanguage}
                    onChange={(e) => setSummaryLanguage(e.target.value)}
                    className="px-4 py-2 border border-theme rounded-md focus-ring bg-theme-input text-theme-text"
                    disabled={savingSummarySettings}
                  >
                    <option value="zh">中文</option>
                    <option value="en">English</option>
                  </select>
                  <button
                    onClick={saveSummarySettings}
                    disabled={savingSummarySettings}
                    className="px-6 py-2 bg-theme-button-primary hover:bg-theme-button-primary-hover text-on-accent rounded-md text-sm font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {savingSummarySettings ? "保存中..." : "保存设置"}
                  </button>
                </div>
                <p className="mt-2 text-sm text-theme-secondary">
                  选择每日新闻摘要的生成语言。更改后将在下次生成摘要时生效。
                </p>
                {summaryMessage && (
                  <p className={`mt-2 text-sm ${summaryMessage === "保存成功" ? "text-green-600" : "text-red-600"}`}>
                    {summaryMessage}
                  </p>
                )}
              </div>
            </div>
          </div>

          <div className="bg-theme-surface rounded-lg shadow-theme border border-theme p-6">
            <h2 className="text-xl font-semibold text-theme-primary mb-4">
              {t('manageFeeds')}
            </h2>
            <p className="text-theme-secondary mb-4">
              Manage your RSS feeds and tags
            </p>
            <a
              href="/settings"
              className="inline-flex items-center px-4 py-2 bg-theme-button-primary hover:bg-theme-button-primary-hover text-on-accent rounded-md font-medium transition-colors"
            >
              {t('manageFeeds')}
              <svg className="ml-2 w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
              </svg>
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
