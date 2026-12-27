import { useI18n } from "../i18n/I18nContext";
import type { Book } from "../types";
import { BookSearchLink } from "./BookSearchLink";

interface BookDetailTextProps {
  book: Book;
  onSearch?: (text: string) => void;
}

/** Description and tags, in view mode. Each tag is a search button when the books page can be searched. */
export function BookDetailText({ book, onSearch }: BookDetailTextProps) {
  const { t } = useI18n();
  return (
    <>
      {book.description && (
        <p className="max-h-40 overflow-y-auto pr-1 text-[15px] leading-7 text-slate-700">{book.description}</p>
      )}

      {book.tags.length > 0 && (
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">{t("bookDetail.field.tags")}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {book.tags.map((tag) => (
              <BookSearchLink
                key={tag}
                text={tag}
                label={`#${tag}`}
                onSearch={onSearch}
                className="inline-flex h-9 items-center rounded-full bg-slate-100 px-3 text-xs font-medium text-slate-600 hover:bg-slate-200"
              />
            ))}
          </div>
        </div>
      )}
    </>
  );
}
