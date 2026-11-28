// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import { RatingButtons } from "@/components/RatingButtons";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
}));

describe("RatingButtons", () => {
  it("emits 1 and clears an active thumbs up", () => {
    const onRate = vi.fn();
    const { rerender, getByLabelText } = render(
      <RatingButtons rating={null} onRate={onRate} />,
    );

    fireEvent.click(getByLabelText("rate-up"));
    expect(onRate).toHaveBeenCalledWith(1);

    rerender(<RatingButtons rating={1} onRate={onRate} />);
    fireEvent.click(getByLabelText("rate-up"));
    expect(onRate).toHaveBeenLastCalledWith(null);
  });
});
