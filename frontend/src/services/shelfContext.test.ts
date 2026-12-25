import { knownWords, pickVolume, preferShelfEdition, repairSpine, seriesPublishers, volumeFromNeighbours } from "./shelfContext";
import type { Candidate, ShelfMatch } from "./shelfMatchTypes";

const book = (isbn: string, extra: Partial<Candidate> = {}): Candidate => ({ isbn, title: "T", french: true, score: 0.9, ...extra });
const match = (confidence: ShelfMatch["confidence"], candidates: Candidate[], extra: Partial<ShelfMatch> = {}): ShelfMatch => ({ confidence, candidates, ...extra });

describe("repairSpine", () => {
  const known = ["hermann", "jeremiah", "vaillant"];

  it("replaces the misread words of the title by the known words, keeping their case", () => {
    expect(repairSpine({ title: "NERMANN" }, known).title).toBe("HERMANN");
    expect(repairSpine({ title: "Jeremian" }, known).title).toBe("Jeremiah");
    expect(repairSpine({ title: "JEREMIAN" }, known).title).toBe("JEREMIAH");
  });

  it("repairs the author too, and keeps the other fields", () => {
    const spine = { title: "VARLANT 2", author: "VARLANT", volume: 2, publisher: "Dupuis" };
    expect(repairSpine(spine, known)).toEqual({ title: "VAILLANT 2", author: "VAILLANT", volume: 2, publisher: "Dupuis" });
  });

  it("returns the same spine when nothing changes", () => {
    const spine = { title: "Asterix", author: "Goscinny" };
    expect(repairSpine(spine, known)).toBe(spine);
    expect(repairSpine({ title: "NERMANN" }, [])).toEqual({ title: "NERMANN" });
  });

  it("leaves short words, known words and unlike words alone", () => {
    const spine = { title: "TOME HERMANN MERMAID" };
    expect(repairSpine(spine, known)).toBe(spine);
    // "Vaillant" is known already: nothing to repair in it.
    expect(repairSpine({ title: "Vaillant" }, known).title).toBe("Vaillant");
  });
});

describe("knownWords", () => {
  it("gives the author surnames and series words that at least two sure or likely books share", () => {
    const words = knownWords([
      match("sure", [book("A", { author: "Jean-Pierre Hermann", series: "Jeremiah" })]),
      match("likely", [book("B", { author: "Hermann", series: "Jeremiah" })]),
      match("unsure", [book("C", { author: "Vaillant", series: "Strike" })]),
    ]);
    expect(words.sort()).toEqual(["hermann", "jeremiah"]);
  });

  it("gives the surname of every author of a book", () => {
    const words = knownWords([
      match("sure", [book("A", { authors: ["Roger Seiter", "Vincent Regnault"] })]),
      match("sure", [book("B", { authors: ["Roger Seiter"] })]),
    ]);
    expect(words).toEqual(["seiter"]);
  });

  it("leaves out words of less than five letters, publishers and words seen on one spine only", () => {
    const words = knownWords([
      match("sure", [book("A", { author: "Joe Dupuis", series: "Lone", publisher: "Dupuis" })]),
      match("sure", [book("B", { author: "Joe Dupuis", series: "Lone" })]),
      match("sure", [book("C", { author: "Ann Morrow" })]),
    ]);
    expect(words).toEqual([]);
  });
});

describe("volumeFromNeighbours", () => {
  const s = (volume?: number, series: string | undefined = "Strike") => ({ series, volume });

  it("gives the number between two numbered neighbours of the series", () => {
    expect(volumeFromNeighbours([s(2), s(), s(4)], 1)).toBe(3);
  });

  it("takes the numbers of a gap of two unknown spines, in photo order", () => {
    const shelf = [s(2), s(), s(), s(5)];
    expect(volumeFromNeighbours(shelf, 1)).toBe(3);
    expect(volumeFromNeighbours(shelf, 2)).toBe(4);
  });

  it("guesses nothing at the end of a run: the shelf may have a hole there", () => {
    expect(volumeFromNeighbours([s(3), s(4), s()], 2)).toBeUndefined();
    expect(volumeFromNeighbours([s(), s(3), s(4)], 0)).toBeUndefined();
  });

  it("follows a descending run too", () => {
    expect(volumeFromNeighbours([s(5), s(), s(3)], 1)).toBe(4);
    expect(volumeFromNeighbours([s(5), s(), s(), s(2)], 2)).toBe(3);
  });

  it("does not guess from a single neighbour at the edge of a run", () => {
    expect(volumeFromNeighbours([s(4), s()], 1)).toBeUndefined();
    expect(volumeFromNeighbours([s(), s(2)], 0)).toBeUndefined();
  });

  it("never gives a number below 1", () => {
    expect(volumeFromNeighbours([s(), s(1), s(2)], 0)).toBeUndefined();
  });

  it("gives nothing when the numbers contradict each other", () => {
    // No number is missing between 2 and 3, and two are missing between 2 and 5 for one spine.
    expect(volumeFromNeighbours([s(2), s(), s(3)], 1)).toBeUndefined();
    expect(volumeFromNeighbours([s(2), s(), s(5)], 1)).toBeUndefined();
    expect(volumeFromNeighbours([s(5), s(), s(2)], 1)).toBeUndefined();
  });

  it("gives nothing when the number is already on the shelf", () => {
    expect(volumeFromNeighbours([s(2), s(), s(4), s(3)], 1)).toBeUndefined();
  });

  it("skips one unrelated spine between the series spines, but not two", () => {
    const other = { series: "Other", volume: undefined };
    expect(volumeFromNeighbours([s(2), other, s(), s(4)], 2)).toBe(3);
    expect(volumeFromNeighbours([s(2), other, other, s()], 3)).toBeUndefined();
  });

  it("matches the series whatever its case and accents", () => {
    expect(volumeFromNeighbours([s(2, "Jérémiah"), s(undefined, "JEREMIAH"), s(4, "jeremiah")], 1)).toBe(3);
  });

  it("gives nothing for a spine that has its number, or no series", () => {
    expect(volumeFromNeighbours([s(2), s(3), s(4)], 1)).toBeUndefined();
    expect(volumeFromNeighbours([s(2), {}, s(4)], 1)).toBeUndefined();
  });
});

