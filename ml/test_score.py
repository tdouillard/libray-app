"""Tests for score.py. Run from this folder: .venv/bin/python -m unittest -v test_score"""
import contextlib
import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import score


def spine(title, volume=None, lines=None):
    return {"title": title, "volume": volume, "lines": lines or []}


def truth(title, volume=""):
    return {"title": title, "volume": str(volume) if volume else ""}


class NormaliseTest(unittest.TestCase):
    def test_folds_accents_and_ligatures(self):
        self.assertEqual(score.normalise("Été à Œuvre, Ça"), ["ete", "a", "oeuvre", "ca"])

    def test_drops_punctuation(self):
        self.assertEqual(score.normalise("L'Île-au-trésor!"), ["l", "ile", "au", "tresor"])


class TitleFitTest(unittest.TestCase):
    def test_accents_and_case_ignored(self):
        self.assertEqual(score.title_fit("Les Misérables", spine("LES MISERABLES")), 1.0)

    def test_misread_letter_still_found(self):
        # "asterix" (7 letters) vs "asterlx": similarity 6/7 >= 0.75
        self.assertEqual(score.title_fit("Astérix", spine("Asterlx")), 1.0)

    def test_short_words_need_exact_match(self):
        # "tin" is 3 letters: "tlo" does not count
        self.assertEqual(score.title_fit("Tin", spine("Tlo")), 0.0)

    def test_articles_ignored(self):
        self.assertEqual(score.title_fit("Le Petit Prince", spine("petit prince")), 1.0)

    def test_words_joined_with_spaces_removed(self):
        self.assertEqual(score.title_fit("Bibliotheque", spine("biblio theque")), 1.0)

    def test_lines_count_too(self):
        self.assertEqual(score.title_fit("Tintin", spine("", lines=["Dupont"])), 0.0)
        self.assertEqual(score.title_fit("Tintin", spine("", lines=["Tintin"])), 1.0)

    def test_partial_match_by_letters(self):
        # alpha (5 letters) found, beta (4) not: 5/9
        self.assertAlmostEqual(score.title_fit("Alpha Beta", spine("Alpha")), 5 / 9)

    def test_unrelated_is_zero(self):
        self.assertEqual(score.title_fit("Tintin", spine("Dupont")), 0.0)


class AlignTest(unittest.TestCase):
    def pairs(self, rows, spines):
        return [(i, j) for i, j, _ in score.align(rows, spines)]

    def test_missing_volume_in_middle(self):
        rows = [truth("Tintin", 1), truth("Tintin", 2), truth("Tintin", 3)]
        spines = [spine("Tintin", 1), spine("Tintin", 3)]
        self.assertEqual(self.pairs(rows, spines), [(0, 0), (2, 1)])

    def test_order_is_kept(self):
        rows = [truth("Alpha"), truth("Beta")]
        spines = [spine("Beta"), spine("Alpha")]
        self.assertEqual(self.pairs(rows, spines), [(0, 1)])

    def test_volume_equality_breaks_ties(self):
        rows = [truth("Tintin", 2)]
        spines = [spine("Tintin", 1), spine("Tintin", 2)]
        self.assertEqual(self.pairs(rows, spines), [(0, 1)])

    def test_poor_fit_not_paired(self):
        self.assertEqual(self.pairs([truth("Tintin")], [spine("Dupont")]), [])


class ScorePhotoTest(unittest.TestCase):
    def test_counts_with_missing_volume_and_extra_predictions(self):
        rows = [truth("Tintin", 1), truth("Tintin", 2), truth("Tintin", 3), truth("Asterix")]
        spines = [
            spine("Tintin", 1),
            spine("Tintin", 3),
            spine("Random junk"),
            spine("Asterlx", 5),  # misread title, volume the truth lacks
            spine("Extra"),
        ]
        counts, details = score.score_photo(rows, spines)
        self.assertEqual(counts["truth"], 4)
        self.assertEqual(counts["predicted"], 5)
        self.assertEqual(counts["titles_right"], 3)
        self.assertEqual(counts["titles_perfect"], 3)
        self.assertEqual(counts["truth_with_volume"], 3)
        self.assertEqual(counts["volumes_right"], 2)
        self.assertEqual(counts["wrong_volumes"], 1)
        self.assertEqual(counts["unmatched"], 2)
        self.assertIsNone(details[1][1])

    def test_wrong_volume_cases(self):
        counts, _ = score.score_photo([truth("Tintin", 2)], [spine("Tintin", 3)])
        self.assertEqual((counts["volumes_right"], counts["wrong_volumes"]), (0, 1))
        counts, _ = score.score_photo([truth("Tintin")], [spine("Tintin", 1)])
        self.assertEqual((counts["volumes_right"], counts["wrong_volumes"]), (0, 1))
        counts, _ = score.score_photo([truth("Tintin", 2)], [spine("Tintin")])
        self.assertEqual((counts["volumes_right"], counts["wrong_volumes"]), (0, 0))


class ScoreAllTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.out = self.root / "out"
        self.truth = self.root / "truth.csv"
        self.truth.write_text(
            "photo,position,title,volume,author,publisher\n"
            "shelf.jpg,1,Tintin,1,,\n"
            "shelf.jpg,2,Tintin,2,,\n"
            "shelf.jpg,3,Tintin,3,,\n"
            "gone.jpg,1,Asterix,,,\n"
            "broken.jpg,1,Asterix,,,\n",
            encoding="utf-8",
        )
        self.patches = [mock.patch.object(score, "TRUTH", self.truth),
                        mock.patch.object(score, "OUT", self.out)]
        for p in self.patches:
            p.start()
        self.write("tesseract", "shelf", {"photo": "shelf.jpg", "ms": 1500, "spines": [
            spine("Tintin", 1), spine("Dupont"), spine("Tintin", 3)]})
        self.write("models", "shelf", {"photo": "shelf.jpg", "ms": 500, "spines": [
            spine("Tintin", 1), spine("Tintin", 2), spine("Tintin", 3)]})
        self.write("models", "broken", {"photo": "broken.jpg", "error": "decode failed"})

    def tearDown(self):
        for p in self.patches:
            p.stop()
        self.tmp.cleanup()

    def write(self, reader, stem, data):
        folder = self.out / reader
        folder.mkdir(parents=True, exist_ok=True)
        (folder / f"{stem}.json").write_text(json.dumps(data), encoding="utf-8")

    def test_scores_readers_and_flags(self):
        results, _, totals = score.score_all(["tesseract", "models"])
        shelf = results["shelf.jpg"]
        self.assertEqual(shelf["tesseract"]["volumes_right"], 2)
        self.assertEqual(shelf["tesseract"]["titles_right"], 2)
        self.assertEqual(shelf["tesseract"]["wrong_volumes"], 0)
        self.assertEqual(shelf["tesseract"]["unmatched"], 1)
        self.assertEqual(shelf["tesseract"]["seconds"], 1.5)
        self.assertEqual(shelf["models"]["volumes_right"], 3)
        self.assertIsNone(shelf["models"]["flag"])

        self.assertEqual(results["gone.jpg"]["tesseract"]["flag"], "missing")
        self.assertEqual(results["gone.jpg"]["tesseract"]["predicted"], 0)
        self.assertEqual(results["broken.jpg"]["models"]["flag"], "error: decode failed")
        self.assertEqual(results["broken.jpg"]["models"]["seconds"], 0.0)

        self.assertEqual(totals["models"]["truth"], 5)
        self.assertEqual(totals["models"]["flag"], "2 flagged")
        self.assertEqual(totals["tesseract"]["flag"], "2 flagged")

    def test_missing_reader_folder_is_flagged(self):
        results, _, _ = score.score_all(["nope"])
        self.assertEqual(results["shelf.jpg"]["nope"]["flag"], "missing")

    def test_main_writes_score_json(self):
        with mock.patch("sys.argv", ["score.py", "models", "--details"]), \
                contextlib.redirect_stdout(io.StringIO()):
            score.main()
        data = json.loads((self.out / "score.json").read_text(encoding="utf-8"))
        self.assertEqual(data["readers"], ["models"])
        self.assertEqual(data["photos"]["shelf.jpg"]["models"]["volumes_right"], 3)


if __name__ == "__main__":
    unittest.main()
