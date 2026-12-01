// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ThemeProvider, useThemeSettings } from "@/components/ThemeProvider";
import { DEFAULT_READING_SETTINGS } from "@/types/reader";

vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: null, status: "unauthenticated" }),
}));

function Probe() {
  const { settings } = useThemeSettings();
  return <span data-testid="theme">{settings.themeId}</span>;
}

function Probe2() {
  const { updateSettings } = useThemeSettings();
  return (
    <button
      onClick={() =>
        updateSettings({
          ...DEFAULT_READING_SETTINGS,
          themeId: undefined,
          backgroundColor: "#101010",
          textColor: "#e0e0e0",
        })
      }
    >
      legacy
    </button>
  );
}

afterEach(() => {
  document.documentElement.removeAttribute("style");
});

describe("ThemeProvider", () => {
  it("applies Gruvbox Dark for a signed-out visitor", async () => {
    render(<ThemeProvider><Probe /></ThemeProvider>);
    await waitFor(() => expect(screen.getByTestId("theme").textContent).toBe("gruvbox-dark"));
    const root = document.documentElement;
    expect(root.style.getPropertyValue("--theme-background")).toBe("#282828");
    expect(root.style.getPropertyValue("--theme-accent")).toBe("#83a598");
    expect(root.style.colorScheme).toBe("dark");
  });

  it("applies legacy bg/text overrides when themeId is absent", async () => {
    render(<ThemeProvider><Probe2 /></ThemeProvider>);
    await waitFor(() => expect(screen.getByRole("button")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button"));

    await waitFor(() => {
      const root = document.documentElement;
      expect(root.style.getPropertyValue("--theme-background")).toBe("#101010");
      expect(root.style.getPropertyValue("--theme-accent")).toBe("#83a598");
    });
  });
});
