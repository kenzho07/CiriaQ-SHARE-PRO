# Builds dist/groupshare-pro-<version>.zip for the Chrome Web Store: only the files the extension runs.
# Run: python scripts/pack.py   (zipfile writes forward-slash paths; PowerShell 5's Compress-Archive does not)
import json, pathlib, zipfile

root = pathlib.Path(__file__).resolve().parent.parent
version = json.loads((root / 'manifest.json').read_text(encoding='utf-8'))['version']
out = root / 'dist' / f'groupshare-pro-{version}.zip'
out.parent.mkdir(exist_ok=True)
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
    z.write(root / 'manifest.json', 'manifest.json')
    for d in ['assets', 'background', 'content', 'lib', 'popup', 'sidepanel', 'ui']:
        for f in sorted((root / d).rglob('*')):
            if f.is_file():
                z.write(f, f.relative_to(root).as_posix())
print(out)
