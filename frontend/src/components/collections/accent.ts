/**
 * Accent gradients for collections. The class strings are literal so Tailwind's JIT sees them.
 * DesignedCover turns the same values into inline HSL gradients via ACCENT_HUES.
 */
export const ACCENTS: readonly { value: string; label: string }[] = [
  { value: "from-violet-500 to-fuchsia-500", label: "violet" },
  { value: "from-sky-500 to-cyan-500", label: "sky" },
  { value: "from-emerald-500 to-teal-500", label: "emerald" },
  { value: "from-amber-500 to-orange-500", label: "amber" },
  { value: "from-pink-500 to-rose-500", label: "pink" },
  { value: "from-indigo-500 to-blue-500", label: "indigo" },
  { value: "from-red-500 to-orange-500", label: "red" },
  { value: "from-lime-500 to-green-500", label: "lime" },
];

/** Base hues (degrees) of each ACCENTS value: [from, to]. */
export const ACCENT_HUES: Record<string, [number, number]> = {
  "from-violet-500 to-fuchsia-500": [262, 292],
  "from-sky-500 to-cyan-500": [199, 188],
  "from-emerald-500 to-teal-500": [160, 173],
  "from-amber-500 to-orange-500": [38, 25],
  "from-pink-500 to-rose-500": [330, 347],
  "from-indigo-500 to-blue-500": [239, 217],
  "from-red-500 to-orange-500": [0, 25],
  "from-lime-500 to-green-500": [84, 142],
};

/** djb2 string hash, always non-negative. */
export function hashString(text: string): number {
  let hash = 5381;
  for (let i = 0; i < text.length; i++) {
    hash = ((hash << 5) + hash + text.charCodeAt(i)) >>> 0;
  }
  return hash;
}

/** Tailwind gradient classes ("from-x to-y") picked deterministically from a key. */
export function accentForKey(key: string): string {
  return ACCENTS[hashString(key) % ACCENTS.length].value;
}
