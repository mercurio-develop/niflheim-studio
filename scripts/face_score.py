"""Score how well a take keeps the character's face: in how many frames a face is found, and how
close it is to the sheet's front close-up (the face every key is matched to, features/shot/face.ts).

Face finding is OpenCV's bundled Haar cascade; similarity is the normalised correlation of the
face crops (64x64, grey, histogram-equalised, face mirrored too, best of the two). Crude on
purpose: no new dependency, enough to rank the same shot with and without a sentence, not to
compare different characters. A frame with no face counts against frames_with_face and is left out
of mean_similarity.

Usage: face_score.py REFERENCE.png TAKE.mp4 [TAKE.mp4 ...] [--md scores.md]
Prints one JSON line per take: {take, frames, frames_with_face, mean_similarity, last_similarity}.
last_similarity is the last frame with a face: the face a chained next shot starts from."""
import argparse
import glob
import json
import os

import cv2
import numpy as np

S, DETECT = 64, 384


def cascade():
    """The frontal face cascade: OpenCV 5 wheels (ComfyUI's venv) no longer bundle it in cv2.data,
    the system's opencv package does. An empty classifier would fail on the first frame."""
    name = "haarcascade_frontalface_default.xml"
    found = [os.path.join(getattr(getattr(cv2, "data", None), "haarcascades", ""), name)] + glob.glob(f"/usr/share/opencv*/haarcascades/{name}")
    for f in found:
        c = cv2.CascadeClassifier(f) if os.path.isfile(f) else None
        if c is not None and not c.empty():
            return c
    raise SystemExit(f"no {name}: install the system opencv package or point cv2.data at one")


CASCADE = cascade()


def face_of(gray):
    """The largest face in a grey image as a normalised S x S crop, or None. Found on a copy at most
    DETECT px on its long side: the cascade misses the sheet's 1184 px painted close-up at full size."""
    k = min(1.0, DETECT / max(gray.shape))
    small = cv2.resize(gray, None, fx=k, fy=k, interpolation=cv2.INTER_AREA) if k < 1 else gray
    boxes = CASCADE.detectMultiScale(small, scaleFactor=1.1, minNeighbors=4, minSize=(max(24, small.shape[1] // 20),) * 2)
    if not len(boxes):
        return None
    x, y, w, h = (int(round(v / k)) for v in max(boxes, key=lambda b: b[2] * b[3]))
    crop = cv2.equalizeHist(cv2.resize(gray[y:y + h, x:x + w], (S, S)))
    return crop.astype(np.float32)


def ncc(a, b):
    a, b = a - a.mean(), b - b.mean()
    d = np.linalg.norm(a) * np.linalg.norm(b)
    return float((a * b).sum() / d) if d else 0.0


def similarity(face, ref):
    return max(ncc(face, ref), ncc(face[:, ::-1], ref))


def score(take, ref):
    cap, n, found, sims = cv2.VideoCapture(take), 0, 0, []
    while True:
        ok, f = cap.read()
        if not ok:
            break
        n += 1
        face = face_of(cv2.cvtColor(f, cv2.COLOR_BGR2GRAY))
        if face is not None:
            found += 1
            sims.append(similarity(face, ref))
    r = lambda v: round(float(v), 3) if sims else None
    return {"take": os.path.basename(take), "frames": n, "frames_with_face": found, "mean_similarity": r(np.mean(sims or [0])), "last_similarity": r((sims or [0])[-1])}


def main():
    a = argparse.ArgumentParser()
    a.add_argument("reference")
    a.add_argument("takes", nargs="+")
    a.add_argument("--md", help="also write the scores as a markdown table")
    o = a.parse_args()
    img = cv2.imread(o.reference)
    if img is None:
        raise SystemExit(f"cannot read {o.reference}")
    ref = face_of(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY))
    if ref is None:
        raise SystemExit(f"no face found in the reference {o.reference}")
    rows = [score(t, ref) for t in o.takes]
    for r in rows:
        print(json.dumps(r))
    if o.md:
        lines = [f"Reference: {os.path.basename(o.reference)}", "", "| take | frames | frames_with_face | mean_similarity | last_similarity |", "|---|---|---|---|---|"]
        lines += [f"| {r['take']} | {r['frames']} | {r['frames_with_face']} | {r['mean_similarity']} | {r['last_similarity']} |" for r in rows]
        with open(o.md, "w") as f:
            f.write("\n".join(lines) + "\n")


main()
