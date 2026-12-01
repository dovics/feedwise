"use client";

import { createContext, useContext, useEffect, useState, ReactNode } from "react";
import { useSession } from "next-auth/react";
import { ThemeSettings, DEFAULT_READING_SETTINGS } from "@/types/reader";
import { getPalette } from "@/lib/themes/palettes";
import { deriveThemeVars, ThemeOverrides } from "@/lib/themes/derive";

interface ThemeContextType {
  settings: ThemeSettings;
  updateSettings: (settings: ThemeSettings) => void;
  isLoading: boolean;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

export function useThemeSettings() {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error("useThemeSettings must be used within ThemeProvider");
  }
  return context;
}

interface ThemeProviderProps {
  children: ReactNode;
}

export function ThemeProvider({ children }: ThemeProviderProps) {
  const { data: session, status } = useSession();
  const [settings, setSettings] = useState<ThemeSettings>(DEFAULT_READING_SETTINGS);
  const [mounted, setMounted] = useState(false);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    const fetchThemeSettings = async () => {
      if (!session?.user) {
        setSettings(DEFAULT_READING_SETTINGS);
        return;
      }

      setIsLoading(true);
      try {
        const res = await fetch("/api/reading-settings");
        const data = await res.json();
        if (data.settings) {
          setSettings(data.settings);
        }
      } catch (error) {
        console.error("Failed to fetch theme settings:", error);
      } finally {
        setIsLoading(false);
      }
    };

    if (status === "authenticated") {
      fetchThemeSettings();
    }
  }, [session, status]);

  useEffect(() => {
    if (!mounted) return;

    const root = document.documentElement;
    const palette = getPalette(settings.themeId);

    // Stored bg/text only override the palette when the two actually differ;
    // on a fresh default they match, so no override is passed (a no-op).
    const overrides: ThemeOverrides = {};
    if (palette.background !== settings.backgroundColor) {
      overrides.backgroundColor = settings.backgroundColor;
    }
    if (palette.foreground !== settings.textColor) {
      overrides.textColor = settings.textColor;
    }

    const vars = deriveThemeVars(palette, overrides);
    for (const [key, value] of Object.entries(vars)) {
      if (key === "--theme-color-scheme") {
        root.style.colorScheme = value;
      } else {
        root.style.setProperty(key, value);
      }
    }

    root.style.setProperty('--theme-focus-ring', palette.accent);
    root.style.setProperty('--background-color', settings.backgroundColor);
    root.style.setProperty('--text-color', settings.textColor);
    root.style.setProperty('--font-family', settings.fontFamily);
  }, [settings, mounted]);

  const updateSettings = (newSettings: ThemeSettings) => {
    setSettings(newSettings);
  };

  return (
    <ThemeContext.Provider value={{ settings, updateSettings, isLoading }}>
      {children}
    </ThemeContext.Provider>
  );
}
