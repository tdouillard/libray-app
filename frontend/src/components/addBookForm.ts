import type { Book, BookKind, BookStatus } from "../types";
import { buildBookFormFromMetadata, joinNames, type LookupResult } from "../services/bookLookup";
import { normalizeIsbn } from "../services/isbn";

/* The add-book form as typed. Text everywhere (year and tags included) so that an empty field stays empty. */
export interface BookDraft {
  kind: BookKind;
  title: string;
  /** Books only. BD / Manga derive the author line from writer + artist. */
  author: string;
  writer: string;
  artist: string;
  volume: string;
  publisher: string;
  editorCollection: string;
  originalTitle: string;
  isbn: string;
  /** Empty = 0 (unknown). */
  year: string;
  status: BookStatus;
  description: string;
  /** Comma separated. */
  tags: string;
  cover: string;
}

/* A new book starts with no rating, no tags and no description: nothing is invented for the user. */
export const EMPTY_DRAFT: BookDraft = {
  kind: "Book",
  title: "",
  author: "",
  writer: "",
  artist: "",
  volume: "",
  publisher: "",
  editorCollection: "",
  originalTitle: "",
  isbn: "",
  year: "",
  status: "owned",
  description: "",
  tags: "",
  cover: "",
};

/** Change handler of a text field: writes what was typed under `key`. */
export function fieldChange(onChange: (patch: Partial<BookDraft>) => void, key: keyof BookDraft) {
  return (event: { target: { value: string } }) => onChange({ [key]: event.target.value } as Partial<BookDraft>);
}

/** "Fantasy, , Epic" -> ["Fantasy", "Epic"]. Repeats are dropped (any case). */
export function parseTags(text: string): string[] {
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const raw of text.split(",")) {
    const tag = raw.trim();
    if (tag && !seen.has(tag.toLowerCase())) {
      seen.add(tag.toLowerCase());
      tags.push(tag);
    }
  }
  return tags;
}

/** The book to save. The caller has checked the ISBN (empty or valid) and the title. */
export function draftToBook(draft: BookDraft, id: string): Book {
  const split = draft.kind !== "Book";
  const writer = split ? draft.writer.trim() : "";
  const artist = split ? draft.artist.trim() : "";
  return {
    id,
    kind: draft.kind,
    title: draft.title.trim(),
    // BD / Manga: the author line is derived, so search, sorting and shelves keep working.
    author: split ? joinNames(writer, artist) : draft.author.trim(),
    writer,
    artist,
    volume: draft.volume.trim(),
    publisher: draft.publisher.trim(),
    editorCollection: draft.editorCollection.trim(),
    originalTitle: draft.originalTitle.trim(),
    isbn: normalizeIsbn(draft.isbn) ?? "",
    year: Number(draft.year) || 0,
    status: draft.status,
    description: draft.description.trim(),
    tags: parseTags(draft.tags),
    cover: draft.cover,
    rating: 0,
    collectionIds: [],
  };
}

/**
 * Merges a lookup answer into the draft with the same rules as the other add paths
 * (buildBookFormFromMetadata: what the catalogue gives wins, what was typed stays). The year is the
 * exception: that helper falls back to the current year, but an unknown year must stay empty.
 */
export function draftFromLookup(draft: BookDraft, metadata: LookupResult): BookDraft {
  const merged: Partial<Book> = buildBookFormFromMetadata(metadata, {
    title: draft.title,
    author: draft.author,
    writer: draft.writer,
    artist: draft.artist,
    volume: draft.volume,
    publisher: draft.publisher,
    editorCollection: draft.editorCollection,
    originalTitle: draft.originalTitle,
    description: draft.description,
    cover: draft.cover,
    tags: parseTags(draft.tags),
  });
  return {
    ...draft,
    title: merged.title ?? draft.title,
    author: merged.author ?? draft.author,
    writer: merged.writer ?? draft.writer,
    artist: merged.artist ?? draft.artist,
    volume: merged.volume ?? draft.volume,
    publisher: merged.publisher ?? draft.publisher,
    editorCollection: merged.editorCollection ?? draft.editorCollection,
    originalTitle: merged.originalTitle ?? draft.originalTitle,
    description: merged.description ?? draft.description,
    cover: merged.cover ?? draft.cover,
    tags: (merged.tags ?? []).join(", "),
    year: metadata.year ? String(metadata.year) : draft.year,
  };
}

/**
 * Switching the type keeps what was typed: an author becomes a writer (and back), so nothing is lost.
 * Only Book <-> BD / Manga moves names; BD <-> Manga changes nothing but the type.
 */
export function changeKind(draft: BookDraft, kind: BookKind): BookDraft {
  if (draft.kind === kind) return draft;
  if (draft.kind === "Book") {
    // Back to BD / Manga without a change in between: the writer and the artist are as they were.
    if (joinNames(draft.writer, draft.artist) === draft.author.trim()) return { ...draft, kind };
    return { ...draft, kind, writer: draft.author, artist: "" };
  }
  if (kind === "Book") {
    return { ...draft, kind, author: joinNames(draft.writer, draft.artist) };
  }
  return { ...draft, kind };
}

/** True when something was typed or looked up (type and status alone do not count). */
export function isDraftDirty(draft: BookDraft): boolean {
  return (Object.keys(EMPTY_DRAFT) as (keyof BookDraft)[]).some(
    (key) => key !== "kind" && key !== "status" && draft[key].trim() !== ""
  );
}

/** What stays after "Add another": the type and the status, the rest starts empty again. */
export function resetForNextBook(draft: BookDraft): BookDraft {
  return { ...EMPTY_DRAFT, kind: draft.kind, status: draft.status };
}
