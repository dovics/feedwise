"use client";

import { useTranslations } from "next-intl";

export type SortValue = "priority" | "time";

interface SortToggleProps {
  value: SortValue;
  onChange: (value: SortValue) => void;
}

/**
 * Toggles the item ordering between priority ("推荐") and reverse-chronological
 * ("时间"). Rendered next to the read-status filters on the home page.
 */
export function SortToggle({ value, onChange }: SortToggleProps) {
  const t = useTranslations("home");

  const buttonClass = (isActive: boolean) =>
    `tap-target inline-flex items-center justify-center px-3 text-sm font-medium rounded-md transition-colors focus-ring ${
      isActive
        ? "bg-accent/20 text-accent"
        : "text-theme-secondary hover:bg-accent/10 hover:text-accent"
    }`;

  return (
    <div className="inline-flex items-center gap-1 rounded-md border border-theme p-0.5">
      <button
        type="button"
        onClick={() => onChange("priority")}
        aria-pressed={value === "priority"}
        className={buttonClass(value === "priority")}
      >
        {t("sort.priority")}
      </button>
      <button
        type="button"
        onClick={() => onChange("time")}
        aria-pressed={value === "time"}
        className={buttonClass(value === "time")}
      >
        {t("sort.time")}
      </button>
    </div>
  );
}
