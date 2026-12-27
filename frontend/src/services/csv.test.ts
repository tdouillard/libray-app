import { detectDelimiter, parseCsv, parseCsvRecords, toCsv } from "./csv";

describe("parseCsv", () => {
  it("reads quoted fields, doubled quotes, commas and line breaks inside fields", () => {
    const text = 'title,note\r\n"He said ""hi"", then left","one,two\nthree"\r\n';
    expect(parseCsv(text)).toEqual([
      ["title", "note"],
      ['He said "hi", then left', "one,two\nthree"],
    ]);
  });

  it("accepts LF and CR line breaks, a last line without a break, and skips blank lines", () => {
    expect(parseCsv("a,b\n1,2\r3,4")).toEqual([
      ["a", "b"],
      ["1", "2"],
      ["3", "4"],
    ]);
    expect(parseCsv("a,b\n\n\n1,2")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  it("skips the byte order mark", () => {
    expect(parseCsv("\uFEFFtitre;auteur\n")).toEqual([["titre", "auteur"]]);
  });

  it("keeps the empty cells of a row", () => {
    expect(parseCsv("a,,c\n,,\n")).toEqual([
      ["a", "", "c"],
      ["", "", ""],
    ]);
  });

  it("keeps a quote that is in the middle of a value", () => {
    expect(parseCsv('title\n5" screen\n')).toEqual([["title"], ['5" screen']]);
  });

  it("gives the line where each record starts, even after a line break inside a field", () => {
    const records = parseCsvRecords('a,b\n"x\ny",2\n3,4\n');
    expect(records.map((record) => record.line)).toEqual([1, 2, 4]);
  });
});

describe("detectDelimiter", () => {
  it("takes the semicolon of a French spreadsheet from the header line", () => {
    expect(parseCsv("Titre;Auteur;Note\nLe Petit Prince;Saint-Exupéry;4,5\n")).toEqual([
      ["Titre", "Auteur", "Note"],
      ["Le Petit Prince", "Saint-Exupéry", "4,5"],
    ]);
  });

  it("takes the tab of a tab-separated file", () => {
    expect(detectDelimiter("title\tauthor\nDune\tHerbert")).toBe("\t");
  });

  it("uses the comma by default, and ignores delimiters inside quotes in the header", () => {
    expect(detectDelimiter("title,author")).toBe(",");
    expect(detectDelimiter("just-one-column")).toBe(",");
    expect(detectDelimiter('"a;b;c",d\n')).toBe(",");
  });
});

describe("toCsv", () => {
  it("starts with a byte order mark and ends lines with CRLF, so that Excel reads the accents", () => {
    const text = toCsv([
      ["titre", "auteur"],
      ["Étranger", "Camus"],
    ]);
    expect(text.startsWith("\uFEFF")).toBe(true);
    expect(text).toBe("\uFEFFtitre,auteur\r\nÉtranger,Camus\r\n");
  });

  it("quotes the fields that hold a comma, a quote or a line break", () => {
    expect(toCsv([['a "b", c', "line\nbreak", "plain"]])).toBe('\uFEFF"a ""b"", c","line\nbreak",plain\r\n');
  });

  it("writes an apostrophe before a text that a spreadsheet would read as a formula", () => {
    const text = toCsv([["=1+1", "+x", "-y", "@z", "\tt", "\rr"]]);
    expect(text).toBe('\uFEFF\'=1+1,\'+x,\'-y,\'@z,\'\tt,"\'\rr"\r\n');
  });
});

describe("round trip", () => {
  it("gives back the same cells for tricky values", () => {
    const rows = [
      ["title", "description", "tags"],
      ['The "Great" book, vol. 2', "first line\r\nsecond line\nthird", "a; b"],
      ["=SUM(A1:A2)", "+44 20 7946 0958", "-- dash"],
      ["@user", "\tindented", "\rcarriage"],
      ["'already quoted", "''", "'=formula-like"],
      ["", "", ""],
      ["Émile Zola ✓", "日本語", "emoji 📚"],
    ];
    expect(parseCsv(toCsv(rows))).toEqual(rows);
  });

  it("does not remove an apostrophe that a user typed", () => {
    expect(parseCsv("title\nL'Étranger\n'hello\n")).toEqual([["title"], ["L'Étranger"], ["'hello"]]);
  });

  it("removes the guard of a formula-like text from a file written by a spreadsheet", () => {
    expect(parseCsv("title\n'=2+2\n")).toEqual([["title"], ["=2+2"]]);
  });
});
