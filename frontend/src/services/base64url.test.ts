import { base64url, base64urlDecode, base64urlOfText } from "./base64url";

describe("base64url codec", () => {
  it("encodes with the URL alphabet and no padding", () => {
    expect(base64url(new Uint8Array([251, 255, 191]))).toBe("-_-_");
    expect(base64url(new Uint8Array([1]))).toBe("AQ");
    expect(base64url(new Uint8Array([1, 2]))).toBe("AQI");
    expect(base64urlOfText('{"alg":"HS256"}')).toBe("eyJhbGciOiJIUzI1NiJ9");
  });

  it("decodes what it encodes, and also standard base64 with padding", () => {
    const bytes = new Uint8Array(Array.from({ length: 50 }, (_, i) => (i * 37) & 255));
    expect(base64urlDecode(base64url(bytes))).toEqual(bytes);
    expect(new TextDecoder().decode(base64urlDecode("eyJhIjoiYiJ9"))).toBe('{"a":"b"}');
    expect(new TextDecoder().decode(base64urlDecode("+/8="))).toBe(new TextDecoder().decode(new Uint8Array([251, 255])));
  });

  it("refuses characters outside the alphabet", () => {
    expect(() => base64urlDecode("ab!c")).toThrow();
  });
});
