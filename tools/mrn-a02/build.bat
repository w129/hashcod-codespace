@echo off
cd /d "%~dp0"
python -m pip install -r requirements.txt || exit /b 1
python train.py || exit /b 1
gcc -O2 -Wall -Wextra neural.c -o neural.exe -lm || exit /b 1
javac Main.java || exit /b 1
python test.py || exit /b 1
