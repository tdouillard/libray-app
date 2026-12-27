import { STATUS_ORDER } from "../bookStatus";
import { t } from "../i18n";
import type { MessageKey } from "../i18n";
import { BOOK_KINDS } from "../types";
import type { Book, BookKind, BookStatus } from "../types";

const KIND_ICON: Record<BookKind, string> = { Book: "📖", BD: "🎨", Manga: "🈶" };
const KIND_LABEL: Record<BookKind, MessageKey> = {
  Book: "bookList.shelf.kind.Book",
  BD: "bookList.shelf.kind.BD",
  Manga: "bookList.shelf.kind.Manga",
};

/** "2 owned", "1 reading": the count and the lower-case status word, in the current language. */
export function statusCountText(status: BookStatus, count: number): string {
  return t("bookList.statusCount", { count, status: t(`bookList.statusWord.${status}` as const) });
}

/** Plain-text totals of the library, ready to paste into Signal / Discord / WhatsApp. */
export function buildLibrarySummary(books: Book[]): string {
  const statusCounts = (list: Book[]) =>
    STATUS_ORDER.map((status) => ({ status, count: list.filter((b) => b.status === status).length }))
      .filter((entry) => entry.count > 0)
      .map(({ status, count }) => statusCountText(status, count))
      .join(", ");

  // Singular only for exactly one item: "0 items" reads naturally.
  const header =
    books.length === 1
      ? t("bookList.export.headerOne", { count: books.length })
      : t("bookList.export.headerMany", { count: books.length });
  const lines = [header, ""];
  for (const kind of BOOK_KINDS) {
    const list = books.filter((b) => b.kind === kind);
    if (list.length === 0) continue;
    lines.push(
      t("bookList.export.kindLine", {
        icon: KIND_ICON[kind],
        label: t(KIND_LABEL[kind]),
        count: list.length,
        statuses: statusCounts(list),
      })
    );
  }
  const all = statusCounts(books);
  if (all) lines.push("", t("bookList.export.total", { statuses: all }));
  return lines.join("\n");
}
