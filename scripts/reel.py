"""Join takes into one reel with ffmpeg: a cut, a fade (crossfade) or a dip (through black) at
each join; audio crossfades with the picture. Takes are 768x448 at 24 fps with audio (LTX).

A chain join is a cut that drops the next take's first frame: chained segments (A_B, B_C) start
on the frame the one before ended on, so it would show twice and the picture would hold (a pop).

A seam join (seam:PATH) plays a generated bridge between the two takes. The seam (03_seam) starts
on A's last frame and ends on B's first, so it plays without those two; its sound overlaps A's
last and B's first frame and crossfades with them there, so B stays in sync.

Usage: reel.py OUT.mp4 TAKE1.mp4 JOIN TAKE2.mp4 [JOIN TAKE3.mp4 ...]   JOIN = cut | fade | dip | chain | seam:SEAM.mp4
Prints JSON {out, seconds}."""
import json
import subprocess
import sys

FADE = 0.5  # seconds a fade or dip takes
FRAME = 1 / 24  # the boundary frame a chain join drops


def duration(path):
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path], capture_output=True, text=True, check=True)
    return float(out.stdout.strip())


def size(path):
    out = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", path], capture_output=True, text=True, check=True).stdout
    w, h = out.strip().split(",")[:2]
    return int(w), int(h)


def frames(path):
    out = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-count_packets", "-show_entries", "stream=nb_read_packets", "-of", "csv=p=0", path], capture_output=True, text=True, check=True)
    return int(out.stdout.strip().rstrip(","))


def has_audio(path):
    out = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", path], capture_output=True, text=True)
    return bool(out.stdout.strip())


def main():
    out, rest = sys.argv[1], sys.argv[2:]
    takes, joins = rest[0::2], rest[1::2]
    if len(takes) != len(joins) + 1 or any(j not in ("cut", "fade", "dip", "chain") and not (j.startswith("seam:") and len(j) > 5) for j in joins):
        raise SystemExit(__doc__)
    # Seams are inputs after the takes: join i (before take i) bridges with input seam_in[i].
    seams = [j[5:] for j in joins if j.startswith("seam:")]
    seam_in = {i: len(takes) + seams.index(j[5:]) for i, j in enumerate(joins, start=1) if j.startswith("seam:")}
    joins = ["seam" if j.startswith("seam:") else j for j in joins]
    audio = all(has_audio(t) for t in takes)
    args = ["ffmpeg", "-loglevel", "error", "-y"]
    for t in takes + seams:
        args += ["-i", t]
    # Every take at the largest one's size (a take refined to HD beside one as shot), same rate and
    # timebase (concat outputs AVTB, and xfade refuses a concat beside a take still at 1/24).
    sizes = [size(t) for t in takes]
    W, H = max(sizes)
    chained = [False] + [j == "chain" for j in joins]
    trim = lambda i: ",trim=start_frame=1,setpts=PTS-STARTPTS" if chained[i] else ""
    f = [f"[{i}:v]scale={W}:{H}:flags=lanczos,setsar=1,fps=24{trim(i)},settb=AVTB[s{i}]" for i in range(len(takes))]
    for i, k in seam_in.items():
        n = frames(seams[k - len(takes)])
        f.append(f"[{k}:v]scale={W}:{H}:flags=lanczos,setsar=1,fps=24,trim=start_frame=1:end_frame={n - 1},setpts=PTS-STARTPTS,settb=AVTB[m{i}]")
        if audio:
            # Its whole sound: the first and last frame of it cross A's end and B's start.
            src = f"[{k}:a]" if has_audio(seams[k - len(takes)]) else "anullsrc=r=48000:cl=stereo,"
            f.append(f"{src}atrim=end={n * FRAME:.6f},asetpts=PTS-STARTPTS[n{i}]")
    if audio:
        f += [f"[{i}:a]atrim=start={FRAME:.6f},asetpts=PTS-STARTPTS[t{i}]" for i in range(len(takes)) if chained[i]]
    sound = lambda i: f"[t{i}]" if chained[i] else f"[{i}:a]"
    v, a = "[s0]", "[0:a]"
    t_end = duration(takes[0])
    for i, j in enumerate(joins, start=1):
        d = duration(takes[i]) - (FRAME if chained[i] else 0)
        vo, ao = f"[v{i}]", f"[a{i}]"
        if j in ("cut", "chain"):
            f.append(f"{v}[s{i}]concat=n=2:v=1:a=0{vo}")
            if audio:
                f.append(f"{a}{sound(i)}concat=n=2:v=0:a=1{ao}")
            t_end += d
        elif j == "seam":
            n = frames(seams[seam_in[i] - len(takes)])
            f.append(f"{v}[m{i}][s{i}]concat=n=3:v=1:a=0{vo}")
            if audio:
                f.append(f"{a}[n{i}]acrossfade=d={FRAME:.6f}:c1=tri:c2=tri[b{i}]")
                f.append(f"[b{i}]{sound(i)}acrossfade=d={FRAME:.6f}:c1=tri:c2=tri{ao}")
            t_end += (n - 2) * FRAME + d
        else:
            off = t_end - FADE
            f.append(f"{v}[s{i}]xfade=transition={'fade' if j == 'fade' else 'fadeblack'}:duration={FADE}:offset={off:.3f}{vo}")
            if audio:
                f.append(f"{a}{sound(i)}acrossfade=d={FADE}{ao}")
            t_end += d - FADE
        v, a = vo, ao
    args += ["-filter_complex", ";".join(f) or "null", "-map", v]
    if audio:
        # One take alone has no audio filter: its own stream, not a label.
        args += ["-map", "0:a" if a == "[0:a]" else a, "-c:a", "aac", "-b:a", "160k"]
    args += ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "17", "-r", "24", out]
    subprocess.run(args, check=True)
    print(json.dumps({"out": out, "seconds": round(duration(out), 2)}))


if __name__ == "__main__":
    main()
