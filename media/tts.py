import json, os, subprocess, sys, time
os.chdir(os.path.dirname(os.path.abspath(__file__)))
os.makedirs('audio', exist_ok=True)
tot = 0
for k, t in json.load(open('narration.json')):
    f = f'audio/{k}.mp3'
    for attempt in range(5):
        if os.path.exists(f) and os.path.getsize(f) > 1000 and '--force' not in sys.argv: break
        r = subprocess.run([sys.executable, '-m', 'edge_tts', '--voice', 'en-US-AndrewMultilingualNeural', '--rate=+4%', '--text', t, '--write-media', f], capture_output=True, text=True)
        if r.returncode == 0: break
        time.sleep(2 + attempt * 2)
    else:
        sys.exit(f'TTS failed for {k}: {r.stderr[-300:]}')
    d = float(subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f], capture_output=True, text=True).stdout)
    tot += d; print(f'{k:<14}{d:5.1f}s')
print(f'total {tot:.1f}s')
