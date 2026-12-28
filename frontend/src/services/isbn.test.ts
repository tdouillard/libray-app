import { cleanIsbn, isbn13To10, isbn10To13, isValidIsbn10, isValidIsbn13, normalizeIsbn } from "./isbn";

describe("isbn helpers", () => {
  it("validates ISBN-13 checksums", () => {
    expect(isValidIsbn13("9782344059487")).toBe(true); // Goetz (Comix Buro)
    expect(isValidIsbn13("9782344059480")).toBe(false);
    expect(isValidIsbn13("978234405948")).toBe(false);
  });

  it("validates ISBN-10 checksums, including X", () => {
    expect(isValidIsbn10("2070612880")).toBe(true);
    expect(isValidIsbn10("080442957X")).toBe(true);
    expect(isValidIsbn10("2070612881")).toBe(false);
  });

  it("converts between ISBN-10 and ISBN-13", () => {
    expect(isbn10To13("2070612880")).toBe("9782070612888");
    expect(isbn13To10("9782070612888")).toBe("2070612880");
    expect(isbn13To10("9791032305669")).toBeNull();
  });

  it("normalizes any valid ISBN to ISBN-13 digits", () => {
    expect(normalizeIsbn("978-2-344-05948-7")).toBe("9782344059487");
    expect(normalizeIsbn(" 978 2344 059487 ")).toBe("9782344059487");
    expect(normalizeIsbn("2-07-061288-0")).toBe("9782070612888");
  });

  it("normalizes an ISBN-10 typed with a label, or without separators", () => {
    expect(normalizeIsbn("2012100015")).toBe("9782012100015");
    expect(normalizeIsbn("2-01-210001-5")).toBe("9782012100015");
    expect(normalizeIsbn("ISBN 2012100015")).toBe("9782012100015");
    expect(normalizeIsbn("ISBN-10 : 2012100015")).toBe("9782012100015");
    expect(normalizeIsbn("isbn10:2012100015")).toBe("9782012100015");
    expect(normalizeIsbn("ISBN-13: 978-2-01-210001-5")).toBe("9782012100015");
  });

  it("keeps the digits of a number that starts with 10 right after the label", () => {
    expect(cleanIsbn("ISBN1032305665")).toBe("1032305665");
    expect(cleanIsbn("ISBN-13 9791032305669")).toBe("9791032305669");
  });

  it("gives the ISBN-13 of an ISBN-10 that ends with a lower-case x", () => {
    expect(normalizeIsbn("0-8044-2957-x")).toBe("9780804429573");
  });

  it("rejects non book barcodes and bad checksums", () => {
    expect(normalizeIsbn("5901234123457")).toBeNull(); // valid EAN-13, not 978/979
    expect(normalizeIsbn("9782344059480")).toBeNull();
    expect(normalizeIsbn("")).toBeNull();
  });
});
