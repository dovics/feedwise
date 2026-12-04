// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { PasswordInput } from "@/components/PasswordInput";

afterEach(cleanup);

describe("PasswordInput", () => {
  it("renders a masked input by default", () => {
    render(<PasswordInput placeholder="Password" />);
    expect(screen.getByPlaceholderText("Password")).toHaveAttribute("type", "password");
  });

  it("toggles between password and text on click", () => {
    render(<PasswordInput placeholder="Password" />);
    const input = screen.getByPlaceholderText("Password");
    const toggle = screen.getByRole("button");

    fireEvent.click(toggle);
    expect(input).toHaveAttribute("type", "text");

    fireEvent.click(toggle);
    expect(input).toHaveAttribute("type", "password");
  });

  it("never submits a surrounding form from the toggle", () => {
    const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <PasswordInput placeholder="Password" />
      </form>
    );

    const toggle = screen.getByRole("button");
    expect(toggle).toHaveAttribute("type", "button");

    fireEvent.click(toggle);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("exposes state through aria-label and aria-pressed", () => {
    render(
      <PasswordInput
        placeholder="Password"
        showLabel="Show password"
        hideLabel="Hide password"
      />
    );
    const toggle = screen.getByRole("button");

    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(toggle).toHaveAccessibleName("Show password");

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(toggle).toHaveAccessibleName("Hide password");
  });

  it("forwards props and keeps a controlled value", () => {
    const handleChange = vi.fn();

    function Harness() {
      const [value, setValue] = useState("");
      return (
        <PasswordInput
          placeholder="Password"
          id="password"
          name="password"
          value={value}
          onChange={(e) => {
            handleChange(e.target.value);
            setValue(e.target.value);
          }}
        />
      );
    }

    render(<Harness />);
    const input = screen.getByPlaceholderText("Password");

    fireEvent.change(input, { target: { value: "s3cret" } });

    expect(handleChange).toHaveBeenCalledWith("s3cret");
    expect(input).toHaveValue("s3cret");
    expect(input).toHaveAttribute("id", "password");
    expect(input).toHaveAttribute("name", "password");
  });

  it("disables the toggle together with the input", () => {
    render(<PasswordInput placeholder="Password" disabled />);
    expect(screen.getByPlaceholderText("Password")).toBeDisabled();
    expect(screen.getByRole("button")).toBeDisabled();
  });
});
