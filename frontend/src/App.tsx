import { BrowserRouter, NavLink, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BooksPage } from "./pages/BooksPage";
import { BatchScanPage } from "./pages/BatchScanPage";
import { CollectionsPage } from "./pages/CollectionsPage";
import { CollectionDetailPage } from "./pages/CollectionDetailPage";
import { SettingsPage } from "./pages/SettingsPage";
import { AdminScanLogsPage } from "./pages/AdminScanLogsPage";
import { ProfileMenu } from "./components/ProfileMenu";
import { I18nProvider, useI18n } from "./i18n/I18nContext";
import { useLanguageSync } from "./auth/useLanguage";
import { ResetPasswordPage } from "./pages/ResetPasswordPage";
import { LoginPage } from "./pages/LoginPage";
import { NoAccessPage } from "./pages/NoAccessPage";
import { AuthProvider, useAuth } from "./auth/AuthContext";
import { SharedLibraryPage } from "./pages/SharedLibraryPage";

const queryClient = new QueryClient();

export function AuthGate() {
  const { user, ready, recovering, hasAccess } = useAuth();
  useLanguageSync();

  // The Hub sign-in ends on the static page auth/callback.html (kit callback), which then opens the app.
  if (!ready) return null;
  if (!user) return <LoginPage />;
  if (recovering) return <ResetPasswordPage />;
  if (!hasAccess) return <NoAccessPage />;

  return <Shell />;
}

const navItems = [
  { to: "/", label: "nav.books" },
  { to: "/scan", label: "nav.scan" },
  { to: "/collections", label: "nav.collections" },
] as const;

export function App() {
  // "?share=<token>" opens the public read-only viewer: no sign-in, no app navigation.
  const shareToken = new URLSearchParams(window.location.search).get("share");
  return (
    <QueryClientProvider client={queryClient}>
      <I18nProvider>
        {shareToken ? (
          <SharedLibraryPage token={shareToken} />
        ) : (
          <AuthProvider>
            <AuthGate />
          </AuthProvider>
        )}
      </I18nProvider>
    </QueryClientProvider>
  );
}

function Shell() {
  const { t } = useI18n();
  return (
      <BrowserRouter basename={import.meta.env.BASE_URL}>
        <div className="min-h-screen bg-slate-100 text-slate-900">
          <header className="relative z-40 border-b border-slate-200 bg-white/90 backdrop-blur-sm">
            {/* Fits 360 px: the navigation goes on its own row on a phone, and its labels never wrap. */}
            <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-3 gap-y-3 px-3 py-3 sm:px-6 sm:py-4 lg:px-8">
              <div className="min-w-0">
                <p className="whitespace-nowrap text-[11px] font-semibold uppercase tracking-[0.2em] text-slate-500 sm:text-xs">
                  {t("app.tagline")}
                </p>
                <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">
                  Libray
                </h1>
              </div>

              <nav
                aria-label={t("nav.label")}
                className="order-last flex w-full min-w-0 items-center gap-1 overflow-x-auto rounded-full border border-slate-200 bg-slate-50 p-1 sm:order-none sm:w-auto sm:gap-2 sm:p-1.5"
              >
                {navItems.map((item) => (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    className={({ isActive }) =>
                      `flex-1 whitespace-nowrap rounded-full px-3 py-1.5 text-center text-sm font-medium transition sm:flex-none sm:px-4 sm:py-2 ${
                        isActive
                          ? "bg-slate-900 text-white shadow-sm"
                          : "text-slate-600 hover:bg-white hover:text-slate-900"
                      }`
                    }
                  >
                    {t(item.label)}
                  </NavLink>
                ))}
              </nav>

              <ProfileMenu />
            </div>
          </header>

          <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
            <Routes>
              <Route path="/" element={<BooksPage />} />
              <Route path="/scan" element={<BatchScanPage />} />
              <Route path="/collections" element={<CollectionsPage />} />
              <Route path="/collections/:id" element={<CollectionDetailPage />} />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="/admin/scan-logs" element={<AdminScanLogsPage />} />
            </Routes>
          </main>
        </div>
      </BrowserRouter>
  );
}
