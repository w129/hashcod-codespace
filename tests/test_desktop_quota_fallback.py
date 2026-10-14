"""Workflow contracts and shell behavior without credentials or GitHub writes."""
import hashlib
import os
from pathlib import Path
import subprocess
import tempfile
import yaml

root = Path(__file__).resolve().parents[1]
workflow = yaml.safe_load((root / '.github/workflows/desktop-release.yml').read_text())
jobs = workflow['jobs']
linux = jobs['build-bash-image']['steps']
windows = jobs['build-windows']['steps']
transfer = next(step for step in linux if step.get('id') == 'transfer')
cleanup = jobs['cleanup-image-transfer']['steps'][0]
assert transfer['if'] == "steps.bash_artifact.outcome == 'failure'"
assert 'pull_request.head.repo.full_name == github.repository' in transfer['env']['SAME_REPOSITORY']
assert jobs['cleanup-image-transfer']['if'] == "always() && needs.build-bash-image.outputs.fallback_tag != ''"
assert "--cleanup-tag" in cleanup['run'] and 'ownership marker differs' in cleanup['run']
assert 'Get-FileHash' in next(s for s in windows if s['name'] == 'Download the temporary private image transfer')['run']
assert any(s['name'] == 'Verify hosted source is present in desktop payload' for s in windows)
optional = [s['name'] for s in windows if s.get('continue-on-error')]
assert optional == ['Upload workflow artifact'], optional
iris = yaml.safe_load((root / '.github/workflows/iris-visual-qa.yml').read_text())
assert [s['name'] for s in iris['jobs']['visual-qa']['steps'] if s.get('continue-on-error')] == ['Upload Iris visual evidence']
for script in (transfer['run'], cleanup['run']):
    subprocess.run(['bash', '-n'], input=script, text=True, check=True)

with tempfile.TemporaryDirectory() as directory:
    folder = Path(directory)
    (folder / 'bash-image').mkdir()
    (folder / 'bash-image' / 'fixture.bin').write_bytes(b'fixture-identical-image')
    output = folder / 'output'
    calls = folder / 'calls'
    fake = folder / 'gh'
    fake.write_text('''#!/bin/bash
printf '%s\\n' "$*" >> "$CALL_LOG"
if [ "$1" = api ]; then
  if [[ "$2" == */git/ref/tags/* ]]; then exit 1; fi
  echo "${PRIVATE_REPOSITORY:-true}"; exit 0
fi
if [ "$1 $2" = 'release view' ]; then
  echo "${RELEASE_BODY:-Temporary Bash transport for run 123; source fixture-source.}"
fi
''')
    fake.chmod(0o755)
    env = dict(os.environ, PATH=str(folder) + ':' + os.environ['PATH'], RUNNER_TEMP=str(folder),
               GITHUB_OUTPUT=str(output), GITHUB_REPOSITORY='fixture/private', GITHUB_RUN_ID='123',
               GITHUB_SHA='fixture-source', SAME_REPOSITORY='true', CALL_LOG=str(calls), TRANSFER_TAG='desktop-build-123')
    subprocess.run(['bash', '-e', '-c', transfer['run']], env=env, check=True, capture_output=True)
    values = dict(line.split('=', 1) for line in output.read_text().splitlines())
    assert values['fallback_tag'] == 'desktop-build-123'
    assert values['fallback_sha256'] == hashlib.sha256((folder / 'hashcod-bash-image.zip').read_bytes()).hexdigest()
    subprocess.run(['bash', '-e', '-c', cleanup['run']], env=env, check=True, capture_output=True)
    assert 'release delete desktop-build-123 --repo fixture/private --yes --cleanup-tag' in calls.read_text()
    for change, script in [({'SAME_REPOSITORY': 'false'}, transfer['run']),
                           ({'PRIVATE_REPOSITORY': 'false'}, transfer['run']),
                           ({'TRANSFER_TAG': 'desktop-latest'}, cleanup['run']),
                           ({'RELEASE_BODY': 'user-owned-release'}, cleanup['run'])]:
        calls.write_text('')
        result = subprocess.run(['bash', '-e', '-c', script], env=dict(env, **change), capture_output=True)
        assert result.returncode != 0, change
        assert 'release create' not in calls.read_text() and 'release delete' not in calls.read_text(), change
print('PASS desktop workflow: YAML, preserved mandatory validation/parity, optional artifact uploads only, exact ZIP SHA256, private same-repo fallback, scoped cleanup and fork/public/wrong-tag/ownership refusal.')
