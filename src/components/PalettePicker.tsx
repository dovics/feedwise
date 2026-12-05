"use client";

import { useTranslations } from "next-intl";
import { PALETTES } from "@/lib/themes/palettes";

interface PalettePickerProps {
  value: string | undefined;
  onChange: (themeId: string, bg: string, text: string) => void;
}

export function PalettePicker({ value, onChange }: PalettePickerProps) {
  const t = useTranslations("reader");

  return (
    <div role="radiogroup" aria-label={t("colorScheme")} className="grid grid-cols-2 gap-2">
      {PALETTES.map((palette) => {
        const selected = value === palette.id;
        const swatches = [
          palette.background,
          palette.surface,
          palette.foreground,
          palette.accent,
          palette.red,
          palette.green,
        ];

        return (
          <button
            key={palette.id}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={`${palette.name} (${palette.kind})`}
            onClick={() => onChange(palette.id, palette.background, palette.foreground)}
            className={`flex flex-col gap-2 rounded-md border-2 bg-theme-surface p-3 text-left transition-colors ${
              selected ? "border-accent" : "border-theme hover:border-theme-subtle"
            }`}
          >
            <div className="flex gap-1">
              {swatches.map((color, index) => (
                <span
                  key={index}
                  className="block h-6 w-6 rounded border border-theme-subtle"
                  style={{ backgroundColor: color }}
                />
              ))}
            </div>
            <div>
              <div className="font-mono text-sm text-theme-primary">{palette.name}</div>
              <div className="text-xs text-theme-secondary">{palette.kind}</div>
            </div>
          </button>
        );
      })}
    </div>
  );
}
