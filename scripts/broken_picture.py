"""Whether a generated picture is broken: per-pixel noise or one flat colour (14_polishing fix).

Qwen-Image-Edit 2511 on Comfy Cloud overflowed on one image and prompt (the troll's front face,
"from the front"): the int8 model returned per-pixel noise, fp8 and bf16 a black frame, on every
seed. The picture was saved as the sheet's front face and fed every take.

Score: on a 64x64 grey copy, the mean step between neighbouring pixels over the picture's
spread. Noise has no structure at any contrast, so it steps as far as it spreads; a picture
steps a little. Over 1178 sheet cells and keys (2026-11-02), real pictures scored up to 0.44 and
the ten noise outputs 0.59-0.70, including a low-contrast grey one that raw step size missed.
A flat frame has no spread at all.
Run: python -I scripts/broken_picture.py picture.png  -> prints {"broken", "ratio", "spread"}
"""
import json
import sys

import numpy as np
from PIL import Image

NOISE_RATIO = 0.52
FLAT_SPREAD = 2.0


def main(src: str) -> None:
    grey = np.asarray(Image.open(src).convert("L").resize((64, 64)), dtype=np.float32)
    spread = float(grey.std())
    step = float((np.abs(np.diff(grey, axis=1)).mean() + np.abs(np.diff(grey, axis=0)).mean()) / 2)
    ratio = step / spread if spread >= FLAT_SPREAD else 0.0
    broken = "flat" if spread < FLAT_SPREAD else "noise" if ratio > NOISE_RATIO else None
    print(json.dumps({"broken": broken, "ratio": round(ratio, 3), "spread": round(spread, 1)}))


if __name__ == "__main__":
    main(sys.argv[1])
