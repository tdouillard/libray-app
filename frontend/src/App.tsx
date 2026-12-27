import { lazy, Suspense, useEffect } from "react";
import { BrowserRouter, Link, NavLink, Route, Routes, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BooksPage } from "./pages/BooksPage";
import { ToastProvider, useToast } from "./components/Toast";
import { ProfileMenu } from "./components/ProfileMenu";
import { I18nProvider, useI18n } from "./i18n/I18nContext";
import { useLanguageSync } from "./auth/useLanguage";
import { ResetPasswordPage } from "./pages/ResetPasswordPage";
import { LoginPage } from "./pages/LoginPage";
import { NoAccessPage } from "./pages/NoAccessPage";
import { AuthProvider, useAuth } from "./auth/AuthContext";

// The books page opens first; the other pages are downloaded when they are opened.
const BatchScanPage = lazy(() => import("./pages/BatchScanPage").then((m) => ({ default: m.BatchScanPage })));
const CollectionsPage = lazy(() => import("./pages/CollectionsPage").then((m) => ({ default: m.CollectionsPage })));
const CollectionDetailPage = lazy(() => import("./pages/CollectionDetailPage").then((m) => ({ default: m.CollectionDetailPage })));
const StatsPage = lazy(() => import("./pages/StatsPage").then((m) => ({ default: m.StatsPage })));
const SettingsPage = lazy(() => import("./pages/SettingsPage").then((m) => ({ default: m.SettingsPage })));
const AdminScanLogsPage = lazy(() => import("./pages/AdminScanLogsPage").then((m) => ({ default: m.AdminScanLogsPage })));
const SharedLibraryPage = lazy(() => import("./pages/SharedLibraryPage").then((m) => ({ default: m.SharedLibraryPage })));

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
  { to: "/stats", label: "nav.stats" },
] as const;

export function App() {
  // "?share=<token>" opens the public read-only viewer: no sign-in, no app navigation.
  const shareToken = new URLSearchParams(window.location.search).get("share");
  return (
    <QueryClientProvider client={queryClient}>
      <I18nProvider>
        {shareToken ? (
          <Suspense fallback={<PageLoading />}>
            <SharedLibraryPage token={shareToken} />
          </Suspense>
        ) : (
          <AuthProvider>
            <AuthGate />
          </AuthProvider>
        )}
      </I18nProvider>
    </QueryClientProvider>
  );
}

function PageLoading() {
  const { t } = useI18n();
  return (
    <p role="status" className="mt-10 text-center text-sm text-slate-500">
      {t("shared.loading")}
    </p>
  );
}

export function NotFoundPage() {
  const { t } = useI18n();
  return (
    <section className="mx-auto mt-8 max-w-xl rounded-3xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
      <h2 className="text-xl font-bold text-slate-900">{t("notFound.title")}</h2>
      <p className="mt-2 text-sm text-slate-500">{t("notFound.body")}</p>
      <Link to="/" className="mt-6 inline-flex rounded-full bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-700">
        {t("notFound.back")}
      </Link>
    </section>
  );
}

/* A new page starts at its top and names the browser tab, so that the history and the tabs can be told apart. */
function RouteEffects() {
  const { pathname } = useLocation();
  const { t } = useI18n();
  const toast = useToast();
  // Undo belongs to the page that offered it: that page's list is gone once another page is open.
  useEffect(() => toast(null), [pathname, toast]);
  useEffect(() => {
    window.scrollTo?.({ top: 0, behavior: "auto" });
  }, [pathname]);
  useEffect(() => {
    const item = navItems.find(({ to }) => (to === "/" ? pathname === "/" : pathname.startsWith(to)));
    const name = item ? t(item.label) : pathname.startsWith("/settings") ? t("settings.title") : "";
    document.title = name ? `${name} · Libray` : "Libray";
  }, [pathname, t]);
  return null;
}

function Shell() {
  const { t } = useI18n();
  return (
      <BrowserRouter basename={import.meta.env.BASE_URL}>
        <ToastProvider>
        <RouteEffects />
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
                className="order-last flex w-full min-w-0 items-center gap-0.5 overflow-x-auto rounded-full border border-slate-200 bg-slate-50 p-1 sm:order-none sm:w-auto sm:gap-2 sm:p-1.5"
              >
                {navItems.map((item) => (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    className={({ isActive }) =>
                      `flex-1 whitespace-nowrap rounded-full px-2 py-2 text-center text-[13px] font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 sm:flex-none sm:px-4 sm:text-sm ${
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
            <Suspense fallback={<PageLoading />}>
            <Routes>
              <Route path="/" element={<BooksPage />} />
              <Route path="/scan" element={<BatchScanPage />} />
              <Route path="/collections" element={<CollectionsPage />} />
              <Route path="/collections/:id" element={<CollectionDetailPage />} />
              <Route path="/stats" element={<StatsPage />} />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="/admin/scan-logs" element={<AdminScanLogsPage />} />
              <Route path="*" element={<NotFoundPage />} />
            </Routes>
            </Suspense>
          </main>
        </div>
        </ToastProvider>
      </BrowserRouter>
  );
}
