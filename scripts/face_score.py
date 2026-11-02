"""Score how well a take keeps the character's face: in how many frames a face is found, and how
close it is to the sheet's front close-up (the face every key is matched to, features/shot/face.ts).

Face finding is OpenCV's bundled Haar cascade; similarity is the normalised correlation of the
face crops (64x64, grey, histogram-equalised, face mirrored too, best of the two). Crude on
purpose: no new dependency, enough to rank the same shot with and without a sentence, not to
compare different characters. A frame with no face counts against frames_with_face and is left out
of mean_similarity.

Usage: face_score.py REFERENCE.png TAKE.mp4 [TAKE.mp4 ...] [--md scores.md]
Prints one JSON line per take: {take, frames, frames_with_face, mean_similarity}."""
import argparse
import json
import os

import cv2
import numpy as np

S = 64
CASCADE = cv2.CascadeClassifier(os.path.join(cv2.data.haarcascades, "haarcascade_frontalface_default.xml"))


def face_of(gray):
    """The largest face in a grey image as a normalised S x S crop, or None."""
    boxes = CASCADE.detectMultiScale(gray, scaleFactor=1.1, minNeighbors=4, minSize=(max(24, gray.shape[1] // 20),) * 2)
    if not len(boxes):
        return None
    x, y, w, h = max(boxes, key=lambda b: b[2] * b[3])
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
    return {"take": os.path.basename(take), "frames": n, "frames_with_face": found, "mean_similarity": round(float(np.mean(sims)), 3) if sims else None}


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
        lines = [f"Reference: {os.path.basename(o.reference)}", "", "| take | frames | frames_with_face | mean_similarity |", "|---|---|---|---|"]
        lines += [f"| {r['take']} | {r['frames']} | {r['frames_with_face']} | {r['mean_similarity']} |" for r in rows]
        with open(o.md, "w") as f:
            f.write("\n".join(lines) + "\n")


main()
