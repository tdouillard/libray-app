"""The gate for shipping a spine network or a decoding change (ml/README.md). Runs one network on the reader's own
photos and on the truth photos, then checks the numbers.

    python gate.py <name> <model.onnx> [--baseline <name>]      DETECT_CFG='{...}' overrides constants of detect.py

Truth (never used in training): read_shelf.py + score.py on the photos of truth.csv. Own photos: eval_own.py (training
photos, so flattering). Writes out/gate/<name>.json. Passing: truth titles right >= 135, unmatched <= 40, wrong
volumes <= 10; own titles >= 345 and extra <= 33; with --baseline, no photo loses more than 2 truth titles.
"""
import json
import os
import re
import subprocess
import sys
from multiprocessing import Pool
from pathlib import Path

HERE = Path(__file__).resolve().parent
PY = sys.executable
OUT = HERE / "out/gate"


def read_truth(job):
    name, model, cfg, photo = job
    env = dict(os.environ, SPINES=model, DETECT_CFG=cfg, OUT=str(OUT / name / "truth"))
    subprocess.run([PY, str(HERE / "read_shelf.py"), str(HERE / "photos" / photo)], env=env, check=True,
                   stdout=subprocess.DEVNULL)


def truth(name, model, cfg):
    sys.path.insert(0, str(HERE))
    import score  # noqa: E402
    photos = sorted(score.load_truth())
    with Pool(min(7, len(photos))) as pool:
        pool.map(read_truth, [(name, model, cfg, p) for p in photos])
    results, _, totals = score.score_all([f"gate/{name}/truth"])
    per = {p: results[p][f"gate/{name}/truth"]["titles_right"] for p in results}
    t = totals[f"gate/{name}/truth"]
    return {"titles_right": t["titles_right"], "unmatched": t["unmatched"], "wrong_volumes": t["wrong_volumes"],
            "predicted": t["predicted"], "per_photo": per}


def own(name, model, cfg):
    env = dict(os.environ, SPINES=model, DETECT_CFG=cfg)
    save = OUT / name / "own.json"
    save.parent.mkdir(parents=True, exist_ok=True)
    text = subprocess.run([PY, str(HERE / "eval_own.py"), "--save", str(save)], env=env, check=True,
                          capture_output=True, text=True).stdout
    total = [l for l in text.splitlines() if l.startswith("TOTAL")][0]
    values = {k.strip(): int(v) for k, v in re.findall(r"([a-z][a-z ]*?)\s+(\d+)", total.replace("TOTAL", ""))}
    rows = json.loads(save.read_text(encoding="utf-8"))
    per = {}
    for r in rows:
        per[r["photo"]] = per.get(r["photo"], 0) + (r["result"] == "title")
    return {"titles": values["title"], "extra": values["extra"], "titled": values["titled"], "per_photo": per}


def main(args):
    name, model = args[0], args[1]
    baseline = args[args.index("--baseline") + 1] if "--baseline" in args else None
    cfg = os.environ.get("DETECT_CFG", "{}")
    OUT.mkdir(parents=True, exist_ok=True)
    t = truth(name, model, cfg)
    o = own(name, model, cfg)
    gate = {"truth": t, "own": o, "detect_cfg": cfg, "model": model}
    checks = {
        "truth titles right >= 135": t["titles_right"] >= 135,
        "truth unmatched <= 40": t["unmatched"] <= 40,
        "truth wrong volumes <= 10": t["wrong_volumes"] <= 10,
        "own titles >= 345": o["titles"] >= 345,
        "own extra <= 33": o["extra"] <= 33,
    }
    if baseline:
        before = json.loads((OUT / f"{baseline}.json").read_text(encoding="utf-8"))["truth"]["per_photo"]
        losses = {p: before[p] - t["per_photo"][p] for p in before if before[p] - t["per_photo"][p] > 2}
        checks["no truth photo loses more than 2 titles"] = not losses
        gate["losses_over_2"] = losses
    gate["checks"] = checks
    gate["pass"] = all(checks.values())
    (OUT / f"{name}.json").write_text(json.dumps(gate, indent=1, ensure_ascii=False), encoding="utf-8")
    print(f"{name}: truth titles {t['titles_right']} unmatched {t['unmatched']} wrong volumes {t['wrong_volumes']} "
          f"predicted {t['predicted']} | own titles {o['titles']} extra {o['extra']}")
    for k, v in checks.items():
        print(f"  {'ok  ' if v else 'FAIL'} {k}")
    print("PASS" if gate["pass"] else "NOT PASSED")


if __name__ == "__main__":
    main(sys.argv[1:])
