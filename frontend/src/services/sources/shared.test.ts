import { describe, expect, it } from "vitest";
import { personName, withParams } from "./shared";

describe("withParams", () => {
  it("encodes each value, spaces as %20 (never '+')", () => {
    expect(withParams("https://example.test/api", { search: "sage femme", q: "a~ AND b" })).toBe("https://example.test/api?search=sage%20femme&q=a~%20AND%20b");
  });
});

describe("personName", () => {
  it("reads 'Surname, Forename' as 'Forename Surname'", () => {
    expect(personName("Thilliez, Franck")).toBe("Franck Thilliez");
    expect(personName("Díaz Canales, Juan")).toBe("Juan Díaz Canales");
  });

  it("leaves out the dates and the trailing punctuation of a catalogue name", () => {
    expect(personName("Thilliez, Franck (1973-....)")).toBe("Franck Thilliez");
    expect(personName("Tong Cuong, Valérie (1964-.... ; romancière)")).toBe("Valérie Tong Cuong");
    expect(personName("Gomes, Fernanda,")).toBe("Fernanda Gomes");
  });

  it("keeps a name with no comma as it is, and reads the sorting mark of a name", () => {
    expect(personName("Anna")).toBe("Anna");
    expect(personName("Dongen, Kees <<van>>")).toBe("Kees van Dongen");
  });
});
