"""Copy only the system Python standard library and shared-library dependencies.
The resulting jail has no application files, credentials, network or proc mount.
"""
import pathlib
import re
import shutil
import subprocess
import sys
import sysconfig

root = pathlib.Path(sys.argv[1])
root.mkdir(parents=True, exist_ok=True)
def copy(path):
    p = pathlib.Path(path)
    dest = root / str(p).lstrip('/')
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(p, dest, follow_symlinks=True)

python = '/usr/bin/python3'
copy(python)
stdlib = pathlib.Path(sysconfig.get_path('stdlib'))
shutil.copytree(stdlib, root / str(stdlib).lstrip('/'), dirs_exist_ok=True, symlinks=False,
    ignore=shutil.ignore_patterns('__pycache__','site-packages','dist-packages','test','tests',
                                  'ensurepip','tkinter','idlelib','turtledemo'))
cache = subprocess.check_output(['ldconfig','-p'],text=True)
secpath = next(line.split('=>')[1].strip() for line in cache.splitlines() if 'libseccomp.so.2 ' in line)
copy(secpath)
for exe in [python, secpath, *stdlib.glob('lib-dynload/*.so')]:
    result = subprocess.run(['ldd', str(exe)], capture_output=True, text=True, check=True)
    for line in result.stdout.splitlines():
        if 'not found' in line:
            raise RuntimeError(line)
        match = re.search(r'(/[^\s]+)\s+\(', line)
        if match:
            copy(match.group(1))
(root/'opt/runner').mkdir(parents=True, exist_ok=True)
(root/'run').mkdir(exist_ok=True)
(root/'etc').mkdir(exist_ok=True)
(root/'etc/hashcod-market-jail').write_text('hashcod-market-jail-v1\n')
