import { readShelfWithModels, modelsSupported, warmReaders } from "./spineModels";
import type { ShelfReadEvents, ShelfReader } from "./shelfScanTypes";
import { logError } from "./errorLogs";
import { readShelf } from "./shelfReader";

/**
 * The reader of the device: the neural networks when the browser can run them, Tesseract otherwise. Tesseract also
 * takes over when the networks fail before any book is read, or find no spine. Once a book is out, a failure is
 * passed on: the books already added must not be mixed with another reader's guesses.
 */
export const readShelfOnDevice: ShelfReader = async (photo, events) => {
  if (!modelsSupported()) {
    events.onEngine?.("tesseract");
    return readShelf(photo, events);
  }

  let spines = 0;
  let books = 0;
  const tracked: ShelfReadEvents = {
    ...events,
    onSpines: (list) => {
      spines = list.length;
      events.onSpines(list);
    },
    onRead: (id, found) => {
      if (found.length > 0) books += 1;
      events.onRead(id, found);
    },
  };

  events.onEngine?.("models");
  try {
    await readShelfWithModels(photo, tracked);
  } catch (error) {
    if (events.signal?.aborted || books > 0) throw error;
    console.warn("The shelf models failed, reading with Tesseract", error);
    // The user sees nothing of this failure: the log is the only trace of it.
    logError("shelf-models", error, { spines, photo: { type: photo.type, bytes: photo.size } });
    events.onEngine?.("tesseract");
    return readShelf(photo, events);
  }
  if (spines === 0) {
    events.onEngine?.("tesseract");
    return readShelf(photo, events);
  }
};

/**
 * Gets the networks ready ahead of the photo: downloaded, then the workers start and build their networks while the
 * user takes the photo. A failure is not reported: the scan downloads them again, or starts the workers itself.
 */
export function prepareShelfReader(): void {
  warmReaders();
}
