import { Component, type ReactNode } from "react";
import { t } from "../i18n";
import { logError } from "../services/errorLogs";

/** Shows a message and a Reload button when a page cannot be displayed. Without it, React leaves a white page. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    logError("window", error);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-100 px-4">
        <div role="alert" className="w-full max-w-sm space-y-4 rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm">
          <h1 className="text-xl font-bold text-slate-900">{t("crash.title")}</h1>
          <p className="text-sm text-slate-600">{t("crash.body")}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="w-full rounded-lg bg-slate-900 px-4 py-3 text-sm font-medium text-white"
          >
            {t("crash.reload")}
          </button>
        </div>
      </div>
    );
  }
}
