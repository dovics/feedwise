"use client";

import { useTranslations } from "next-intl";
import { ThumbDown, ThumbUp } from "@/components/icons";

interface RatingButtonsProps {
  rating?: 1 | -1 | null;
  onRate: (value: 1 | -1 | null) => void;
  disabled?: boolean;
  size?: "sm" | "md";
}

export function RatingButtons({
  rating,
  onRate,
  disabled = false,
  size = "md",
}: RatingButtonsProps) {
  const t = useTranslations("home.items");

  const active = rating ?? null;
  const sizeClass = size === "sm" ? "px-1.5 text-xs" : "px-2 text-sm";
  const iconClass = size === "sm" ? "h-3.5 w-3.5" : "h-4 w-4";

  const buttonClass = (isActive: boolean) =>
    `row-action inline-flex items-center justify-center ${sizeClass} rounded-md transition-colors focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed ${
      isActive
        ? "bg-accent/20 text-accent"
        : "text-theme-secondary hover:bg-accent/10 hover:text-accent"
    }`;

  return (
    <div className="flex items-center gap-0.5" role="group" aria-label="Rate">
      <button
        type="button"
        onClick={() => onRate(active === 1 ? null : 1)}
        disabled={disabled}
        aria-label="rate-up"
        aria-pressed={active === 1}
        title={t("rateUp")}
        className={buttonClass(active === 1)}
      >
        <ThumbUp className={iconClass} />
      </button>
      <button
        type="button"
        onClick={() => onRate(active === -1 ? null : -1)}
        disabled={disabled}
        aria-label="rate-down"
        aria-pressed={active === -1}
        title={t("rateDown")}
        className={buttonClass(active === -1)}
      >
        <ThumbDown className={iconClass} />
      </button>
    </div>
  );
}
