"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { PasswordInput } from "@/components/PasswordInput";

export default function SignUp() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [disabled, setDisabled] = useState(false);
  const router = useRouter();
  const t = useTranslations('auth.signUp');
  const tCommon = useTranslations('common');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");

    if (disabled) {
      setError(t('disabled') || "用户注册已禁用，请联系管理员");
      return;
    }

    try {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password, name })
      });

      const data = await res.json();

      if (!res.ok) {
        setError(data.error || t('registrationFailed') || "Registration failed");

        if (data.error === "用户注册已禁用") {
          setDisabled(true);
        }
        return;
      }

      router.push("/auth/signin");
    } catch (error) {
      setError(t('unknownError') || "Something went wrong");
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center">
      <div className="max-w-md w-full space-y-8 p-8">
        <div>
          <h2 className="text-3xl font-extrabold text-theme-primary text-center">
            {t('title')}
          </h2>
        </div>
        <form className="mt-8 space-y-6" onSubmit={handleSubmit}>
          {error && (
            <div className="bg-danger-bg text-danger p-3 rounded-md text-sm">
              {error}
            </div>
          )}

          {disabled && (
            <div className="bg-warning-bg border border-warning p-4 rounded-md mb-4">
              <div className="flex items-start gap-2">
                <svg
                  className="w-5 h-5 text-warning flex-shrink-0 mt-0.5"
                  fill="currentColor"
                  viewBox="0 0 20 20"
                >
                  <path
                    fillRule="evenodd"
                    d="M8.257 3.099c.765-1.36 2.722-1.36 3.486 0 2.853 1.86 5.365 5.748 5.365 2.259 0 4.123-1.057 5.073-2.543a1.9 1.9 0 011.791-1.463 1.9 1.9 0 01-1.004 1.654l-1.845 4.68a1.9 1.9 0 01-1.004 1.653V15a2 2 0 012 2h1a2 2 0 012 2V6.422a1.9 1.9 0 00-1.004-1.654l-1.845-4.68A1.9 1.9 0 014.8 2.387zM10 5a1 1 0 011 1v1h2a1 1 0 001-1V5a1 1 0 00-1-1H10z"
                    clipRule="evenodd"
                  />
                </svg>
                <div className="flex-1">
                  <p className="text-sm font-medium text-warning">{t('disabled')}</p>
                  <p className="text-sm text-warning mt-1">
                    {t('disabledMessage')}
                  </p>
                </div>
              </div>
            </div>
          )}

          <div className={`rounded-md shadow-sm -space-y-px ${disabled ? "opacity-50 pointer-events-none" : ""}`}>
            <div>
              <input
                id="name"
                name="name"
                type="text"
                className="appearance-none rounded-none rounded-t-md relative block w-full px-3 py-2 border border-theme placeholder-theme-text-secondary text-theme-primary bg-theme-input focus:outline-none focus:ring-2 focus:ring-accent sm:text-sm"
                placeholder={t('name')}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            <div>
              <input
                id="email"
                name="email"
                type="email"
                required
                className="appearance-none rounded-none relative block w-full px-3 py-2 border border-theme placeholder-theme-text-secondary text-theme-primary bg-theme-input focus:outline-none focus:ring-2 focus:ring-accent sm:text-sm"
                placeholder={t('email')}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <div>
              <PasswordInput
                id="password"
                name="password"
                required
                minLength={6}
                className="appearance-none rounded-none rounded-b-md relative block w-full px-3 py-2 border border-theme placeholder-theme-text-secondary text-theme-primary bg-theme-input focus:outline-none focus:ring-2 focus:ring-accent sm:text-sm"
                placeholder={t('password')}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                showLabel={tCommon('showPassword')}
                hideLabel={tCommon('hidePassword')}
              />
            </div>
          </div>

          <div>
            <button
              type="submit"
              className="tap-target group relative w-full flex justify-center py-2 px-4 border border-transparent text-sm font-medium rounded-md bg-accent hover:bg-accent-hover text-on-accent focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-accent"
            >
              {t('button')}
            </button>
          </div>

          <div className="text-center">
            <Link
              href="/auth/signin"
              className="tap-target inline-flex items-center justify-center font-medium text-theme-primary hover:text-theme-secondary"
            >
              {t('hasAccount')} <span className="font-semibold">{t('signIn')}</span>
            </Link>
          </div>
        </form>
      </div>
    </div>
  );
}
