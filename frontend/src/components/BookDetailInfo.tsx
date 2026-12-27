import { Fragment, type ReactNode, type RefObject } from "react";
import { useI18n } from "../i18n/I18nContext";
import type { Book } from "../types";
import { BookSearchLink } from "./BookSearchLink";

/* Authors are written "A, B": each one is its own search button. */
function People({ names, onSearch }: { names: string; onSearch?: (text: string) => void }) {
  const list = names
    .split(", ")
    .map((name) => name.trim())
    .filter(Boolean);
  return (
    <>
      {list.map((name, index) => (
        <Fragment key={`${index}-${name}`}>
          {index > 0 && ", "}
          <BookSearchLink text={name} onSearch={onSearch} className="inline-block py-2 -my-2" />
        </Fragment>
      ))}
    </>
  );
}

interface BookDetailInfoProps {
  book: Book;
  onSearch?: (text: string) => void;
  /** Given: shows the "Edit details" button. */
  onEdit?: () => void;
  editButtonRef: RefObject<HTMLButtonElement>;
}

/** Title, people, volume and publisher of the book, in view mode. */
export function BookDetailInfo({ book, onSearch, onEdit, editButtonRef }: BookDetailInfoProps) {
  const { t } = useI18n();
  const kind = t(`collections.kind.${book.kind}` as "collections.kind.Book");
  // A year of 0 means none: it is not shown.
  const header = [kind, book.year > 0 ? String(book.year) : ""].filter(Boolean).join(" · ");
  const split = book.kind !== "Book" && (book.writer || book.artist);

  const details: ReactNode[] = [];
  if (book.volume) details.push(t("bookDetail.volume", { volume: book.volume }));
  if (book.publisher) {
    details.push(<BookSearchLink key="publisher" text={book.publisher} onSearch={onSearch} className="inline-block py-2 -my-2" />);
  }
  if (book.editorCollection) details.push(t("bookDetail.collectionOf", { name: book.editorCollection }));

  return (
    <div>
      <p className="text-xs font-semibold uppercase tracking-wider text-indigo-600">{header}</p>
      <h2 id="book-detail-title" className="mt-1 text-2xl font-bold leading-tight text-slate-900 sm:text-3xl">
        {book.title}
      </h2>
      {book.originalTitle && book.originalTitle !== book.title && (
        <p className="mt-0.5 text-sm italic text-slate-500">{book.originalTitle}</p>
      )}
      {split ? (
        <p className="mt-1 text-slate-600">
          {book.writer && (
            <span>
              <span className="text-slate-400">{t("bookDetail.field.writer")}</span>{" "}
              <People names={book.writer} onSearch={onSearch} />
            </span>
          )}
          {book.writer && book.artist && <span className="px-1.5 text-slate-300">·</span>}
          {book.artist && (
            <span>
              <span className="text-slate-400">{t("bookDetail.field.artist")}</span>{" "}
              <People names={book.artist} onSearch={onSearch} />
            </span>
          )}
        </p>
      ) : (
        <p className="mt-1 text-slate-600">
          <People names={book.author} onSearch={onSearch} />
        </p>
      )}
      {details.length > 0 && (
        <p className="mt-1 text-sm text-slate-500">
          {details.map((detail, index) => (
            <Fragment key={index}>
              {index > 0 && " · "}
              {detail}
            </Fragment>
          ))}
        </p>
      )}
      {onEdit && (
        <button
          ref={editButtonRef}
          type="button"
          onClick={onEdit}
          className="mt-2 inline-flex h-9 items-center rounded-full border border-slate-200 px-3 text-xs font-medium text-slate-600 hover:bg-slate-50"
        >
          {t("bookDetail.edit")}
        </button>
      )}
    </div>
  );
}
