import { describe, expect, it } from "vitest";
import { parseBookstorePage } from "./bookstore";
import songesHtml from "./__fixtures__/leslibraires-9782413091851.html?raw";
import phareHtml from "./__fixtures__/leslibraires-9782488807012.html?raw";
import collectorHtml from "./__fixtures__/leslibraires-9782355847240.html?raw";
import notFoundHtml from "./__fixtures__/leslibraires-notfound.html?raw";

const SONGES_ISBN = "9782413091851";
const PHARE_ISBN = "9782488807012";
const COLLECTOR_ISBN = "9782355847240";

/** Minimal product page, for cases the real fixtures do not cover. */
function productPage(body: string, ean = "9782000000000"): string {
  return `<html><body>
    <section itemscope itemtype="https://schema.org/Product https://schema.org/Book">
      <meta itemprop="gtin13" content="${ean}">
      <div class="product-details">${body}</div>
    </section>
  </body></html>`;
}

describe("parseBookstorePage: Les Songes du roi griffu T03", () => {
  const result = parseBookstorePage(songesHtml, SONGES_ISBN);

  it("parses the product", () => {
    expect(result).not.toBeNull();
  });

  it("strips the series link from the h1 and moves the volume out of the title", () => {
    expect(result?.title).toBe("Les Songes du roi griffu - Les Frères ennemis");
    expect(result?.volume).toBe("3");
  });

  it("takes the author links and ignores the summary line and the h2 summary", () => {
    expect(result?.author).toBe("Ines Zulianel, Maïlis Colombié, Drac, Camille Dumaye");
  });

  it("reads publisher, year and url", () => {
    expect(result?.publisher).toBe("Delcourt");
    expect(result?.year).toBe(2026);
    expect(result?.url).toBe(
      "https://www.leslibraires.fr/livre/26327993-les-songes-du-roi-griffu-t03-les-freres-ennemis-ines-zulianel-mailis-colombie-delcourt",
    );
  });

  it("makes the cover an absolute https url", () => {
    expect(result?.cover).toMatch(/^https:\/\/leslibraires\.b-cdn\.net\//);
  });

  it("keeps the breadcrumb categories without Accueil/Livres, max 4", () => {
    expect(result?.tags).toEqual([
      "BD, Comics & Manga",
      "Bandes dessinées",
      "Bandes dessinées de genre",
      "Fantasy",
    ]);
  });

  it("keeps the description with paragraph breaks", () => {
    expect(result?.description?.startsWith("Ce récit de fantasy")).toBe(true);
    expect(result?.description).toContain("\n");
    expect(result?.description).not.toMatch(/\s{2,}/);
  });
});

describe("parseBookstorePage: Le Phare", () => {
  const result = parseBookstorePage(phareHtml, PHARE_ISBN);

  it("parses title, author and publisher", () => {
    expect(result?.title).toBe("Le Phare");
    expect(result?.volume).toBeUndefined();
    // No author links on this page: falls back to the h2 line.
    expect(result?.author).toBe("Tynion Iv/Lehman");
    // The page's own <td> text is upper case; kept as published.
    expect(result?.publisher).toBe("ASTROLABE");
    expect(result?.year).toBe(2026);
  });

  it("reads the tags and url", () => {
    expect(result?.tags).toEqual(["BD, Comics & Manga", "Bandes dessinées", "Bandes dessinées de genre"]);
    expect(result?.url).toBe("https://www.leslibraires.fr/livre/26623351-le-phare-tynion-iv-lehman-astrolabe");
  });
});

describe("parseBookstorePage: Le livre sans nom -collector-", () => {
  const result = parseBookstorePage(collectorHtml, COLLECTOR_ISBN);

  it("normalises the -collector- label to (collector)", () => {
    expect(result?.title).toBe("Le livre sans nom (collector)");
    expect(result?.volume).toBeUndefined();
  });

  it("uses the author, not the translator link", () => {
    expect(result?.author).toBe("Bourbon Kid (Anonyme)");
    expect(result?.author).not.toContain("Diniz");
  });

  it("reads publisher, year and tags", () => {
    expect(result?.publisher).toBe("Sonatine éditions");
    expect(result?.year).toBe(2018);
    expect(result?.tags).toEqual(["Policier & Thriller", "Thriller"]);
  });
});

describe("parseBookstorePage: rejections", () => {
  it("returns null for a search results page with no product", () => {
    expect(parseBookstorePage(notFoundHtml, "9791094723647")).toBeNull();
  });

  it("returns null when the page EAN is a different book", () => {
    expect(parseBookstorePage(songesHtml, PHARE_ISBN)).toBeNull();
  });

  it("returns null for an empty isbn", () => {
    expect(parseBookstorePage(songesHtml, "")).toBeNull();
  });

  it("returns null when the page has no EAN to verify against", () => {
    const html = productPage("<h1 itemprop=\"name\">Sans EAN</h1>").replace(
      /<meta itemprop="gtin13"[^>]*>/,
      "",
    );
    expect(parseBookstorePage(html, "9782000000000")).toBeNull();
  });

  it("accepts an isbn written with hyphens", () => {
    expect(parseBookstorePage(songesHtml, "978-2-413-09185-1")).not.toBeNull();
  });
});

describe("parseBookstorePage: small cases", () => {
  it("reads Tome and Vol. volume markers", () => {
    const tome = parseBookstorePage(productPage('<h1 itemprop="name">Foo Tome 12</h1>'), "9782000000000");
    expect(tome?.title).toBe("Foo");
    expect(tome?.volume).toBe("12");

    const vol = parseBookstorePage(productPage('<h1 itemprop="name">Bar Vol. 3</h1>'), "9782000000000");
    expect(vol?.title).toBe("Bar");
    expect(vol?.volume).toBe("3");
  });

  it("does not treat a plain title word as a volume marker", () => {
    const result = parseBookstorePage(productPage('<h1 itemprop="name">Tiny Tales</h1>'), "9782000000000");
    expect(result?.title).toBe("Tiny Tales");
    expect(result?.volume).toBeUndefined();
  });

  it("turns <br> into line breaks in the description", () => {
    const html = productPage(
      '<h1 itemprop="name">Titre</h1><p itemprop="description">Un premier.<br><br>Un second.</p>',
    );
    expect(parseBookstorePage(html, "9782000000000")?.description).toBe("Un premier.\nUn second.");
  });

  it("returns null for a page whose h1 is empty", () => {
    expect(parseBookstorePage(productPage('<h1 itemprop="name">  </h1>'), "9782000000000")).toBeNull();
  });
});
