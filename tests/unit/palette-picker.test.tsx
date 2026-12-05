// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));

import { PalettePicker } from "@/components/PalettePicker";

afterEach(cleanup);

describe("PalettePicker", () => {
  it("renders all 11 palettes and marks the active one", () => {
    render(<PalettePicker value="nord" onChange={() => {}} />);
    expect(screen.getAllByRole("radio")).toHaveLength(11);
    expect(screen.getByRole("radio", { name: "Nord (dark)" }).getAttribute("aria-checked")).toBe("true");
  });

  it("reports the id and its background/text on selection", () => {
    const onChange = vi.fn();
    render(<PalettePicker value="nord" onChange={onChange} />);
    fireEvent.click(screen.getByRole("radio", { name: /Gruvbox Light/ }));
    expect(onChange).toHaveBeenCalledWith("gruvbox-light", "#fbf1c7", "#3c3836");
  });
});
