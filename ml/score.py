#!/usr/bin/env python3
"""Score shelf-spine readers against truth.csv.

    score.py [READER ...] [--details]

Readers default to the folders in out/. Prints one table per photo and a
total (readers side by side) and writes out/score.json.
"""
import argparse
import csv
import json
import re
import sys
import unicodedata
from pathlib import Path

HERE = Path(__file__).resolve().parent
TRUTH = HERE / "truth.csv"
OUT = HERE / "out"

# Articles and short prepositions, ignored in titles unless nothing else is left.
STOP_WORDS = set("""
le la les un une des du de d l au aux a et en
the an of in on at to for and
der die das den dem ein eine einer und im zu von am
o os as um uma uns umas do da dos das em no na nos nas e por para
""".split())

RIGHT, MIN_FIT, VOLUME_BONUS = 0.75, 0.3, 0.5
ROWS = [
    ("truth", "truth spines"),
    ("predicted", "predicted spines"),
    ("titles_right", "titles right"),
    ("titles_perfect", "titles perfect"),
    ("truth_with_volume", "truth with volume"),
    ("volumes_right", "volumes right"),
    ("wrong_volumes", "wrong volumes"),
    ("unmatched", "unmatched predictions"),
    ("seconds", "seconds"),
    ("flag", "flag"),
]


def normalise(text):
    """Lower-case a-z0-9 words with accents and ligatures folded."""
    plain = "".join(c for c in unicodedata.normalize("NFD", text or "")
                    if not unicodedata.combining(c))
    return re.findall(r"[a-z0-9]+", plain.replace("œ", "oe").replace("Œ", "oe").lower())


def levenshtein(a, b):
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
        prev = cur
    return prev[-1]


def similar(a, b):
    return 1 - levenshtein(a, b) / max(len(a), len(b))


def title_fit(truth_title, spine):
    """Share of the truth title's letters found in the spine's text, from 0 to 1."""
    predicted = normalise(" ".join([*(spine.get("lines") or []), spine.get("title") or ""]))
    joined = "".join(predicted)
    words = normalise(truth_title)
    considered = [w for w in words if w not in STOP_WORDS] or words

    def found(w):
        if w in predicted:
            return True
        return len(w) >= 4 and (w in joined or any(similar(w, p) >= 0.75 for p in predicted))

    total = sum(len(w) for w in considered)
    if not total:
        return 0.0
    return sum(len(w) for w in considered if found(w)) / total


def volume_key(value):
    text = "" if value is None else str(value).strip()
    if text.isdigit():
        return str(int(text))
    return text or None


def with_volume(spine, truth_volume):
    """The spine's volume. Without one the app tries every 1-3 digit number of the title: the right one if there."""
    if volume_key(spine.get("volume")) is not None:
        return volume_key(spine["volume"])
    numbers = [str(int(w)) for w in normalise(spine.get("title")) if re.fullmatch(r"\d{1,3}", w)]
    return truth_volume if truth_volume in numbers else (numbers or [None])[0]


def align(truth_rows, spines):
    """Order-preserving one-to-one pairing that maximises the total score.

    Returns [(truth index, spine index, title fit)], left to right.
    """
    fits = [[title_fit(t["title"], s) for s in spines] for t in truth_rows]
    tvols = [volume_key(t["volume"]) for t in truth_rows]

    def weight(i, j):
        if fits[i][j] < MIN_FIT:
            return None
        same = tvols[i] is not None and tvols[i] == with_volume(spines[j], tvols[i])
        return fits[i][j] + (VOLUME_BONUS if same else 0)

    n, m = len(truth_rows), len(spines)
    best = [[0.0] * (m + 1) for _ in range(n + 1)]
    for i in range(1, n + 1):
        for j in range(1, m + 1):
            best[i][j] = max(best[i - 1][j], best[i][j - 1])
            w = weight(i - 1, j - 1)
            if w is not None:
                best[i][j] = max(best[i][j], best[i - 1][j - 1] + w)

    pairs = []
    i, j = n, m
    while i and j:
        w = weight(i - 1, j - 1)
        if w is not None and best[i][j] == best[i - 1][j - 1] + w:
            pairs.append((i - 1, j - 1, fits[i - 1][j - 1]))
            i, j = i - 1, j - 1
        elif best[i][j] == best[i - 1][j]:
            i -= 1
        else:
            j -= 1
    return pairs[::-1]


