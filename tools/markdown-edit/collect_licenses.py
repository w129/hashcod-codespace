"""Preserve installed converter dependency metadata and license notices in desktop payloads."""
from importlib.metadata import distributions
from pathlib import Path
import shutil

target = Path(__file__).resolve().parent / 'runtime' / 'licenses'
for distribution in distributions():
    name = distribution.metadata.get('Name', 'dependency').replace('/', '_').replace('\\', '_')
    destination = target / name
    destination.mkdir(parents=True, exist_ok=True)
    (destination / 'METADATA.txt').write_text(distribution.read_text('METADATA') or '', encoding='utf-8')
    for entry in distribution.files or []:
        if not any(word in str(entry).lower() for word in ('license', 'copying', 'copyright', 'notice')):
            continue
        source = Path(distribution.locate_file(entry))
        if source.is_file():
            relative = '/'.join(part for part in str(entry).replace('\\', '/').split('/')[-3:] if part not in ('', '.', '..'))
            output = destination / relative
            output.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source, output)
