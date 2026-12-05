"use client";

import { useState } from "react";
import { signIn } from "next-auth/react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { PasswordInput } from "@/components/PasswordInput";

export default function SignIn() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const router = useRouter();
  const t = useTranslations('auth.signIn');
  const tCommon = useTranslations('common');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");

    try {
      const result = await signIn("credentials", {
        email,
        password,
        redirect: false
      });

      if (result?.error) {
        setError(t('invalidCredentials') || "Invalid credentials");
      } else {
        router.push("/");
        router.refresh();
      }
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
          <div className="rounded-md shadow-sm -space-y-px">
            <div>
              <input
                id="email"
                name="email"
                type="email"
                required
                className="appearance-none rounded-none rounded-t-md relative block w-full px-3 py-2 border border-theme placeholder-theme-text-secondary text-theme-primary bg-theme-input focus:outline-none focus:ring-2 focus:ring-accent sm:text-sm"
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
              href="/auth/signup"
              className="tap-target inline-flex items-center justify-center font-medium text-theme-primary hover:text-theme-secondary"
            >
              {t('noAccount')} <span className="font-semibold">{t('signUp')}</span>
            </Link>
          </div>
        </form>
      </div>
    </div>
  );
}
