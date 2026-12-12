"""Cuts the raw recording into scenes, speeds up network waits, lays the voiceover
on each scene and renders video/Probation-demo.mp4 (1080p30, H.264 + AAC)."""
import json, os, shutil, subprocess, sys

os.chdir(os.path.dirname(os.path.abspath(__file__)))
meta = json.load(open("scenes.json"))
SRC, SPEED = meta["video"], meta["speed"]
AUDIO, OUT = meta.get("audio", "audio"), meta.get("out", "Probation-demo.mp4")
TMP = "build"
shutil.rmtree(TMP, ignore_errors=True)
os.makedirs(TMP)

def run(*args):
    r = subprocess.run(["ffmpeg", "-y", "-v", "error", *args], capture_output=True, text=True)
    if r.returncode:
        sys.exit(r.stderr)

def duration(f):
    return float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f],
                                capture_output=True, text=True).stdout)

LIMIT = float(os.environ.get("MAX_SECONDS", 285))  # submission limit is 5:00; keep a margin

def audio_len(k):
    return duration(f"{AUDIO}/{k}.mp3")

def plan(ff_speed, slow_cap):
    """Per-scene (ff speed, normal speed, length). Network waits run at ff_speed; if a scene's
    footage still runs longer than its narration, its normal parts speed up (at most slow_cap)."""
    out, total = [], 0.0
    for s in meta["scenes"]:
        ff = sum(b - a for a, b in s["ff"])
        normal = (s["end"] - s["start"]) - ff
        A = audio_len(s["key"]) + 0.7
        ns = 1.0
        if normal + ff / ff_speed > A:
            ns = min(slow_cap, max(1.0, normal / max(A - ff / ff_speed, 0.1)))
        L = max(normal / ns + ff / ff_speed, A)
        out.append((ff_speed, ns)); total += L
    return out, total

speeds, est = plan(SPEED, 1.0)
for ffs, cap in [(s, 1.0) for s in (8, 10, 14, 20, 30, 45)] + [(45, c) for c in (1.15, 1.3, 1.5)]:
    if est <= LIMIT:
        break
    speeds, est = plan(ffs, cap)
print(f"planned length {est:.1f}s (limit {LIMIT:.0f}s)")
if est > LIMIT:
    sys.exit(f"Cannot fit the video under {LIMIT:.0f}s: the narration alone is too long.")

VENC = ["-c:v", "libx264", "-preset", "medium", "-crf", "17", "-pix_fmt", "yuv420p", "-r", "30"]
outs = []
for i, s in enumerate(meta["scenes"]):
    # split the scene into normal and fast-forward parts
    ffs, ns = speeds[i]
    parts, cur = [], s["start"]
    for a, b in s["ff"]:
        parts.append((cur, a, ns)); parts.append((a, b, ffs)); cur = b
    parts.append((cur, s["end"], ns))
    files = []
    for j, (a, b, sp) in enumerate(p for p in parts if p[1] - p[0] > 0.05):
        f = f"{TMP}/s{i:02d}_{j}.mp4"
        run("-ss", f"{a:.3f}", "-to", f"{b:.3f}", "-i", SRC,
            "-vf", f"setpts=(PTS-STARTPTS)/{sp},scale=1920:1080:flags=lanczos,fps=30", "-an", *VENC, f)
        files.append(f)
    lst = f"{TMP}/s{i:02d}.txt"
    open(lst, "w").write("".join(f"file '{os.path.basename(f)}'\n" for f in files))
    silent = f"{TMP}/s{i:02d}_v.mp4"
    run("-f", "concat", "-safe", "0", "-i", lst, "-c", "copy", silent)

    D, A = duration(silent), duration(f"{AUDIO}/{s['key']}.mp3")
    T = max(D, A + 0.7)
    vf = f"tpad=stop_mode=clone:stop_duration={T - D + 0.05:.3f}"
    if i == 0:
        vf += ",fade=t=in:st=0:d=0.8"
    if i == len(meta["scenes"]) - 1:
        vf += f",fade=t=out:st={T - 1.4:.3f}:d=1.4"
    out = f"{TMP}/scene{i:02d}.mp4"
    run("-i", silent, "-i", f"{AUDIO}/{s['key']}.mp3",
        "-filter_complex", f"[0:v]{vf}[v];[1:a]adelay=350|350,apad,atrim=0:{T:.3f},aresample=48000[a]",
        "-map", "[v]", "-map", "[a]", "-t", f"{T:.3f}", *VENC, "-c:a", "aac", "-b:a", "192k", out)
    outs.append(out)
    print(f"{s['key']:<14} video {D:5.1f}s  voice {A:5.1f}s  ->  {T:5.1f}s")

lst = f"{TMP}/all.txt"
open(lst, "w").write("".join(f"file '{os.path.basename(f)}'\n" for f in outs))
run("-f", "concat", "-safe", "0", "-i", lst,
    "-af", "loudnorm=I=-16:TP=-1.5:LRA=11", *VENC, "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart",
    OUT)
final = duration(OUT)
print(f"\n{OUT}  {final:.1f}s  {os.path.getsize(OUT) / 1e6:.1f} MB")
if final > 300:
    sys.exit(f"{OUT} is {final:.1f}s: over the 5-minute limit.")
