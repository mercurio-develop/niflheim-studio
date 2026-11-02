#!/usr/bin/env python3
"""Measure the peak VRAM of every workflows/*.api.json on the local card.

One graph at a time. nvidia-smi is sampled while that graph runs. /free runs
before each one so the peak is that graph, not whatever was left loaded.
Writes _mw/10_takes/output/vram.md as it goes.

Run from the feature worktree:
  python3 scripts/measure_vram.py
"""

import json
import os
import subprocess
import sys
import threading
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "_mw" / "10_takes" / "output"
PROOF = ROOT / "data" / "proof" / "vram"
TSX = os.environ.get(
    "TSX",
    "/home/tushita/.npm/_npx/fd45a72a545557e9/node_modules/.bin/tsx",
)
RUNNER = Path("/tmp/nifl-vram-run.mts")
CLAY = Path(
    "/home/tushita/dev/niflheim-studio/data/projects/0a11ce0002/shot/clay/mvuhqt3l/clay.mp4"
)
TAKE = Path(
    "/home/tushita/dev/niflheim-studio/data/projects/0a11ce0002/shot/pairs/mvypifhn/guided/00.mp4"
)
TROLL = "a forest troll with mossy green skin and a huge underbite, painterly concept art"
NEG = "blurry, distorted, text, watermark"

# width, height, frames as the graph is run (a still is 1 frame).
META = {
    "01_concept": (896, 1152, 1),
    "01_edit": (896, 1152, 1),
    "01_brush": (896, 1152, 1),
    "01_fill": (896, 1152, 1),
    "01_remove": (896, 1152, 1),
    "01_swap": (896, 1152, 1),
    "01_change": (896, 1152, 1),
    "01_parts": (896, 1152, 1),
    "01_tags": (896, 1152, 1),
    "02_turnaround_mesh": (896, 1152, 1),
    "02_cutout": (896, 1152, 1),
    "02_moge": (1344, 768, 1),
    "02_asset_crop": (896, 1152, 1),
    "02_set_paint": (1344, 768, 1),
    "02_set_fill": (1344, 768, 1),
    "03_shot": (768, 448, 97),
    "03_shot_layout": (768, 448, 97),
    "03_key_caption": (896, 1152, 1),
    "03_key_detail": (896, 1152, 1),
    "03_key_face": (896, 1152, 1),
    "04_effect_night": (768, 448, 97),
    "04_effect_refine": (1536, 896, 97),
}

RUNNER.write_text(
    """
import { readFileSync } from "node:fs";
import { runWorkflow } from "%s/lib/comfy.ts";
const spec = JSON.parse(readFileSync(process.argv[2], "utf8"));
const files = await runWorkflow(spec);
console.log(files.join("\\n"));
"""
    % ROOT
)


# The SDK sends the job to Comfy Cloud when COMFY_BASE_URL is blank. This
# measurement has to hit the local card, so the runner gets the proxy URL
# and no API key. .env is not loaded.
LOCAL = "http://127.0.0.1:8189"
COMFYUI = "http://127.0.0.1:8188"


def comfy_url():
    return COMFYUI


def free():
    body = json.dumps({"unload_models": True, "free_memory": True}).encode()
    req = urllib.request.Request(comfy_url() + "/free", data=body, headers={"Content-Type": "application/json"})
    try:
        urllib.request.urlopen(req, timeout=30).read()
    except Exception as e:
        print("free failed:", e)


def used_mib():
    out = subprocess.check_output(
        ["nvidia-smi", "--query-gpu=memory.used", "--format=csv,noheader,nounits"],
        text=True,
    )
    return int(out.strip().splitlines()[0])


def sample(stop, peaks):
    while not stop.is_set():
        try:
            peaks.append(used_mib())
        except Exception:
            pass
        stop.wait(0.25)


def run_graph(spec):
    path = PROOF / "job.json"
    path.write_text(json.dumps(spec))
    env = os.environ.copy()
    env["COMFY_BASE_URL"] = LOCAL
    env["COMFYUI_URL"] = COMFYUI
    env.pop("COMFY_API_KEY", None)
    return subprocess.run(
        ["node", TSX, str(RUNNER), str(path)],
        cwd=ROOT,
        text=True,
        capture_output=True,
        env=env,
    )


def measure(name, spec):
    free()
    time.sleep(3)
    idle = used_mib()
    stop = threading.Event()
    peaks = []
    threading.Thread(target=sample, args=(stop, peaks), daemon=True).start()
    t = time.time()
    proc = run_graph(spec)
    stop.set()
    peaks.append(used_mib())
    seconds = time.time() - t
    hi = max(peaks) if peaks else idle
    w, h, frames = META[name]
    err = ""
    if proc.returncode != 0:
        lines = [ln.strip() for ln in (proc.stderr or proc.stdout or "failed").splitlines() if ln.strip()]
        lines = [ln for ln in lines if not ln.startswith("Node.js v")]
        err = (lines[-1] if lines else "failed")[:200]
    return {
        "name": name,
        "peak_gb": round((hi - idle) / 1024, 2),
        "max_gb": round(hi / 1024, 2),
        "idle_gb": round(idle / 1024, 2),
        "width": w,
        "height": h,
        "frames": frames,
        "seconds": round(seconds, 1),
        "ok": proc.returncode == 0 and bool(proc.stdout.strip()),
        "error": err,
        "files": [ln for ln in proc.stdout.splitlines() if ln.startswith("/")],
    }