describe("seriesPublishers", () => {
  const sure = (series: string, publisher: string) => match("sure", [book("X", { series, publisher })]);

  it("gives the publisher most sure books of a series have, when two or more agree", () => {
    const publishers = seriesPublishers([sure("Jeremiah", "Dargaud"), sure("Jeremiah", "Dargaud"), sure("Jeremiah", "Glenat"), sure("Asterix", "Dargaud")]);
    expect(publishers.get("jeremiah")).toBe("dargaud");
    expect(publishers.has("asterix")).toBe(false);
  });

  it("gives nothing for a tie, and counts only sure books", () => {
    expect(seriesPublishers([sure("Jeremiah", "Dargaud"), sure("Jeremiah", "Glenat")]).size).toBe(0);
    const likely = match("likely", [book("X", { series: "Jeremiah", publisher: "Glenat" })]);
    expect(seriesPublishers([sure("Jeremiah", "Dargaud"), likely, likely]).size).toBe(0);
  });
});

describe("preferShelfEdition", () => {
  const publishers = new Map([["jeremiah", "dargaud"]]);
  const first = book("GLENAT", { series: "Jeremiah", publisher: "Glenat", score: 0.95 });
  const dargaud = book("DARGAUD", { series: "Jeremiah", publisher: "Dargaud", score: 0.8 });
  const pocket = book("POCKET", { series: "Jeremiah", publisher: "Pocket", score: 0.7 });

  it("makes the edition of the shelf's publisher the candidate, and the former one an edition", () => {
    const result = preferShelfEdition(match("likely", [{ ...first, editions: [dargaud, pocket] }, book("OTHER")]), publishers);
    expect(result.confidence).toBe("likely");
    expect(result.candidates[0]).toMatchObject({ isbn: "DARGAUD", publisher: "Dargaud", score: 0.8 });
    expect(result.candidates[0].editions?.map((e) => e.isbn)).toEqual(["GLENAT", "POCKET"]);
    expect(result.candidates[1].isbn).toBe("OTHER");
  });

  it("gives the former candidate without editions of its own", () => {
    const result = preferShelfEdition(match("likely", [{ ...first, editions: [dargaud] }]), publishers);
    expect(result.candidates[0].editions?.[0]).not.toHaveProperty("editions");
  });

  it("leaves the match as it is when the first candidate already has the shelf's publisher", () => {
    const same = match("likely", [{ ...dargaud, editions: [first] }]);
    expect(preferShelfEdition(same, publishers)).toBe(same);
  });

  it("leaves the match as it is when no edition has the shelf's publisher, or the series is not known", () => {
    const noMatch = match("likely", [{ ...first, editions: [pocket] }]);
    expect(preferShelfEdition(noMatch, publishers)).toBe(noMatch);
    const noSeries = match("likely", [{ ...first, series: undefined, editions: [dargaud] }]);
    expect(preferShelfEdition(noSeries, publishers)).toBe(noSeries);
    const noEditions = match("likely", [first]);
    expect(preferShelfEdition(noEditions, publishers)).toBe(noEditions);
  });

  it("leaves a match that is not likely as it is", () => {
    const sure = match("sure", [{ ...first, editions: [dargaud] }]);
    expect(preferShelfEdition(sure, publishers)).toBe(sure);
  });
});

describe("pickVolume", () => {
  const volumes = (...numbers: number[]) => numbers.map((volume) => book(`V${volume}`, { series: "Strike", volume }));

  it("puts the volume first as a likely guessed answer, the others sorted after it, and drops the question", () => {
    const asks = match("unsure", volumes(5, 1, 3, 2), { askVolume: true });
    const result = pickVolume(asks, 3);
    expect(result.confidence).toBe("likely");
    expect(result.guessedVolume).toBe(true);
    expect(result).not.toHaveProperty("askVolume");
    expect(result.candidates.map((c) => c.volume)).toEqual([3, 1, 2, 5]);
  });

  it("gives the match unchanged when no candidate has that volume", () => {
    const asks = match("unsure", volumes(1, 2), { askVolume: true });
    expect(pickVolume(asks, 7)).toBe(asks);
  });

  it("gives the match unchanged when it does not ask the volume", () => {
    const plain = match("unsure", volumes(1, 2));
    expect(pickVolume(plain, 1)).toBe(plain);
  });
});