def score_photo(truth_rows, spines):
    """Return (counts, [(truth row, paired spine or None, fit)])."""
    pairs = align(truth_rows, spines)
    paired = {i: (j, fit) for i, j, fit in pairs}
    counts = dict.fromkeys(["titles_right", "titles_perfect", "truth_with_volume",
                            "volumes_right", "wrong_volumes"], 0)
    details = []
    for i, row in enumerate(truth_rows):
        j, fit = paired.get(i, (None, 0.0))
        spine = spines[j] if j is not None else None
        details.append((row, spine, fit))
        tv = volume_key(row["volume"])
        pv = with_volume(spine, tv) if spine else None
        counts["titles_right"] += fit >= RIGHT
        counts["titles_perfect"] += fit >= 1
        counts["truth_with_volume"] += tv is not None
        counts["volumes_right"] += spine is not None and tv is not None and pv == tv
        counts["wrong_volumes"] += spine is not None and pv is not None and pv != tv
    counts = {"truth": len(truth_rows), "predicted": len(spines), **counts,
              "unmatched": len(spines) - len(pairs)}
    return counts, details


def load(reader, stem):
    """Return (spines, seconds, flag) for one reader and photo."""
    path = OUT / reader / f"{stem}.json"
    if not path.is_file():
        return [], 0.0, "missing"
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except ValueError:
        return [], 0.0, "bad json"
    if data.get("error"):
        return [], 0.0, f"error: {data['error']}"
    return data.get("spines") or [], (data.get("ms") or 0) / 1000, None


def load_truth():
    if not TRUTH.is_file():
        sys.exit(f"{TRUTH} not found")
    photos = {}
    with TRUTH.open(encoding="utf-8", newline="") as f:
        for row in csv.DictReader(f):
            photos.setdefault(row["photo"].strip(), []).append(row)
    for rows in photos.values():
        rows.sort(key=lambda r: int(r["position"]))
    return photos


def score_all(readers):
    """Return (results, details, totals): results[photo][reader] = counts."""
    results, details = {}, {}
    for photo, rows in load_truth().items():
        results[photo], details[photo] = {}, {}
        for reader in readers:
            spines, seconds, flag = load(reader, Path(photo).stem)
            counts, detail = score_photo(rows, spines)
            counts["seconds"] = round(seconds, 2)
            counts["flag"] = flag
            results[photo][reader] = counts
            details[photo][reader] = detail
    if not results:
        sys.exit("truth.csv has no rows")
    totals = {}
    for reader in readers:
        counts = [results[p][reader] for p in results]
        total = {k: sum(c[k] for c in counts) for k in counts[0] if k != "flag"}
        total["seconds"] = round(total["seconds"], 2)
        flagged = sum(1 for c in counts if c["flag"])
        total["flag"] = f"{flagged} flagged" if flagged else None
        totals[reader] = total
    return results, details, totals


def print_table(title, data, readers):
    width = max(len(label) for _, label in ROWS) + 2
    col = max(14, max(len(r) for r in readers) + 2)
    print(f"\n{title}")
    print(" " * width + "".join(f"{r:>{col}}" for r in readers))
    for key, label in ROWS:
        cells = []
        for r in readers:
            v = data[r][key]
            cells.append("-" if v is None else str(v)[: col - 2])
        print(f"{label:<{width}}" + "".join(f"{c:>{col}}" for c in cells))


def print_details(photo, readers, details):
    print(f"\n{photo}: truth row -> paired prediction per reader")
    for k, (row, _, _) in enumerate(details[readers[0]]):
        print(f"  {row['position']:>3}  {row['title']} [{volume_key(row['volume']) or '-'}]")
        for reader in readers:
            _, spine, fit = details[reader][k]
            if spine is None:
                text = "-"
            else:
                text = (f"{spine.get('title') or ''} [{volume_key(spine.get('volume')) or '-'}]"
                        f"  fit {fit:.2f}")
            print(f"       {reader:<12}{text}")


def main():
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("readers", nargs="*", help="reader folders in out/ (default: all)")
    parser.add_argument("--details", action="store_true",
                        help="list each truth row with its paired prediction per reader")
    args = parser.parse_args()
    if args.readers:
        readers = args.readers
    elif OUT.is_dir():
        readers = sorted(p.name for p in OUT.iterdir() if p.is_dir())
    else:
        readers = []
    if not readers:
        sys.exit(f"no readers: pass one or create {OUT}/<reader>/")

    results, details, totals = score_all(readers)
    for photo, per_reader in results.items():
        truth = per_reader[readers[0]]["truth"]
        print_table(f"{photo} ({truth} truth spines)", per_reader, readers)
        if args.details:
            print_details(photo, readers, details[photo])
    print_table("TOTAL", totals, readers)

    OUT.mkdir(exist_ok=True)
    path = OUT / "score.json"
    path.write_text(json.dumps({"readers": readers, "photos": results, "total": totals},
                               indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"\nwrote {path}")


if __name__ == "__main__":
    main()
