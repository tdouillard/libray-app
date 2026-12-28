import { describe, expect, it } from "vitest";
import type { CatalogueRecord, DetectedSpine } from "./shelfMatchTypes";
import { MIN_SCORE, booksBy, fromPool, groupEditions, isGoodChoice, isSameBook, rank, scoreRecord, subtitleBonus } from "./shelfRank";

let count = 0;
/** A catalogue record with its own ISBN: rank keeps one record per ISBN. */
const record = (changes: Partial<CatalogueRecord> = {}): CatalogueRecord => {
  count += 1;
  return { isbn: `9782000${String(count).padStart(6, "0")}`, title: "Strike", french: true, ...changes };
};

const STRIKE = { title: "Strike", series: "Jeremiah", volume: 13, author: "Hermann" };
const dupuis = () => record({ ...STRIKE, publisher: "Dupuis", year: 1988 });
const hachette = () => record({ ...STRIKE, publisher: "Hachette", year: 2001 });
const SPINE: DetectedSpine = { title: "HERMANN JEREMIAH 13 STRIKE" };

describe("1. grouping the editions of a book", () => {
  it("takes two editions of one album for the same book", () => {
    expect(isSameBook(dupuis(), hachette())).toBe(true);
  });

  it("keeps two tomes of one series with the same title apart", () => {
    const vagabond = { title: "Vagabond", series: "Vagabond", author: "Inoue" };
    expect(isSameBook(record({ ...vagabond, volume: 3 }), record({ ...vagabond, volume: 4 }))).toBe(false);
  });

  it("takes a renumbered reissue of an album with its own title for the same book", () => {
    const vaillant = { series: "Michel Vaillant", author: "Jean Graton" };
    const old = record({ ...vaillant, title: "Le galérien", volume: 35, publisher: "Dargaud" });
    const reissue = record({ ...vaillant, title: "Le Galérien", volume: 2, publisher: "Graton Éditions" });
    expect(isSameBook(old, reissue)).toBe(true);
  });

  it("keeps the tomes of a multi-part album apart when one publisher prints them", () => {
    const alix = { title: "La hache et le fusil", series: "Alix", author: "Jacques Martin", publisher: "Dupuis" };
    expect(isSameBook(record({ ...alix, volume: 1 }), record({ ...alix, volume: 2 }))).toBe(false);
  });

  it("never groups a collected edition with a single volume", () => {
    expect(isSameBook(record({ ...STRIKE, title: "Strike", collected: true }), dupuis())).toBe(false);
  });

  it("ignores a 'roman' suffix after a colon and the case and accents of the title", () => {
    expect(isSameBook(record({ title: "Le Secret : roman", author: "Jean Dupont" }), record({ title: "le secret", author: "Jean Dupont" }))).toBe(true);
  });

  it("takes a record without series for the same book when the album has its own title, and not for a series name", () => {
    expect(isSameBook(record({ ...STRIKE }), record({ title: "Strike", author: "Hermann" }))).toBe(true);
    const vagabond = { title: "Vagabond", series: "Vagabond", volume: 3, author: "Inoue" };
    expect(isSameBook(record(vagabond), record({ title: "Vagabond", author: "Inoue" }))).toBe(false);
  });

  it("accepts a series spelled differently ('Jeremiah .' and 'Jeremiah')", () => {
    expect(isSameBook(record({ ...STRIKE, series: "Jeremiah ." }), dupuis())).toBe(true);
  });

  it("needs compatible authors: one surname in common, or one author missing", () => {
    expect(isSameBook(record({ ...STRIKE, author: "Someone Else" }), dupuis())).toBe(false);
    expect(isSameBook(record({ ...STRIKE, author: undefined }), dupuis())).toBe(true);
  });

  it("gives one candidate per book, the other editions inside it, best first, and no nested editions", () => {
    const third = record({ ...STRIKE, publisher: "Dupuis", year: 1995, needsCheck: true });
    const match = rank(SPINE, [dupuis(), hachette(), third]);
    expect(match.candidates).toHaveLength(1);
    expect(match.candidates[0].editions).toHaveLength(2);
    expect(match.candidates[0].editions?.every((edition) => edition.editions === undefined)).toBe(true);
  });

  it("keeps the volumes of one series apart, so that no cap of five cuts tome 1 away", () => {
    const series = { title: "Vagabond", series: "Vagabond", author: "Inoue" };
    const tomes = [1, 2, 3, 4, 5, 6, 7].map((volume) => record({ ...series, volume }));
    // No number read: the volumes tie, and the user is asked for the volume, with all of them.
    const match = rank({ title: "Vagabond Inoue" }, tomes);
    expect(match.askVolume).toBe(true);
    expect(match.candidates.map((candidate) => candidate.volume)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    // Tome 3 read: it is the one, and the others are not kept.
    expect(rank({ title: "Vagabond 3" }, tomes).candidates[0].volume).toBe(3);
  });
});

describe("2. choosing the edition that represents the book", () => {
  it("picks the publisher printed on the spine", () => {
    const match = rank({ ...SPINE, publisher: "DUPUIS" }, [hachette(), dupuis()]);
    expect(match.candidates[0]).toMatchObject({ publisher: "Dupuis" });
    expect(match.candidates[0].editions?.[0]).toMatchObject({ publisher: "Hachette" });
  });

  it("is likely, not sure, of one of two editions when nothing on the spine tells which", () => {
    const match = rank(SPINE, [dupuis(), hachette()]);
    expect(match.confidence).toBe("likely");
    expect(match.candidates).toHaveLength(1);
    expect(match.candidates[0].editions).toHaveLength(1);
  });

  it("takes the volume number that was read before the other criteria", () => {
    const vaillant = { series: "Michel Vaillant", author: "Jean Graton", publisher: "Dargaud" };
    const old = record({ ...vaillant, title: "Le galérien", volume: 35 });
    const reissue = record({ ...vaillant, title: "Le Galérien", volume: 2, publisher: "Graton Éditions", year: 2020 });
    const match = rank({ title: "LE GALERIEN MICHEL VAILLANT 2" }, [old, reissue]);
    expect(match.candidates[0]).toMatchObject({ volume: 2 });
  });

  it("puts a book club after the other editions, unless its publisher is on the spine", () => {
    const club = record({ ...STRIKE, publisher: "France Loisirs", year: 2010 });
    const plain = record({ ...STRIKE, publisher: "Dupuis", year: 1988 });
    expect(rank(SPINE, [club, plain]).candidates[0].publisher).toBe("Dupuis");
    expect(rank({ ...SPINE, title: "HERMANN JEREMIAH 13 STRIKE FRANCE LOISIRS" }, [club, plain]).candidates[0].publisher).toBe("France Loisirs");
  });

  it("puts a record flagged needsCheck after a clean one, and a French one before a foreign one", () => {
    const flagged = record({ ...STRIKE, publisher: "Dupuis", year: 2000, needsCheck: true });
    const clean = record({ ...STRIKE, publisher: "Hachette", year: 1990 });
    expect(rank(SPINE, [flagged, clean]).candidates[0].publisher).toBe("Hachette");
    const foreign = record({ ...STRIKE, publisher: "Hachette", year: 2000, french: false });
    expect(rank(SPINE, [foreign, clean]).candidates[0].publisher).toBe("Hachette");
    expect(rank(SPINE, [foreign, clean]).candidates[0].french).toBe(true);
  });

  it("ranks a group by the best score of its records", () => {
    const match = rank({ ...SPINE, publisher: "DUPUIS" }, [hachette(), dupuis()]);
    const best = scoreRecord({ ...SPINE, publisher: "DUPUIS" }, dupuis());
    expect(match.candidates[0].score).toBeCloseTo(best, 10);
    expect(match.candidates[0].editions?.[0].score).toBeLessThan(best);
  });
});

describe("3. sure, likely or unsure", () => {
  it("compares a sure edition with the next different book, and is unsure when that one ties", () => {
    const other = record({ title: "Strike", series: "Jeremiah", volume: 13, author: "Someone Else", french: true });
    expect(rank({ ...SPINE, publisher: "DUPUIS" }, [dupuis(), other]).confidence).toBe("sure");
    // Same spine, two books that score alike: the lead is nil, whatever the editions.
    const tie = [record({ ...STRIKE, author: "Hermann", publisher: "Dupuis" }), record({ ...STRIKE, author: "Someone Else", publisher: "Dupuis" })];
    expect(rank({ title: "JEREMIAH 13 STRIKE", publisher: "DUPUIS" }, tie).confidence).toBe("unsure");
  });

  it("is never likely for a single short word", () => {
    expect(rank({ title: "SHERMAN" }, [record({ title: "Sherman", author: "Someone" })]).confidence).toBe("unsure");
    expect(rank({ title: "Grasser" }, [record({ title: "Grasser", author: "Someone" })]).confidence).toBe("unsure");
  });

  it("is likely for two authors read without any word of the title, only when it is their only book", () => {
    const tananarive = record({ title: "Tananarive", authors: ["Sylvain Vallée", "Mark Eacersall"], author: "Sylvain Vallée" });
    expect(rank({ title: "VALLEE EACERSALL" }, [tananarive]).confidence).toBe("likely");
    const second = { ...tananarive, isbn: "9782800118543", title: "Katanga" };
    expect(rank({ title: "VALLEE EACERSALL" }, [tananarive, second]).confidence).toBe("unsure");
  });

  it("never takes the first part of a book marked 2/2", () => {
    const part = (volume: number, title: string) => record({ isbn: `978280011594${volume}`, title, series: "Rue de la Grande Truanderie", volume, author: "Jean-David Morvan" });
    const spine = { title: "Rue de la Grande Truanderie - Une enfance au Familistère - 2/2 Morvan" };
    const first = part(1, "Une enfance au Familistère");
    expect(rank(spine, [first]).confidence).toBe("unsure");
    expect(rank(spine, [first, part(2, "Rue de la grande truanderie")]).candidates[0].volume).toBe(2);
  });

  it("takes the volume that is read over the record that only names its series", () => {
    const series = record({ isbn: "9782800118543", title: "Les aventures de Tintin" });
    const album = record({ title: "Tintin et les Picaros", series: "Les aventures de Tintin", volume: 23, author: "Hergé" });
    const match = rank({ title: "NERRE LES AVENTURES DE TINTIN TINTIN ET LES PICAROS" }, [series, album]);
    expect(match).toMatchObject({ confidence: "likely", candidates: [{ title: "Tintin et les Picaros" }, { title: "Les aventures de Tintin" }] });
  });

  it("is not likely when the spine names someone else and the title alone speaks for the book", () => {
    const guide = record({ title: "Chemins de Compostelle", author: "Patrick Huchet" });
    expect(rank({ title: "Compostelle ERVAIS LES CHEMINS DE" }, [guide]).confidence).toBe("unsure");
  });

  it("does not take a word of the title for the publisher", () => {
    const other = record({ title: "Atlas", author: "Glen Baxter", publisher: "le Dernier terrain vague" });
    expect(rank({ title: "LE DERNIER ATLAS" }, [other]).confidence).toBe("unsure");
  });

  it("groups two editions of a numbered book when one record leaves the series out", () => {
    const named = record({ isbn: "9782253087663", title: "Vernon Subutex", series: "Vernon Subutex", volume: 1, author: "Virginie Despentes" });
    const bare = record({ isbn: "9782367620992", title: "Vernon Subutex", volume: 1, author: "Virginie Despentes" });
    expect(rank({ title: "VERNON SUBUTEX DESPENTES", volume: 1 }, [named, bare]).candidates).toHaveLength(1);
  });

  it("represents a novel and its comic by the one whose main author is read", () => {
    const comic = record({ isbn: "9782369814740", title: "Mon traître", author: "Pierre Alary", authors: ["Pierre Alary", "Sorj Chalandon"], year: 2018 });
    const novel = record({ isbn: "9782253126393", title: "Mon traître", author: "Sorj Chalandon", authors: ["Sorj Chalandon"], year: 2009 });
    expect(rank({ title: "MON TRAITRE SORJ CHALANDON" }, [comic, novel]).candidates[0].isbn).toBe(novel.isbn);
  });

  it("is never likely for a collected edition, unless the spine says so", () => {
    const box = record({ title: "Jeremiah intégrale", author: "Hermann", publisher: "Dupuis", collected: true });
    expect(rank({ title: "HERMANN JEREMIAH DUPUIS" }, [box]).confidence).toBe("unsure");
    // With "integrale" on the spine it may be likely (or sure, the strict rules are not relaxed).
    expect(["likely", "sure"]).toContain(rank({ title: "HERMANN JEREMIAH INTEGRALE DUPUIS" }, [box]).confidence);
  });

  it("is never likely for a record that needs a check", () => {
    expect(rank(SPINE, [dupuis()]).confidence).toBe("sure");
    expect(rank(SPINE, [{ ...dupuis(), needsCheck: true }]).confidence).toBe("unsure");
  });

  it("is likely when the first book clearly beats the next different book, but is not sure of a misread spine", () => {
    // "HERMANNSTRIKE" is glued: read loosely, never sure.
    const first = record({ title: "Strike", author: "Hermann", french: true });
    const other = record({ title: "Strike", author: "Someone Else", french: false });
    expect(rank({ title: "HERMANNSTRIKE" }, [first, other]).confidence).toBe("likely");
  });

  it("is unsure when the first book only just beats the next different book, and both fit alike", () => {
    const first = record({ title: "Histoire naturelle", author: "Buffon", year: 1800 });
    const second = record({ title: "Histoire naturelle", author: "Leclerc", year: 1790 });
    expect(rank({ title: "HISTOIRE NATURELLE" }, [first, second]).confidence).toBe("unsure");
  });

  it("is not unsure when the books tie but only the first has its author read on the spine", () => {
    const byAuthor = record({ title: "Histoire naturelle", author: "Buffon" });
    const otherAuthor = record({ title: "Histoire naturelle", author: "Leclerc" });
    const match = rank({ title: "HISTOIRE NATURELLE BUFFON" }, [otherAuthor, byAuthor]);
    expect(match.candidates[0].author).toBe("Buffon");
    expect(match.confidence).not.toBe("unsure");
  });

  it("is unsure of a title whose volume is a series volume without its number", () => {
    const tome = record({ title: "Vagabond", series: "Vagabond", volume: 3, author: "Inoue" });
    expect(rank({ title: "Vagabond Inoue" }, [tome]).confidence).toBe("unsure");
  });

  it("is never likely for a record whose words are not read", () => {
    expect(rank({ title: "Dragon Ball Toriyama" }, [record({ title: "Dragon", author: "Someone" })]).confidence).toBe("unsure");
    expect(isGoodChoice(rank({ title: "Dragon Ball Toriyama" }, [record({ title: "Dragon", author: "Someone" })]))).toBe(false);
  });
});

describe("4. asking the volume of a series", () => {
  const PECAU = "Jean-Pierre Pécau";
  const TITLES = ["Ultima Thulé", "Nuit blanche", "Rouge sang", "Eaux noires", "Cité perdue", "Dernier jour"];
  const volumes = TITLES.map((title, i) => record({ title, series: "Le grand jeu", volume: i + 1, author: PECAU, publisher: "Pika" }));
  const SPINE_GRAND_JEU = { title: "PECAU PIHPOVIC THORN LE GRAND JEU" };

  it("lists every volume of the series, by number, when no number and no own title is read", () => {
    const match = rank(SPINE_GRAND_JEU, volumes);
    expect(match.askVolume).toBe(true);
    expect(match.confidence).toBe("unsure");
    expect(match.candidates.map((candidate) => candidate.volume)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("asks nothing when only one volume of the series is known", () => {
    expect(rank(SPINE_GRAND_JEU, volumes.slice(0, 1)).askVolume).toBeUndefined();
  });

  it("asks nothing when a number read matches a volume", () => {
    expect(rank({ title: "PECAU PIHPOVIC THORN LE GRAND JEU 3" }, volumes).askVolume).toBeUndefined();
  });

  it("asks nothing when an own title is read", () => {
    expect(rank({ title: "PECAU PIHPOVIC THORN ULTIMA THULE LE GRAND JEU" }, volumes).askVolume).toBeUndefined();
  });

  it("prefers the series of the author on the spine, and drops the other books", () => {
    const unrelated = record({ title: "Le grand jeu", author: "Someone Else", publisher: "Other" });
    const match = rank(SPINE_GRAND_JEU, [unrelated, ...volumes]);
    expect(match.askVolume).toBe(true);
    expect(match.candidates.every((candidate) => candidate.series === "Le grand jeu")).toBe(true);
    expect(match.candidates).toHaveLength(6);
  });

  it("lists up to 60 volumes, collected ones last", () => {
    const many = Array.from({ length: 62 }, (_, i) => record({ title: `Tome ${i + 1}`, series: "Le grand jeu", volume: i + 1, author: PECAU }));
    const match = rank(SPINE_GRAND_JEU, [...many, record({ title: "Intégrale", series: "Le grand jeu", author: PECAU, collected: true, volume: 0 })]);
    expect(match.candidates).toHaveLength(60);
    expect(match.candidates[0].volume).toBe(1);
  });
});

describe("5. ranking fixes", () => {
  it("judges the own title of a volume by its own words, not by the words of its series", () => {
    const michel = { series: "Michel Vaillant", author: "Jean Graton" };
    const avant = record({ ...michel, title: "Michel avant Vaillant", volume: 4 });
    const galerien = record({ ...michel, title: "Le galérien", volume: 35 });
    const match = rank({ title: "KM. 357 Graton MICHEL VAILLANT" }, [avant, galerien]);
    expect(match.candidates.map((candidate) => candidate.title)).not.toContain("Michel avant Vaillant");
  });

  it("gives a small bonus to the author read on the spine", () => {
    const spine = { title: "Vagabond Inoue" };
    expect(scoreRecord(spine, record({ title: "Vagabond", author: "Takehiko Inoue" }))).toBeGreaterThan(
      scoreRecord(spine, record({ title: "Vagabond", author: "Someone Else" })) + 0.05
    );
  });

  it("ranks the series of the author read ('ERVAIS') above a book of another author ('Huchet')", () => {
    const spine = { title: "ERVAIS LES CHEMINS DE Compostelle" };
    const servais = record({ title: "Les chemins de Compostelle", author: "Jean-Claude Servais" });
    const huchet = record({ title: "Chemins de Compostelle", author: "Patrick Huchet" });
    expect(scoreRecord(spine, servais)).toBeGreaterThan(scoreRecord(spine, huchet));
    expect(rank(spine, [huchet, servais]).candidates[0].author).toBe("Jean-Claude Servais");
  });

  it("prefers the French edition when both fit, and the foreign one when the spine is in its language", () => {
    const french = record({ title: "Les aventures de Tintin", author: "Hergé", french: true });
    const foreign = record({ title: "Tintin", series: "The Adventures of Tintin", author: "Hergé", french: false });
    expect(rank({ title: "TINTIN LES AVENTURES HERGE" }, [foreign, french]).candidates[0]).toMatchObject({ french: true });
    expect(rank({ title: "THE ADVENTURES OF TINTIN HERGE" }, [french, foreign]).candidates[0]).toMatchObject({ french: false });
  });

  it("keeps a book under the minimum when only one common word is shared and three long words are unexplained", () => {
    const dragon = record({ title: "Dragon", author: "Someone" });
    expect(scoreRecord({ title: "Dragon Quest Akira Toriyama Shonen" }, dragon)).toBeLessThan(MIN_SCORE);
    expect(rank({ title: "Dragon Quest Akira Toriyama Shonen" }, [dragon]).candidates).toHaveLength(0);
    // Two shared words: the same book is still there.
    expect(scoreRecord({ title: "Dragon Quest Akira Toriyama Shonen" }, record({ title: "Dragon Quest", author: "Akira Toriyama" }))).toBeGreaterThan(MIN_SCORE);
  });
});

describe("6. unsure lists, the incomplete pool and isGoodChoice", () => {
  it("keeps at most five different books in an unsure list", () => {
    const books = ["Mons", "Lille", "Gand", "Liège", "Namur", "Bruges", "Ypres"].map((city) => record({ title: "Histoire naturelle", author: city }));
    const match = rank({ title: "HISTOIRE NATURELLE" }, books);
    expect(match.confidence).toBe("unsure");
    expect(match.candidates).toHaveLength(5);
  });

  it("downgrades a sure match of an incomplete pool to likely, not to unsure", () => {
    const pool = [dupuis()];
    expect(rank(SPINE, pool).confidence).toBe("sure");
    expect(fromPool(SPINE, pool, false).confidence).toBe("likely");
    expect(fromPool(SPINE, pool, true).confidence).toBe("sure");
  });

  it("is a good choice when likely, and when the score is sure", () => {
    expect(isGoodChoice({ confidence: "likely", candidates: [{ ...dupuis(), score: 0.6 }] })).toBe(true);
    expect(isGoodChoice({ confidence: "unsure", candidates: [{ ...dupuis(), score: 0.5 }] })).toBe(false);
    expect(isGoodChoice({ confidence: "unsure", candidates: [{ ...dupuis(), score: 0.9 }] })).toBe(true);
  });
});

describe("7. a spine where only the author is read", () => {
  const monograph = record({ title: "Enki Bilal", author: "Enki Bilal", publisher: "Casterman" });

  it("does not select the book titled by the name of its author", () => {
    const match = rank({ title: "casterman ENKI BILAL 1" }, [monograph]);
    expect(match.confidence).toBe("unsure");
    expect(isGoodChoice(match)).toBe(false);
  });

  it("does not select a book titled by the name of another author of the answers", () => {
    const books = [record({ title: "Malte", author: "Hans Lajta", publisher: "Marcus" }), record({ title: "Garden of love", author: "Marcus Malte" })];
    expect(rank({ title: "MARCUS MALTE Ams" }, books).confidence).toBe("unsure");
  });

  it("puts a book of the author whose title is read before the book about the author", () => {
    const match = rank({ title: "ENKI BILAL Bug" }, [monograph, record({ title: "Bug", author: "Enki Bilal", publisher: "Casterman" })]);
    expect(match.candidates[0].title).toBe("Bug");
    expect(match.confidence).not.toBe("unsure");
  });

  it("still selects a biography when its own author is on the spine", () => {
    const books = [record({ title: "Frida Kahlo", author: "Rauda Jamis", publisher: "Actes Sud" }), record({ title: "Journal", author: "Frida Kahlo" })];
    const match = rank({ title: "Frida Kahlo Rauda Jamis" }, books);
    expect(match.candidates[0].title).toBe("Frida Kahlo");
    expect(match.confidence).not.toBe("unsure");
  });
});

describe("5. a one-word title beside a word nothing explains", () => {
  const perche = () => record({ title: "Le Perche", author: "Jean-Léo Dugast", publisher: "Amis du Perche", year: 2004 });

  it("is not sure of 'Le Perche' when the spine reads 'CAnt de perche': 'cant' is another word", () => {
    const match = rank({ title: "CAnt de perche" }, [perche()]);
    expect(match.candidates[0].title).toBe("Le Perche");
    expect(match.confidence).toBe("unsure");
  });

  it("keeps a confirmed match good: the author read beside the title, or the series of a volume", () => {
    expect(rank({ title: "PEREC LE PERCHE CANT" }, [perche()]).confidence).not.toBe("sure");
    expect(rank({ title: "DUGAST LE PERCHE" }, [perche()]).confidence).toBe("sure");
    const tintin = record({ isbn: "9782800118543", title: "Les aventures de Tintin" });
    const album = record({ title: "Tintin et les Picaros", series: "Les aventures de Tintin", volume: 23, author: "Hergé" });
    expect(rank({ title: "NERRE LES AVENTURES DE TINTIN TINTIN ET LES PICAROS" }, [tintin, album]).confidence).toBe("likely");
  });
});

describe("6. large print editions come last, like the book clubs", () => {
  const LABYRINTHES = { title: "Labyrinthes", author: "Franck Thilliez", french: true, year: 2023 };
  const LIBRA = record({ ...LABYRINTHES, publisher: "Éditions Libra diffusio" });
  const POCKET = record({ ...LABYRINTHES, publisher: "Pocket" });
  const FLEUVE = record({ ...LABYRINTHES, publisher: "Fleuve éditions", year: 2022 });

  it("puts Pocket before a large print publisher of the same year, whatever the order of the answers", () => {
    expect(rank({ title: "LABYRINTHES FRANK THILLIEZ" }, [LIBRA, POCKET]).candidates[0].publisher).toBe("Pocket");
    expect(rank({ title: "LABYRINTHES FRANK THILLIEZ" }, [POCKET, LIBRA]).candidates[0].publisher).toBe("Pocket");
  });

  it("lists the large print edition last, after a newer and an older edition", () => {
    const match = rank({ title: "LABYRINTHES FRANK THILLIEZ" }, [LIBRA, FLEUVE, POCKET]);
    expect(match.candidates[0].publisher).toBe("Pocket");
    expect(match.candidates[0].editions?.map((edition) => edition.publisher)).toEqual(["Fleuve éditions", "Éditions Libra diffusio"]);
  });

  it("still takes the large print edition when the spine names its publisher", () => {
    expect(rank({ title: "LABYRINTHES FRANK THILLIEZ LIBRA DIFFUSIO" }, [LIBRA, POCKET]).candidates[0].publisher).toBe("Éditions Libra diffusio");
  });
});

describe("7. the surnames printed on the spine confirm the book, and ties go to the widespread book", () => {
  it("keeps 'FIDJI CANO GOUX PINCHUK' selected: 'Cano' is the surname of the author, the spine prints surnames only", () => {
    const fidji = record({ title: "Fidji", author: "Jean-Luc Cano", publisher: "Delcourt", year: 2024 });
    const match = rank({ title: "FIDJI CANO GOUX PINCHUK" }, [fidji]);
    expect(match.candidates[0].title).toBe("Fidji");
    expect(isGoodChoice(match)).toBe(true);
  });

  it("still lists 'CAnt de perche' unselected: no author of 'Le Perche' is read", () => {
    const perche = record({ title: "Le Perche", author: "Jean-Léo Dugast", publisher: "Amis du Perche", year: 2004 });
    expect(rank({ title: "CAnt de perche" }, [perche]).confidence).toBe("unsure");
  });

  it("puts first, among books that score the same, the one with the most editions, then the newest", () => {
    const spine: DetectedSpine = { title: "LABYRINTHES" };
    const alone = record({ title: "Labyrinthes", author: "Jeff Saward", year: 2010, french: true });
    const newest = record({ title: "Labyrinthes", author: "Claude Lefèvre", year: 2015, french: true });
    const widespread = [
      record({ title: "Labyrinthes", author: "Franck Thilliez", year: 2022, french: true, publisher: "Pocket" }),
      record({ title: "Labyrinthes", author: "Franck Thilliez", year: 2023, french: true, publisher: "Fleuve" }),
      record({ title: "Labyrinthes", author: "Franck Thilliez", year: 2023, french: true, publisher: "Libra" }),
    ];
    const books = groupEditions(spine, [alone, newest, ...widespread].map((candidate) => ({ ...candidate, score: 1 })));
    expect(books.map((book) => book.author)).toEqual(["Franck Thilliez", "Claude Lefèvre", "Jeff Saward"]);
    expect(books[0].editions).toHaveLength(2);
  });
});

describe("8. the subtitle read on the spine tells the edition; a title that many books carry is a question", () => {
  it("'NATATION ... CE RÉVE D'OR' is 'Natation française : ce rêve d'or', not the book of the same words in its title", () => {
    const spine: DetectedSpine = { title: "NATATION Avec Leon Marchand CE RÉVE D'OR" };
    const alizon = record({ title: "Je fais de la natation avec Léon Marchand", author: "Myriam Alizon", publisher: "Milan", year: 2024 });
    const natation = record({
      title: "Natation française",
      author: "Léon Marchand",
      publisher: "Le cherche midi",
      year: 2025,
      extra: "ce rêve d'or avec les contributions de Léon Marchand et Florent Manaudou",
    });
    expect(rank(spine, [alizon, natation]).candidates[0].title).toBe("Natation française");
  });

  it("the subtitle counts for nothing when the title is read well: the series and the subtitle of 'Cuisine asiatique' do not decide", () => {
    const spine: DetectedSpine = { title: "Le grand livre de la cuisine ASIATIQUE" };
    const marabout = record({ title: "Cuisine asiatique", series: "Le grand livre Marabout", publisher: "Marabout", extra: "500 recettes inratables Le grand livre Marabout" });
    expect(subtitleBonus(spine, marabout)).toBe(0);
  });

  it("'Compostelle CHEMINS DE': the guide that shares the title of several books is a question, not likely", () => {
    const spine: DetectedSpine = { title: "Compostelle CHEMINS DE" };
    const guide = record({ isbn: "9782737361371", title: "Chemins de Compostelle", author: "Patrick Huchet", publisher: "Ouest-France", year: 2013 });
    const others = [
      record({ isbn: "9782737338465", title: "Sur les chemins de Compostelle", author: "Da hai Ji", publisher: "Ouest-France", year: 2005 }),
      record({ isbn: "9782737329760", title: "Merveilles des chemins de Compostelle", author: "Patrick Huchet", publisher: "Ouest-France", year: 2003 }),
    ];
    expect(rank(spine, [guide, ...others]).confidence).toBe("unsure");
  });

  it("a title that only one book carries stays likely on its two distinctive words", () => {
    const spine: DetectedSpine = { title: "SOUS LES VENTS DE NEPTUNE" };
    const vargas = record({ isbn: "9782210762657", title: "Sous les vents de Neptune", author: "Fred Vargas", publisher: "Magnard", year: 2019 });
    expect(rank(spine, [vargas]).confidence).toBe("likely");
  });
});

describe("9. an author read in full, and no word of the title: a question, the closest books first", () => {
  const spine: DetectedSpine = { title: "fole Akira Mizubayashi Suke ianondlable" };
  const suite = record({ title: "Suite inoubliable", author: "Akira Mizubayashi", publisher: "Gallimard", year: 2016 });
  const forest = record({ title: "La forêt de flammes et d'ombres", author: "Akira Mizubayashi", publisher: "Gallimard", year: 2018 });
  const queen = record({ title: "Reine de coeur", author: "Akira Mizubayashi", publisher: "Gallimard", year: 2010 });

  it("proposes the book whose title is misread the closest to the rest of the spine, first", () => {
    const match = rank(spine, [forest, queen, suite]);
    expect(match.candidates[0].title).toBe("Suite inoubliable");
    expect(match.confidence).toBe("unsure");
  });

  it("never selects such a book by itself: alone, it is a question too", () => {
    const match = rank(spine, [suite]);
    expect(match.candidates[0].title).toBe("Suite inoubliable");
    expect(match.confidence).toBe("unsure");
    expect(isGoodChoice(match)).toBe(false);
  });

  it("does not let the books of the author push a book whose title is read aside", () => {
    const michel = record({ title: "Michel Vaillant", series: "Michel Vaillant", volume: 16, author: "Jean Graton", publisher: "Dupuis", year: 1990 });
    const avant = record({ title: "Michel avant Vaillant", series: "Michel Vaillant", volume: 4, author: "Jean Graton", publisher: "Dupuis", year: 1980 });
    const match = rank({ title: "Jean Graton MICHEL VAILLANT 16" }, [avant, michel]);
    expect(match.candidates[0].volume).toBe(16);
    expect(match.confidence).not.toBe("unsure");
  });
});

describe("10. the books of an author named on the spine, the closest to the rest of the spine first", () => {
  it("lists them as a question, the book whose title is misread the closest to the rest first", () => {
    const spine: DetectedSpine = { title: "Batrick Suskind Le Rartum" };
    const perfume = record({ title: "Le parfum", author: "Patrick Süskind", publisher: "Fayard", year: 1986 });
    const other = record({ title: "Le pigeon", author: "Patrick Süskind", publisher: "Fayard", year: 1987 });
    const books = booksBy(spine, ["patrick", "suskind"], [other, perfume]);
    expect(books.map((book) => book.title)).toEqual(["Le parfum", "Le pigeon"]);
    expect(books.every((book) => book.score < MIN_SCORE + 0.2)).toBe(true);
  });
});
