// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import SignInPage from "@/app/auth/signin/page";

vi.mock("next-auth/react", () => ({ signIn: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("next-intl", () => ({ useTranslations: () => (k: string) => k }));
vi.mock("next/link", () => ({ default: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }));
// The page imports Link from the app's next-intl navigation wrapper, which
// pulls in next-intl/navigation -> next/navigation. Mock the wrapper directly.
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));

afterEach(cleanup);

describe("sign-in page", () => {
  it("uses theme tokens instead of hardcoded black-on-white", () => {
    const { container } = render(<SignInPage />);
    const html = container.innerHTML;
    expect(html).not.toMatch(/text-black|text-gray-900|bg-white|border-gray-300|ring-black/);
    expect(html).toMatch(/text-theme-primary/);
  });
});
