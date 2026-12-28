import { describe, expect, it } from "vitest";
import { checkDefinition, usesKey } from "./definition";
import { readAnswer } from "./readAnswer";
import { SOURCE_TEMPLATES } from "./templates";
import type { SourceOperation } from "./types";

/*
 * The answers below are trimmed copies of what the services sent when checked in 2026 (DNB, comics.org, Kitsu and the
 * manga-news file). Google Books answered with its quota error only, and Hardcover needs a token: no answer to copy.
 */

const DNB_ISBN_ANSWER = `<?xml version="1.0" encoding="UTF-8"?>
<searchRetrieveResponse xmlns="http://www.loc.gov/zing/srw/"><version>1.1</version><numberOfRecords>1</numberOfRecords><records><record><recordSchema>MARC21-xml</recordSchema><recordPacking>xml</recordPacking><recordData><record xmlns="http://www.loc.gov/MARC21/slim" type="Bibliographic"><datafield tag="020" ind1=" " ind2=" "><subfield code="a">9783518189474</subfield><subfield code="c">: circa EUR 8.00 (DE)</subfield></datafield><datafield tag="020" ind1=" " ind2=" "><subfield code="a">3518189476</subfield></datafield><datafield tag="041" ind1=" " ind2=" "><subfield code="a">ger</subfield></datafield><datafield tag="100" ind1="1" ind2=" "><subfield code="a">Kafka, Franz</subfield><subfield code="d">1883-1924</subfield></datafield><datafield tag="245" ind1="1" ind2="0"><subfield code="a">Kafka. Der Verschollene</subfield><subfield code="c">Franz Kafka</subfield></datafield><datafield tag="264" ind1=" " ind2="1"><subfield code="a">Berlin</subfield><subfield code="b">Suhrkamp</subfield><subfield code="c">2028</subfield></datafield></record></recordData><recordPosition>1</recordPosition></record></records></searchRetrieveResponse>`;

const COMICS_SERIES_ANSWER = JSON.stringify({
  count: 38,
  next: null,
  previous: null,
  results: [
    {
      name: "Blacksad",
      country: "fr",
      language: "fr",
      issue_descriptors: [
        "1 - Quelque part entre les ombres",
        "2 - Arctic-Nation",
        "2 - Arctic-Nation [Tirage Limité]",
        "3 - Âme rouge",
        "3 [Tirage de tête]",
        "4 - L'Enfer, le silence",
      ],
      year_began: 2000,
    },
  ],
});

const KITSU_SERIES_ANSWER = JSON.stringify({
  data: [{ id: "20055", type: "manga", attributes: { canonicalTitle: "Naruto Ninden Series", volumeCount: 1 } }],
});

const MANGA_NEWS_SERIES_ANSWER = [
  "site_id,url,title,letter,publisher,volumes,artists,writers,genres,cover_url,first_seen_at,last_seen_at",
  "27632,https://www.manga-news.com/index.php/serie/Cooking-Karine,#Cooking Karine,#,nobi nobi!,3,Mikayo NAKAE,,Gastronomie|Tranche-de-vie,https://www.manga-news.com/public/images/series/.cooking-karine-1-nobi_medium.webp,2026-07-24T23:03:24,2026-08-04T07:49:42",
  "32739,https://www.manga-news.com/index.php/serie/DRCL-midnight-children,#DRCL midnight children,#,Ki-oon,6,Shinichi SAKAMOTO,,Suspense|Fantastique,https://www.manga-news.com/public/images/series/.DRCL_midnight_children_ki-oon_medium.webp,2026-07-24T23:03:24,2026-08-04T07:49:42",
].join("\n");

const templateOperation = (id: string, capability: "isbn" | "search" | "series"): SourceOperation => {
  const template = SOURCE_TEMPLATES.find((entry) => entry.id === id);
  const operation = template?.definition.operations[capability];
  if (!operation) throw new Error(`no ${capability} in ${id}`);
  return operation;
};

describe("SOURCE_TEMPLATES", () => {
  it("has a unique id for each template, a name and an https website", () => {
    const ids = SOURCE_TEMPLATES.map((template) => template.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const template of SOURCE_TEMPLATES) {
      expect(template.name).not.toBe("");
      expect(template.website).toMatch(/^https:\/\//);
    }
  });

  it("has a definition that passes checkDefinition", () => {
    for (const template of SOURCE_TEMPLATES) {
      expect(checkDefinition(template.definition), template.id).toHaveProperty("definition");
    }
  });

  it("asks for a key only where the definition sends one, and gives its page", () => {
    for (const template of SOURCE_TEMPLATES) {
      const needsKey = ["google-books", "hardcover"].includes(template.id);
      expect(usesKey(template.definition), template.id).toBe(needsKey);
      expect(template.keyUrl !== undefined, template.id).toBe(needsKey);
    }
  });

  it("has no daily limit for the browser catalogues, and a limit for the server ones", () => {
    for (const template of SOURCE_TEMPLATES) {
      expect(template.dailyLimit === null, template.id).toBe(template.definition.transport === "browser");
    }
  });
});

describe("the templates read the answers the services send", () => {
  it("reads the DNB record of an ISBN", () => {
    const [record] = readAnswer(DNB_ISBN_ANSWER, "xml", templateOperation("dnb", "isbn"), "isbn", "9783518189474");
    expect(record).toMatchObject({
      isbn: "9783518189474",
      title: "Kafka. Der Verschollene",
      authors: ["Franz Kafka"],
      publisher: "Suhrkamp",
      year: 2028,
      language: "ger",
    });
  });

  it("finds a Google Books volume that only has an ISBN-10, for its ISBN-13", () => {
    const body = JSON.stringify({
      items: [{ volumeInfo: { title: "Labyrinthes", industryIdentifiers: [{ type: "ISBN_10", identifier: "2012100015" }] } }],
    });
    const [record] = readAnswer(body, "json", templateOperation("google-books", "isbn"), "isbn", "9782012100015");
    expect(record).toMatchObject({ isbn: "9782012100015", title: "Labyrinthes" });
  });

  it("drops the DNB record when the query is another ISBN", () => {
    expect(readAnswer(DNB_ISBN_ANSWER, "xml", templateOperation("dnb", "isbn"), "isbn", "9782070612758")).toEqual([]);
  });

  it("reads the French series of comics.org, its distinct volumes and year", () => {
    const [record] = readAnswer(COMICS_SERIES_ANSWER, "json", templateOperation("grand-comics-database", "series"), "series", "Blacksad");
    expect(record).toEqual({ series: "Blacksad", volumes: 4, year: 2000 });
  });

  it("reads the series of Kitsu with its volume count", () => {
    const [record] = readAnswer(KITSU_SERIES_ANSWER, "json", templateOperation("kitsu", "series"), "series", "Naruto Ninden Series");
    expect(record).toEqual({ series: "Naruto Ninden Series", volumes: 1 });
  });

  it("reads the rows of the manga-news file for a series, by its title", () => {
    const records = readAnswer(MANGA_NEWS_SERIES_ANSWER, "csv", templateOperation("manga-news", "series"), "series", "Cooking Karine");
    expect(records).toEqual([{ series: "#Cooking Karine", volumes: 3 }]);
  });
});
