import { describe, expect, it } from "vitest";
import { TEXT_SOURCES } from "./index";

describe("TEXT_SOURCES", () => {
  it("lists the text sources in the order they are asked, each with its name", () => {
    expect(TEXT_SOURCES.map((source) => source.name)).toEqual(["Inventaire", "swisscovery"]);
    expect(TEXT_SOURCES.every((source) => typeof source.search === "function")).toBe(true);
  });
});
