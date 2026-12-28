import type { Capability, SourceDefinition } from "./types";

/** A ready definition, offered to the administrator when a source is added. Data only: checked by the tests. */
export interface SourceTemplate {
  id: string;
  name: string;
  website: string;
  /** Where the administrator gets the key, when the catalogue needs one. */
  keyUrl?: string;
  /** Requests a day for everybody (server transport); null = no limit. */
  dailyLimit: number | null;
  /** Days an answer is kept (server transport). */
  cacheDays: number;
  /** What the test asks, when the usual examples are not in this catalogue. */
  examples?: Partial<Record<Capability, string>>;
  definition: SourceDefinition;
}

const CACHE_DAYS = 30;
const DNB_SRU = "https://services.dnb.de/sru/dnb?version=1.1&operation=searchRetrieve&maximumRecords=20&recordSchema=MARC21-xml";
const MANGA_NEWS_CSV = "https://www.data.gouv.fr/api/1/datasets/r/964ffe25-8a20-4402-91de-3566ffe66660";
const EDITION_BY_ISBN =
  'query EditionByIsbn($isbn: String!) { editions(where: { isbn_13: { _eq: $isbn } }, limit: 5) { title subtitle isbn_13 release_year publisher { name } image { url } contributions { author { name } } book { slug description } } }';

const HARDCOVER_API = "https://api.hardcover.app/v1/graphql";
/** The search of Hardcover: books or series by words. */
const hardcoverSearch = (type: "Book" | "Series") =>
  JSON.stringify({
    query: `query Find($words: String!) { search(query: $words, query_type: "${type}", per_page: 10, page: 1) { results } }`,
    variables: { words: "{query}" },
  });

const googleBooksFields = {
  // An ISBN-10 only book is read too: the first alternative with a value wins.
  isbn: "volumeInfo.industryIdentifiers[type=ISBN_13].identifier|volumeInfo.industryIdentifiers[type=ISBN_10].identifier",
  title: "volumeInfo.title",
  subtitle: "volumeInfo.subtitle",
  authors: "volumeInfo.authors",
  publisher: "volumeInfo.publisher",
  year: "volumeInfo.publishedDate",
  language: "volumeInfo.language",
  description: "volumeInfo.description",
  cover: "volumeInfo.imageLinks.thumbnail",
  url: "volumeInfo.infoLink",
};

const dnbFields = {
  isbn: "recordData.record.datafield[tag=020].subfield[code=a]",
  title: "recordData.record.datafield[tag=245].subfield[code=a]",
  subtitle: "recordData.record.datafield[tag=245].subfield[code=b]",
  authors: "recordData.record.datafield[tag=100].subfield[code=a]|recordData.record.datafield[tag=700].subfield[code=a]",
  publisher: "recordData.record.datafield[tag=264].subfield[code=b]",
  year: "recordData.record.datafield[tag=264].subfield[code=c]",
  language: "recordData.record.datafield[tag=041].subfield[code=a]",
};

export const SOURCE_TEMPLATES: SourceTemplate[] = [
  {
    id: "google-books",
    name: "Google Books",
    website: "https://books.google.com",
    keyUrl: "https://console.cloud.google.com/apis/credentials",
    dailyLimit: 900,
    cacheDays: CACHE_DAYS,
    definition: {
      transport: "server",
      format: "json",
      headers: {},
      operations: {
        isbn: {
          method: "GET",
          url: "https://www.googleapis.com/books/v1/volumes?q=isbn:{query}&key={key}",
          items: "items",
          fields: googleBooksFields,
        },
        search: {
          method: "GET",
          url: "https://www.googleapis.com/books/v1/volumes?q={query}&maxResults=20&key={key}",
          items: "items",
          fields: googleBooksFields,
        },
      },
    },
  },
  {
    id: "hardcover",
    name: "Hardcover",
    website: "https://hardcover.app",
    keyUrl: "https://hardcover.app/account/api",
    dailyLimit: 4000,
    cacheDays: CACHE_DAYS,
    definition: {
      transport: "server",
      format: "json",
      headers: { authorization: "Bearer {key}" },
      operations: {
        isbn: {
          method: "POST",
          url: HARDCOVER_API,
          body: `{"query":"${EDITION_BY_ISBN}","variables":{"isbn":"{query}"}}`,
          items: "data.editions",
          fields: {
            isbn: "isbn_13",
            title: "title",
            subtitle: "subtitle",
            year: "release_year",
            publisher: "publisher.name",
            cover: "image.url",
            authors: "contributions.author.name",
            description: "book.description",
          },
        },
        search: {
          method: "POST",
          url: HARDCOVER_API,
          body: hardcoverSearch("Book"),
          items: "data.search.results.hits",
          fields: {
            isbn: "document.isbns",
            title: "document.title",
            subtitle: "document.subtitle",
            series: "document.series_names",
            volume: "document.featured_series_position",
            authors: "document.author_names",
            year: "document.release_year|document.release_date",
          },
        },
        series: {
          method: "POST",
          url: HARDCOVER_API,
          body: hardcoverSearch("Series"),
          items: "data.search.results.hits",
          // The numbered volumes, without the box sets and the specials.
          fields: { series: "document.name", volumes: "document.primary_books_count" },
        },
      },
    },
  },
  {
    id: "grand-comics-database",
    name: "Grand Comics Database",
    website: "https://www.comics.org",
    dailyLimit: 200,
    cacheDays: CACHE_DAYS,
    definition: {
      // No key: the site allows about 30 requests an hour without an account.
      transport: "server",
      format: "json",
      headers: {},
      operations: {
        series: {
          method: "GET",
          url: "https://www.comics.org/api/series/name/{query}/?format=json",
          items: "results",
          where: { language: "fr" },
          fields: { series: "name", volumes: "issue_descriptors", year: "year_began" },
        },
      },
    },
  },
  {
    id: "dnb",
    name: "Deutsche Nationalbibliothek",
    website: "https://www.dnb.de",
    examples: { isbn: "9783833310195", search: "Kafka Verwandlung" },
    dailyLimit: null,
    cacheDays: CACHE_DAYS,
    definition: {
      transport: "browser",
      format: "xml",
      headers: {},
      operations: {
        isbn: {
          method: "GET",
          url: `${DNB_SRU}&query=isbn%3D{query}`,
          items: "searchRetrieveResponse.records.record",
          fields: dnbFields,
        },
        search: {
          method: "GET",
          url: `${DNB_SRU}&query={query}`,
          items: "searchRetrieveResponse.records.record",
          fields: dnbFields,
        },
      },
    },
  },
  {
    id: "manga-news",
    name: "Manga-news",
    website: "https://www.manga-news.com",
    examples: { series: "One Piece" },
    dailyLimit: null,
    cacheDays: CACHE_DAYS,
    definition: {
      transport: "browser",
      format: "csv",
      headers: {},
      operations: {
        series: {
          method: "GET",
          url: MANGA_NEWS_CSV,
          items: "",
          fields: { series: "title", volumes: "volumes" },
        },
      },
    },
  },
  {
    id: "kitsu",
    name: "Kitsu",
    website: "https://kitsu.app",
    examples: { series: "Monster" },
    dailyLimit: null,
    cacheDays: CACHE_DAYS,
    definition: {
      transport: "browser",
      format: "json",
      headers: {},
      operations: {
        series: {
          method: "GET",
          url: "https://kitsu.io/api/edge/manga?page%5Blimit%5D=5&filter%5Btext%5D={query}",
          items: "data",
          fields: { series: "attributes.canonicalTitle", volumes: "attributes.volumeCount" },
        },
      },
    },
  },
];
