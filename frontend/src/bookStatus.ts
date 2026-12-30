import type { Book, BookStatus } from "./types";

/** True when the book is lent to someone (its `lentTo` names them). */
export const isLent = (book: Pick<Book, "lentTo">) => Boolean(book.lentTo?.trim());

/** Colours of the "lent" chip and filter: distinct from "borrowed" (amber), which is a book lent to the user. */
export const LENT_META = { dot: "bg-rose-500", chip: "bg-rose-100 text-rose-700" } as const;

export const STATUS_ORDER: readonly BookStatus[] = ["owned", "reading", "borrowed", "wishlist"];

/** Translation key of a status label. */
export const statusKey = (status: BookStatus) => `status.${status}` as const;

export const STATUS_META: Record<BookStatus, { label: string; dot: string; chip: string }> = {
  owned: { label: "Owned", dot: "bg-emerald-500", chip: "bg-emerald-100 text-emerald-700" },
  reading: { label: "Reading", dot: "bg-sky-500", chip: "bg-sky-100 text-sky-700" },
  borrowed: { label: "Borrowed", dot: "bg-amber-500", chip: "bg-amber-100 text-amber-700" },
  wishlist: { label: "Wishlist", dot: "bg-violet-500", chip: "bg-violet-100 text-violet-700" },
};