def write_md(rows):
    OUT.mkdir(parents=True, exist_ok=True)
    lines = [
        "# VRAM peaks",
        "",
        "Local 16 GB card via the Comfy proxy at http://127.0.0.1:8189 (ComfyUI :8188).",
        "One workflow at a time, `/free` before each run.",
        "`peak_gb` is the rise above the idle reading after `/free`. `max_gb` is the highest nvidia-smi reading during the run.",
        "",
        "| workflow | peak_gb | max_gb | idle_gb | resolution | frames | seconds | ok |",
        "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ]
    for r in rows:
        res = f"{r['width']}x{r['height']}"
        flag = "yes" if r["ok"] else "no"
        lines.append(
            f"| {r['name']} | {r['peak_gb']} | {r['max_gb']} | {r['idle_gb']} | {res} | {r['frames']} | {r['seconds']} | {flag} |"
        )
    bad = [r for r in rows if not r["ok"]]
    if bad:
        lines += ["", "## Failures", ""]
        for r in bad:
            lines.append(f"- `{r['name']}`: {r['error']}")
    (OUT / "vram.md").write_text("\n".join(lines) + "\n")


def main():
    names = sorted(p.stem.replace(".api", "") for p in (ROOT / "workflows").glob("*.api.json"))
    missing = [n for n in names if n not in META]
    if missing:
        raise SystemExit("no size recorded for: " + ", ".join(missing))
    PROOF.mkdir(parents=True, exist_ok=True)
    (PROOF / "in").mkdir(exist_ok=True)
    box = {"x": 192, "y": 352, "width": 512, "height": 512}
    mask = PROOF / "in" / "mask.png"
    setmask = PROOF / "in" / "setmask.png"
    subprocess.check_call(
        ["magick", "-size", "896x1152", "xc:black", "-fill", "white", "-draw", "ellipse 448,600 150,170 0,360", str(mask)]
    )
    subprocess.check_call(
        ["magick", "-size", "1344x768", "xc:black", "-fill", "white", "-draw", "rectangle 900,300 1200,700", str(setmask)]
    )
    qwen = lambda prompt: [["17", "prompt", prompt], ["22", "seed", 7]]
    crop = lambda n: [[n, "x", box["x"]], [n, "y", box["y"]], [n, "width", box["width"]], [n, "height", box["height"]]]
    paste = [["27", "x", box["x"]], ["27", "y", box["y"]]]

    rows = []
    concept = measure(
        "01_concept",
        {
            "workflow": "01_concept.api.json",
            "set": [["5", "text", TROLL], ["8", "seed", 7], ["7", "batch_size", 1]],
            "output": "10",
            "outDir": str(PROOF / "01_concept"),
        },
    )
    rows.append(concept)
    write_md(rows)
    print("done", concept["name"], concept["peak_gb"], "ok" if concept["ok"] else concept["error"])
    if concept["peak_gb"] < 0.5:
        raise SystemExit("01_concept moved the card by under 0.5 GB; the job did not run locally")
    image = concept["files"][0] if concept["files"] else ""
    if not image:
        write_md(rows)
        raise SystemExit("concept failed; later graphs need its image")

    def still(name, **spec):
        spec.setdefault("images", [["1", image]])
        spec.setdefault("outDir", str(PROOF / name))
        spec["workflow"] = f"{name}.api.json"
        row = measure(name, spec)
        rows.append(row)
        write_md(rows)
        print("done", name, row["peak_gb"], "ok" if row["ok"] else row["error"])
        return row["files"][0] if row["files"] else ""

    still("01_tags", output="4", ext="txt")
    still("01_parts", set=[["2", "prompt", "head"]], output="4")
    still("02_cutout", output="6")
    side = still("01_edit", set=qwen(f"{TROLL}. Turn the character to show its left side, full body, same art style."), output="28")
    brush = qwen(f"{TROLL}. Add a leather satchel strap across the chest, same art style.") + [["4", "x", box["x"]], ["4", "y", box["y"]], ["4", "width", box["width"]], ["4", "height", box["height"]]] + paste
    still("01_brush", set=brush, output="28")
    still("01_fill", set=qwen("Add a wooden shield, same art style.") + crop("4") + crop("5") + paste, images=[["1", image], ["2", str(mask)]], output="28")
    still("01_change", set=qwen("Change the torso to wear a ragged fur vest, same art style.") + crop("4") + crop("5") + paste, images=[["1", image], ["2", str(mask)]], output="28")
    still("01_remove", set=qwen("Remove what is in the masked area and paint the troll's bare mossy skin there.") + crop("4") + crop("5") + paste, images=[["1", image], ["2", str(mask)]], output="28")
    still("01_swap", set=qwen("Replace the masked area with a rusty chain armour, same art style."), images=[["1", image], ["2", str(mask)]], output="28")
    still("02_asset_crop", images=[["1", image], ["2", str(mask)]], output="10")
    still("03_key_caption", output="4", ext="txt")
    still(
        "03_key_detail",
        set=[["14", "text", f"the face of {TROLL}, clean and well drawn"], ["6", "denoise", 0.22], ["7", "denoise", 0.35], ["6", "seed", 7], ["7", "seed", 7]],
        output="8",
    )
    still("03_key_face", images=[["1", image], ["2", image]], output="28")
    painted = still(
        "02_set_paint",
        set=[["5", "text", "a misty pine forest clearing at dusk with an old rusty truck, painterly concept art"], ["8", "seed", 7]],
        images=[],
        output="10",
    )
    set_img = painted or image
    holed = PROOF / "in" / "set-holed.png"
    if painted:
        subprocess.check_call(["magick", painted, str(setmask), "-alpha", "off", "-negate", "-compose", "multiply", "-composite", str(holed)])
    still(
        "02_set_fill",
        set=[["17", "prompt", "Fill the empty area with more misty pine forest, same painterly style."], ["22", "seed", 7]],
        images=[["1", str(holed if painted else set_img)], ["2", str(setmask)]],
        output="28",
    )
    still("02_moge", images=[["1", set_img]], output="5", ext="glb")
    side_img = side or image
    still(
        "02_turnaround_mesh",
        set=[["3", "seed", 7]],
        images=[["56", image], ["85", side_img], ["82", image], ["87", side_img]],
        output="67",
        ext="glb",
    )
    shot = still(
        "03_shot",
        set=[["20", "text", "The camera pushes in slowly through the misty forest clearing toward the rusty truck."], ["21", "text", NEG], ["40", "noise_seed", 7]],
        images=[["1", set_img], ["2", set_img]],
        output="55",
        ext="mp4",
    )
    still(
        "03_shot_layout",
        set=[["20", "text", "The camera holds on the troll."], ["21", "text", NEG], ["40", "noise_seed", 7]],
        images=[["1", set_img]],
        videos=[["401", str(CLAY)]],
        output="55",
        ext="mp4",
    )
    video = str(TAKE if TAKE.is_file() else CLAY)
    still("04_effect_night", videos=[["401", str(CLAY)]], output="55", ext="mp4", images=[])
    still("04_effect_refine", videos=[["401", video]], output="55", ext="mp4", images=[])
    if shot:
        pass
    write_md(rows)
    print(f"{sum(r['ok'] for r in rows)}/{len(rows)} ok -> {OUT / 'vram.md'}")


def load_rows():
    rows = []
    for line in (OUT / "vram.md").read_text().splitlines():
        if not line.startswith("| ") or line.startswith("| workflow") or line.startswith("| ---"):
            continue
        c = [x.strip() for x in line.strip().strip("|").split("|")]
        w, h = c[4].split("x")
        rows.append({
            "name": c[0],
            "peak_gb": float(c[1]),
            "max_gb": float(c[2]),
            "idle_gb": float(c[3]),
            "width": int(w),
            "height": int(h),
            "frames": int(c[5]),
            "seconds": float(c[6]),
            "ok": c[7] == "yes",
            "error": "",
            "files": [],
        })
    return rows


def remeasure(names):
    rows = load_rows()
    by = {r["name"]: r for r in rows}
    image = next((PROOF / "02_set_paint").glob("*.png"))
    video = str(TAKE if TAKE.is_file() else CLAY)
    specs = {
        "03_shot_layout": {
            "workflow": "03_shot_layout.api.json",
            "set": [["20", "text", "The camera holds on the troll."], ["21", "text", NEG], ["40", "noise_seed", 7]],
            "images": [["1", str(image)]],
            "videos": [["401", str(CLAY)]],
            "output": "55",
            "ext": "mp4",
            "outDir": str(PROOF / "03_shot_layout"),
        },
        "04_effect_night": {
            "workflow": "04_effect_night.api.json",
            "videos": [["401", str(CLAY)]],
            "images": [],
            "output": "55",
            "ext": "mp4",
            "outDir": str(PROOF / "04_effect_night"),
        },
        "04_effect_refine": {
            "workflow": "04_effect_refine.api.json",
            "videos": [["401", video]],
            "images": [],
            "output": "55",
            "ext": "mp4",
            "outDir": str(PROOF / "04_effect_refine"),
        },
    }
    unknown = [n for n in names if n not in specs]
    if unknown:
        raise SystemExit("can only remeasure: " + ", ".join(sorted(specs)))
    for name in names:
        row = measure(name, specs[name])
        by[name] = row
        ordered = [by[r["name"]] for r in rows]
        write_md(ordered)
        print("done", name, row["peak_gb"], "ok" if row["ok"] else row["error"], flush=True)
    print(f"{sum(r['ok'] for r in by.values())}/{len(by)} ok -> {OUT / 'vram.md'}")


if __name__ == "__main__":
    if len(sys.argv) > 1:
        remeasure(sys.argv[1:])
    else:
        main()
