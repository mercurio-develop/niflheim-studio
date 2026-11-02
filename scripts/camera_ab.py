"""A/B for the camera sentence in the LTX prompt: one project's keyframes, the same seeds, the prompt
as shot.ts writes it (shotPrompt) and the same prompt with the camera sentences taken out.

Writes output/camera-ab/<with|without>-<seed>.mp4 and the prompt beside each (.txt), plus
prompts.json. Local ComfyUI only (COMFYUI_URL, default http://127.0.0.1:8188). Standard library only.
Run: python3 -I scripts/camera_ab.py PROJECT_ID [--data data] [--seeds 11 22 33] [--out output/camera-ab]
The "with" prompt is the last take's saved prompt in the project (shotPrompt as shot.ts built it).
"""
import argparse
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BASE = os.environ.get("COMFYUI_URL", "http://127.0.0.1:8188").rstrip("/")
NEGATIVE = "Jitter, warping face, morphing limbs, flickering textures, blurry, changing art style, extra limbs. Cut, scene change, jump cut, static camera."
END, MIDDLE = 0.7, 0.5  # features/shot/graph.ts


def without_camera(prompt: str) -> str:
    """shot.ts:97-99 minus the camera: 'As the camera X, the character Y.' -> 'The character Y.',
    'The camera X.' and 'The shot ends X.' dropped. The subject sentence stays."""
    p = re.sub(r"As the camera [^,]+, the character ", "The character ", prompt)
    p = re.sub(r"The camera [^.]*\. ?", "", p)
    p = re.sub(r"The shot ends [^.]*\. ?", "", p)
    return re.sub(r"\s+", " ", p).strip()


def call(path, data=None, headers=None):
    req = urllib.request.Request(BASE + path, data=data, headers=headers or {})
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read()


def upload(file: Path) -> str:
    b = uuid.uuid4().hex
    # Every key of a project is called fixed.png: one shared name made every LoadImage read one file.
    name = f"ab-{uuid.uuid4().hex}-{file.name}"
    body = (f"--{b}\r\nContent-Disposition: form-data; name=\"image\"; filename=\"{name}\"\r\nContent-Type: image/png\r\n\r\n").encode()
    body += file.read_bytes() + f"\r\n--{b}\r\nContent-Disposition: form-data; name=\"overwrite\"\r\n\r\ntrue\r\n--{b}--\r\n".encode()
    return json.loads(call("/upload/image", body, {"Content-Type": f"multipart/form-data; boundary={b}"}))["name"]


def shape(g, frames, length):
    """Port of shapeShot (features/shot/graph.ts): a guide per key, ends 0.7, middle 0.5."""
    g["30"]["inputs"]["length"] = length
    g["33"]["inputs"]["frames_number"] = length
    g["31"]["inputs"]["strength"] = END
    g["32"]["inputs"]["strength"] = END
    prev = "31"
    for i, frame in enumerate(frames[1:-1]):
        load, scale, prep, guide = (str(200 + i * 4 + d) for d in range(4))
        g[load] = {"class_type": "LoadImage", "inputs": {"image": "key.png"}}
        g[scale] = {"class_type": "ImageScale", "inputs": {**g["3"]["inputs"], "image": [load, 0]}}
        g[prep] = {"class_type": "LTXVPreprocess", "inputs": {**g["5"]["inputs"], "image": [scale, 0]}}
        g[guide] = {"class_type": "LTXVAddGuide", "inputs": {"positive": [prev, 0], "negative": [prev, 1], "vae": ["11", 0], "latent": [prev, 2], "image": [prep, 0], "frame_idx": frame, "strength": MIDDLE}}
        prev = guide
    g["32"]["inputs"].update({"positive": [prev, 0], "negative": [prev, 1], "latent": [prev, 2]})


def shoot(prompt, seed, keys, frames, length, out: Path):
    g = json.loads((ROOT / "workflows" / "03_shot.api.json").read_text())
    shape(g, frames, length)
    g["20"]["inputs"]["text"], g["21"]["inputs"]["text"], g["40"]["inputs"]["noise_seed"] = prompt, NEGATIVE, seed
    names = [upload(k) for k in keys]
    g["1"]["inputs"]["image"], g["2"]["inputs"]["image"] = names[0], names[-1]
    for i, n in enumerate(names[1:-1]):
        g[str(200 + i * 4)]["inputs"]["image"] = n
    pid = json.loads(call("/prompt", json.dumps({"prompt": g}).encode(), {"Content-Type": "application/json"}))["prompt_id"]
    deadline = time.time() + 20 * 60
    while time.time() < deadline:
        h = json.loads(call(f"/history/{pid}"))
        if pid in h and h[pid].get("outputs", {}).get("55"):
            break
        if pid in h and h[pid].get("status", {}).get("status_str") == "error":
            sys.exit(f"ComfyUI job failed: {pid}")
        time.sleep(5)
    else:
        sys.exit(f"timed out: {pid}")
    item = next(f for v in h[pid]["outputs"]["55"].values() if isinstance(v, list) for f in v if isinstance(f, dict) and f.get("filename"))
    q = urllib.parse.urlencode({"filename": item["filename"], "subfolder": item.get("subfolder", ""), "type": item.get("type", "output")})
    out.write_bytes(call(f"/view?{q}"))


def main():
    a = argparse.ArgumentParser()
    a.add_argument("project")
    a.add_argument("--data", default=str(ROOT / "data"))
    a.add_argument("--seeds", type=int, nargs=3, default=[11, 22, 33])
    a.add_argument("--out", default=str(ROOT / "output" / "camera-ab"))
    a.add_argument("--dry", action="store_true", help="write the prompts and upload the keys (prints their names); shoot nothing")
    o = a.parse_args()
    d = Path(o.data) / "projects" / o.project
    p = json.loads((d / "project.json").read_text())
    k = p["keyframes"]
    keys = [d / f for f in k["keys"]]
    if not all(keys):
        sys.exit("no painted keyframes")
    cam = [t for t in p.get("shot", {}).get("takes", []) if t.get("kind") == "camera" and t.get("prompt")]
    if not cam:
        sys.exit("shoot one camera take of this project first: its saved prompt is the 'with' prompt")
    with_cam = cam[-1]["prompt"]
    prompts = {"with": with_cam, "without": without_camera(with_cam)}
    if prompts["with"] == prompts["without"]:
        sys.exit("the prompt has no camera sentence to take out")
    length = k["frames"][-1] + 1 if k.get("full") is not None else cam[-1]["frames"]
    out = Path(o.out)
    out.mkdir(parents=True, exist_ok=True)
    (out / "prompts.json").write_text(json.dumps({"project": o.project, "seeds": o.seeds, "frames": length, "prompts": prompts}, indent=2))
    if o.dry:
        names = [upload(k) for k in keys]
        print("uploaded:", *names, sep="\n  ")
        assert len(set(names)) == len(names), "key names collide"
    for arm, text in prompts.items():
        for s in o.seeds:
            (out / f"{arm}-{s}.txt").write_text(text + "\n")
            if o.dry or (out / f"{arm}-{s}.mp4").exists():
                continue
            print(f"{arm} seed {s}", flush=True)
            shoot(text, s, keys, k["frames"], length, out / f"{arm}-{s}.mp4")


main()
