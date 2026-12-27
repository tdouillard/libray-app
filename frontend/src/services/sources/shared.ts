/** What the text sources share: the URL of a request and the names of people as the catalogues write them. */

/** `base` with its parameters, each value encoded (spaces as %20, never "+"). */
export const withParams = (base: string, params: Record<string, string>): string =>
  `${base}?${Object.entries(params)
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join("&")}`;

/** A name as a catalogue writes it, "Thilliez, Franck (1973-....)": read as "Franck Thilliez". A name without a comma stays as it is. */
export function personName(raw: string): string {
  const text = raw
    .replace(/\s*\([^)]*\)\s*$/, "")
    .replace(/<<(.*?)>>/g, "$1")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[\s,.]+$/, "");
  const [surname, ...forenames] = text.split(/\s*,\s*/);
  return forenames.length > 0 ? [...forenames, surname].join(" ") : surname;
}
