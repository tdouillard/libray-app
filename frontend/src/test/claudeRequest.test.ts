import { describe, expect, it } from "vitest";
import {
  AI_MODELS,
  CLAUDE_URL,
  CLAUDE_VERSION,
  booksFromAnswer,
  cleanBooks,
  shelfRequest,
} from "../../../supabase/functions/library-read-shelf/claude.ts";

const IMAGE = "/9j/4AAQSkZJRg==";

const book = {
  title: "Astérix le Gaulois",
  series: "Astérix",
  volume: 1,
  author: "René Goscinny",
  publisher: "Hachette",
  box: [10, 20, 50, 200],
};

const answerWith = (text: string) => ({ stop_reason: "end_turn", content: [{ type: "text", text }] });

describe("claude.ts: the request", () => {
  it("exposes the endpoint and the API version", () => {
    expect(CLAUDE_URL).toBe("https://api.anthropic.com/v1/messages");
    expect(CLAUDE_VERSION).toBe("2026-10-21");
  });

  it("maps the two model names to their ids", () => {
    expect(AI_MODELS).toEqual({ haiku: "claude-haiku-5-5", sonnet: "claude-sonnet-5-6" });
  });

  it("sends the photo as a base64 JPEG, then the prompt, with the chosen model", () => {
    const request = shelfRequest(IMAGE, "haiku");
    expect(request.model).toBe("claude-haiku-5-5");
    expect(shelfRequest(IMAGE, "sonnet").model).toBe("claude-sonnet-5-6");
    expect(request.messages).toHaveLength(1);
    const [image, prompt] = request.messages[0].content;
    expect(request.messages[0].role).toBe("user");
    expect(image).toEqual({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: IMAGE } });
    expect(prompt.type).toBe("text");
    expect((prompt as { text: string }).text).toContain("book spines");
  });

  it("asks for JSON that matches the schema, with a low effort and a token limit", () => {
    const request = shelfRequest(IMAGE, "haiku");
    expect(request.max_tokens).toBe(16000);
    expect(request.output_config.effort).toBe("low");
    expect(request.output_config.format.type).toBe("json_schema");
    const schema = request.output_config.format.schema;
    expect(schema.required).toEqual(["books"]);
    expect(schema.additionalProperties).toBe(false);
    const item = schema.properties.books.items;
    expect(item.required).toEqual(["title", "series", "volume", "author", "publisher", "box"]);
    expect(item.additionalProperties).toBe(false);
  });

  it("does not change between calls", () => {
    expect(shelfRequest(IMAGE, "haiku")).toEqual(shelfRequest(IMAGE, "haiku"));
  });
});

describe("claude.ts: booksFromAnswer", () => {
  it("reads the books from the text block", () => {
    expect(booksFromAnswer(answerWith(JSON.stringify({ books: [book] })))).toEqual([book]);
  });

  it("skips a thinking block that comes before the text block", () => {
    const answer = {
      stop_reason: "end_turn",
      content: [
        { type: "thinking", thinking: "I see three spines" },
        { type: "text", text: JSON.stringify({ books: [book] }) },
      ],
    };
    expect(booksFromAnswer(answer)).toEqual([book]);
  });

  it("returns an empty list when the photo has no books", () => {
    expect(booksFromAnswer(answerWith('{"books":[]}'))).toEqual([]);
  });

  it("throws refused when Claude refuses", () => {
    expect(() => booksFromAnswer({ stop_reason: "refusal", content: [] })).toThrow("refused");
  });

  it("throws too_long when the answer is cut by the token limit", () => {
    expect(() => booksFromAnswer({ stop_reason: "max_tokens", content: [{ type: "text", text: '{"books":[{' }] })).toThrow(
      "too_long",
    );
  });

  it.each([
    ["plain text", "Here are the books"],
    ["a JSON object with no books list", '{"titles":[]}'],
    ["JSON with books that is not a list", '{"books":"Asterix"}'],
    ["an empty text", ""],
  ])("throws bad_answer for %s", (_label, text) => {
    expect(() => booksFromAnswer(answerWith(text))).toThrow("bad_answer");
  });

  it("throws bad_answer when there is no text block", () => {
    expect(() => booksFromAnswer({ stop_reason: "end_turn", content: [{ type: "thinking", thinking: "x" }] })).toThrow(
      "bad_answer",
    );
  });

  it("throws bad_answer for a missing or null answer", () => {
    expect(() => booksFromAnswer(null)).toThrow("bad_answer");
    expect(() => booksFromAnswer(undefined)).toThrow("bad_answer");
  });
});

describe("claude.ts: cleanBooks", () => {
  it("throws bad_answer when the value is not a list", () => {
    expect(() => cleanBooks(undefined)).toThrow("bad_answer");
    expect(() => cleanBooks({ books: [] })).toThrow("bad_answer");
    expect(() => cleanBooks("books")).toThrow("bad_answer");
  });

  it("keeps at most 150 books", () => {
    const many = Array.from({ length: 200 }, () => ({ title: "T" }));
    expect(cleanBooks(many)).toHaveLength(150);
  });

  it("trims the text, collapses spaces and keeps at most 200 characters", () => {
    const [clean] = cleanBooks([{ title: "  Le\n  \t petit   prince ", series: "x".repeat(300) }]);
    expect(clean.title).toBe("Le petit prince");
    expect(clean.series).toHaveLength(200);
  });

  it("turns a non-text field into an empty string", () => {
    const [clean] = cleanBooks([{ title: 42, series: null, author: ["A"], publisher: {} }]);
    expect(clean).toMatchObject({ title: "", series: "", author: "", publisher: "" });
  });

  it.each([
    ["a fraction", 1.5],
    ["a negative number", -1],
    ["a number over 999", 1000],
    ["a string", "3"],
    ["null", null],
  ])("sets the volume to null for %s", (_label, volume) => {
    expect(cleanBooks([{ title: "T", volume }])[0].volume).toBeNull();
  });

  it("keeps a whole volume from 0 to 999", () => {
    expect(cleanBooks([{ volume: 0 }])[0].volume).toBe(0);
    expect(cleanBooks([{ volume: 999 }])[0].volume).toBe(999);
  });

  it.each([
    ["the wrong length", [1, 2, 3]],
    ["a value that is not a number", [1, 2, "3", 4]],
    ["an infinite value", [1, 2, Infinity, 4]],
    ["a box that goes backwards", [50, 20, 10, 200]],
    ["a box with no height", [10, 20, 50, 20]],
    ["not a list", "10,20,50,200"],
  ])("sets the box to null for %s", (_label, box) => {
    expect(cleanBooks([{ title: "T", box }])[0].box).toBeNull();
  });

  it("keeps a valid box as it is", () => {
    expect(cleanBooks([{ box: [1.5, 2, 30, 40] }])[0].box).toEqual([1.5, 2, 30, 40]);
  });

  it("gives an empty book when the entry is null", () => {
    expect(cleanBooks([null])).toEqual([{ title: "", series: "", volume: null, author: "", publisher: "", box: null }]);
  });
});
