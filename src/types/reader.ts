import { DEFAULT_PALETTE_ID, PALETTES } from "@/lib/themes/palettes";

export interface ReadingSettings {
  fontSize: number; // 字体大小 (12-32px)
  lineHeight: number; // 行高 (1.2-2.5)
  fontFamily: string; // 字体 family
  fontFamilyName: string; // 字体显示名称
  backgroundColor: string; // 背景颜色 (hex)
  textColor: string; // 文本颜色 (hex)
  themeId?: string; // 主题调色板 id (见 lib/themes/palettes)
}

// ThemeSettings is the same as ReadingSettings, applied globally to the entire app
export type ThemeSettings = ReadingSettings;

export const FONT_FAMILIES = [
  {
    value: "'Inter', system-ui, -apple-system, sans-serif",
    label: "Inter"
  },
  {
    value: "'Georgia', 'Times New Roman', serif",
    label: "Georgia"
  },
  {
    value: "'Helvetica Neue', 'Helvetica', 'Arial', sans-serif",
    label: "Helvetica"
  },
  {
    value: "'Menlo', 'Monaco', 'Courier New', monospace",
    label: "Monospace"
  },
  {
    value: "'Verdana', sans-serif",
    label: "Verdana"
  },
  {
    value: "'Segoe UI', 'Roboto', sans-serif",
    label: "Segoe UI"
  },
  {
    value: "'Palatino', 'Palatino Linotype', serif",
    label: "Palatino"
  },
  {
    value: "'Comic Sans MS', 'Chalkboard SE', sans-serif",
    label: "Comic Sans"
  }
];

// Kept for the two existing color pickers; derived from the theme palettes so
// there is a single source of truth. Task 6 replaces this with PalettePicker.
export const COLOR_PRESETS = PALETTES.map((p) => ({
  name: p.name,
  description: `${p.kind} · ${p.family}`,
  backgroundColor: p.background,
  textColor: p.foreground,
}));

export const DEFAULT_READING_SETTINGS: ReadingSettings = {
  fontSize: 16,
  lineHeight: 1.6,
  fontFamily: "'Inter', system-ui, -apple-system, sans-serif",
  fontFamilyName: "Inter",
  backgroundColor: "#282828",
  textColor: "#ebdbb2",
  themeId: DEFAULT_PALETTE_ID,
};
