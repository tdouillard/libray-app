import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useI18n } from "../i18n/I18nContext";
import { displayTitle } from "../bookTitle";
import { fetchSharedLibrary, type SharedBook, type SharedLibrary } from "../services/sharing";
import { highlightParts, matchesSharedQuery } from "../services/sharedSearch";

type Load =
  | { status: "loading" }
  | { status: "invalid" }
  | { status: "error" }
  | { status: "ready"; library: SharedLibrary };

/* Colour per type, so BD, Manga and Book are easy to tell apart at a glance. */
const KIND_STYLE: Record<string, string> = {
  Book: "bg-sky-100 text-sky-800",
  BD: "bg-emerald-100 text-emerald-800",
  Manga: "bg-rose-100 text-rose-800",
};

/* Type filter: "all" or one kind. The labels are the kind names, so only "all" is translated. */
type KindFilter = "all" | "Book" | "BD" | "Manga";
const KIND_FILTERS: KindFilter[] = ["all", "Book", "BD", "Manga"];

/* Shows the parts of a text, with the matching part marked. */
function Highlight({ text, query }: { text: string; query: string }) {
  return (
    <>
      {highlightParts(text, query).map((part, i) =>
        part.hit ? (
          <mark key={i} className="rounded-sm bg-amber-200">
            {part.text}
          </mark>
        ) : (
          <span key={i}>{part.text}</span>
        ),
      )}
    </>
  );
}

/* Keeps the page out of search engines and stops the link from leaking through the Referer header. */
function useViewerMeta() {
  useEffect(() => {
    const created: HTMLMetaElement[] = [];
    for (const [name, content] of [
      ["robots", "noindex"],
      ["referrer", "no-referrer"],
    ] as const) {
      const meta = document.createElement("meta");
      meta.name = name;
      meta.content = content;
      document.head.appendChild(meta);
      created.push(meta);
    }
    return () => created.forEach((m) => m.remove());
  }, []);
}

export function SharedLibraryPage({ token }: { token: string }) {
  const { t } = useI18n();
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [query, setQuery] = useState("");
  const [kindFilter, setKindFilter] = useState<KindFilter>("all");
  const searchRef = useRef<HTMLInputElement>(null);
  useViewerMeta();

  useEffect(() => {
    let cancelled = false;
    fetchSharedLibrary(token)
      .then((library) => {
        if (cancelled) return;
        setLoad(library ? { status: "ready", library } : { status: "invalid" });
      })
      .catch(() => !cancelled && setLoad({ status: "error" }));
    return () => {
      cancelled = true;
    };
  }, [token]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "/" && document.activeElement?.tagName !== "INPUT") {
        e.preventDefault();
        searchRef.current?.focus();
      }
      if (e.key === "Escape" && document.activeElement === searchRef.current) setQuery("");
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const books: SharedBook[] = load.status === "ready" ? load.library.books : [];
  const shown = useMemo(
    () => books.filter((b) => (kindFilter === "all" || b.kind === kindFilter) && matchesSharedQuery(b, query)),
    [books, query, kindFilter],
  );

  if (load.status === "loading") {
    return <Centered>{t("shared.loading")}</Centered>;
  }
  if (load.status === "invalid") {
    return (
      <Centered>
        <p className="text-5xl" aria-hidden="true">🔒</p>
        <h1 className="mt-4 text-xl font-bold text-slate-900">{t("shared.invalid")}</h1>
        <p className="mt-2 text-sm text-slate-500">{t("shared.invalidHint")}</p>
      </Centered>
    );
  }
  if (load.status === "error") {
    return (
      <Centered>
        <h1 className="text-xl font-bold text-slate-900">{t("shared.error")}</h1>
      </Centered>
    );
  }

  const { owner } = load.library;
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-4 py-4 sm:px-6">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">{t("app.tagline")}</p>
            <h1 className="mt-1 text-2xl font-bold tracking-tight">
              {owner ? t("shared.titleNamed", { name: owner }) : t("shared.titleAnon")}
            </h1>
          </div>
          <span className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-medium text-slate-600">
            {t("shared.readOnly")}
          </span>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 pb-16 sm:px-6">
        <div className="sticky top-0 z-20 -mx-4 border-b border-slate-200 bg-slate-50/90 px-4 pb-3 pt-4 backdrop-blur sm:-mx-6 sm:px-6">
          <div className="relative">
            <svg
              aria-hidden="true"
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              viewBox="0 0 24 24"
            >
              <circle cx="11" cy="11" r="7" />
              <path d="m21 21-4.3-4.3" />
            </svg>
            <input
              ref={searchRef}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label={t("shared.searchLabel")}
              placeholder={t("shared.searchPlaceholder")}
              className="w-full rounded-full border border-slate-300 bg-white py-2.5 pl-10 pr-24 text-sm shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
            />
            <span className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-xs tabular-nums text-slate-500">
              {t("shared.count", { shown: shown.length, total: books.length })}
            </span>
          </div>
          <div role="group" aria-label={t("shared.filterLabel")} className="mt-2 flex flex-wrap gap-1.5">
            {KIND_FILTERS.map((kind) => (
              <button
                key={kind}
                type="button"
                aria-pressed={kindFilter === kind}
                onClick={() => setKindFilter(kind)}
                className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
                  kindFilter === kind
                    ? "border-slate-900 bg-slate-900 text-white"
                    : "border-slate-300 bg-white text-slate-600 hover:bg-slate-100"
                }`}
              >
                {kind === "all" ? t("shared.filterAll") : kind}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-4 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <table className="w-full text-left text-sm">
            <thead className="hidden border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500 sm:table-header-group">
              <tr>
                <th scope="col" className="px-4 py-2.5">{t("shared.colTitle")}</th>
                <th scope="col" className="px-4 py-2.5">{t("shared.colType")}</th>
                <th scope="col" className="px-4 py-2.5">{t("shared.colAuthor")}</th>
                <th scope="col" className="px-4 py-2.5">{t("shared.colIsbn")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {shown.map((book, i) => (
                <tr key={i} className="hover:bg-slate-50">
                  <td className="px-4 py-3 align-top sm:w-[42%]">
                    <div className="font-medium text-slate-900">
                      <Highlight text={displayTitle(book)} query={query} />
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500 sm:hidden">
                      <Highlight text={book.kind} query={query} /> · <Highlight text={book.author} query={query} /> ·{" "}
                      <span className="font-mono"><Highlight text={book.isbn} query={query} /></span>
                    </div>
                    {book.status === "wishlist" && (
                      <span className="mt-1 inline-block rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-800">
                        {t("shared.wishlist")}
                      </span>
                    )}
                  </td>
                  <td className="hidden px-4 py-3 align-top sm:table-cell">
                    <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${KIND_STYLE[book.kind]}`}>
                      <Highlight text={book.kind} query={query} />
                    </span>
                  </td>
                  <td className="hidden px-4 py-3 align-top text-slate-600 sm:table-cell">
                    <Highlight text={book.author} query={query} />
                  </td>
                  <td className="hidden px-4 py-3 align-top font-mono text-xs text-slate-500 sm:table-cell">
                    <Highlight text={book.isbn} query={query} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {shown.length === 0 && <p className="px-4 py-12 text-center text-sm text-slate-500">{t("shared.none")}</p>}
        </div>
        <p className="mt-6 text-center text-xs text-slate-400">{t("shared.footer")}</p>
      </main>
    </div>
  );
}

function Centered({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 px-6 text-center text-slate-600">
      {children}
    </div>
  );
}
