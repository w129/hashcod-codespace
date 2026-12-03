#!/bin/sh
# Builds the Linux image that runs inside the user's browser (v86 emulator): Alpine x86 userland + Bash + bash-it (MIT, pinned commit),
# packed as an initramfs. Needs Linux, curl, tar, cpio, gzip. Nothing here runs on the platform's server: the platform only serves the files.
#   usage: sh build-image.sh <outDir>        (default ../apps/bash/image)
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=${1:-$HERE/../apps/bash/image}
# Alpine pinned to a release branch (ALPINE_BRANCH), never «latest-stable»: when Alpine ships a new release (3.25, December 2026) the
# mirrors take hours to sync it and the build broke with 404s and package integrity errors. Move the pin on purpose, after a build passes.
ALPINE=${ALPINE_MIRROR:-https://dl-cdn.alpinelinux.org/alpine/$(cat "$HERE/ALPINE_BRANCH")}
BASH_IT_REPO=https://github.com/Bash-it/bash-it.git
BASH_IT_COMMIT=${BASH_IT_COMMIT:-$(cat "$HERE/BASH_IT_COMMIT")}
KERNEL_URL=https://i.copy.sh/buildroot-bzimage68.bin
KERNEL_SHA256=$(cat "$HERE/KERNEL_SHA256")
WORK=$(mktemp -d); trap 'rm -rf "$WORK"' EXIT
mkdir -p "$OUT"; OUT=$(cd "$OUT" && pwd)

# 1. kernel (GPL-2.0, built by the v86 project for this emulator)
curl -fsSL -o "$WORK/bzImage" "$KERNEL_URL"
echo "$KERNEL_SHA256  $WORK/bzImage" | sha256sum -c -
cp "$WORK/bzImage" "$OUT/bzImage"

# 2. Alpine userland without a container runtime: apk-tools-static installs the x86 packages into a plain directory
APK=$(curl -fsS "$ALPINE/main/x86_64/" | grep -o 'apk-tools-static-[0-9a-z._-]*\.apk' | sort -u | tail -1)
curl -fsSL -o "$WORK/apk.apk" "$ALPINE/main/x86_64/$APK"
mkdir "$WORK/tools" && tar -xzf "$WORK/apk.apk" -C "$WORK/tools" 2>/dev/null
# apk requires usermode for an unprivileged staging database, but rejects it as root.
# The initramfs archives below normalize ownership to root in either build environment.
apk_install() {
  if [ "$(id -u)" -eq 0 ]; then
    "$WORK/tools/sbin/apk.static" "$@"
  else
    "$WORK/tools/sbin/apk.static" --usermode "$@"
  fi
}
R="$WORK/rootfs"; mkdir "$R"
apk_install --root "$R" --arch x86 --initdb --no-scripts --no-cache --allow-untrusted -X "$ALPINE/main" -X "$ALPINE/community" \
  add alpine-baselayout busybox musl-utils bash coreutils grep sed gawk findutils less ncurses ncurses-terminfo-base readline git nano procps-ng
# --no-scripts skips busybox's post-install: create its applet links from the list it ships
while read -r p; do [ -e "$R$p" ] || { mkdir -p "$R$(dirname "$p")"; ln -s /bin/busybox "$R$p"; }; done < "$R/etc/busybox-paths.d/busybox"

# 3. bash-it at a pinned commit (+ composure, which is vendored in it)
git clone -q "$BASH_IT_REPO" "$R/root/.bash_it"
git -C "$R/root/.bash_it" checkout -q "$BASH_IT_COMMIT"
rm -rf "$R/root/.bash_it/.git" "$R/root/.bash_it/test" "$R/root/.bash_it/test_lib" "$R/root/.bash_it/docs" "$R/root/.bash_it/.github"
printf '[user]\n\tname = Hashcod Bash\n\temail = bash@hashcod.invalid\n[safe]\n\tdirectory = *\n[init]\n\tdefaultBranch = main\n' > "$R/root/.gitconfig"   # composure versions the user's commands with git
cp "$HERE/guest/bashrc" "$R/root/.bashrc"; cp "$HERE/guest/profile" "$R/root/.profile"; cp "$HERE/guest/init" "$R/init"; chmod +x "$R/init"
mkdir -p "$R/workspace" "$R/proc" "$R/sys" "$R/dev" "$R/tmp" "$R/run"
printf 'root:x:0:0:root:/root:/bin/bash\n' > "$R/etc/passwd"; printf 'hashcod\n' > "$R/etc/hostname"
rm -rf "$R/var/cache" "$R/usr/share/man" "$R/usr/share/doc" "$R/usr/share/info"

# catalog of bash-it components for the page (name + about), read from the pinned checkout
node "$HERE/tools/catalog.mjs" "$R/root/.bash_it" "$OUT/catalog.json"

# optional development pack (python3, make, a small C compiler): only the files that the base image does not already have, as a second
# initramfs that the page appends when the user turns the pack on (the kernel unpacks concatenated archives in order)
D="$WORK/devroot"; cp -a "$R" "$D"
apk_install --root "$D" --arch x86 --no-scripts --no-cache --allow-untrusted -X "$ALPINE/main" -X "$ALPINE/community" add python3 make tcc tcc-libs-static musl-dev >/dev/null
ln -s . "$D/usr/lib/i386-linux-gnu"      # tcc looks for the C runtime (crt1.o) in the Debian-style multiarch folder: point it at musl-dev
rm -rf "$D/var/cache" "$D/usr/share/man" "$D/usr/share/doc" "$D/usr/share/info"
for py in "$D"/usr/lib/python3*; do rm -rf "$py/test" "$py/idlelib" "$py/tkinter" "$py/turtledemo" "$py/lib2to3" "$py/ensurepip" "$py/pydoc_data" "$py/unittest/test" "$py/config-"*; done
find "$D/usr/lib" -name __pycache__ -type d -prune -exec rm -rf {} + 2>/dev/null || true
(cd "$D" && find . -mindepth 1 \( -type d -o -type f -o -type l \) | while read -r f; do     # directories too: the kernel does not create missing parents
   if [ -d "$f" ] && [ ! -L "$f" ]; then [ -d "$R/$f" ] && continue
   elif [ -L "$f" ]; then [ -L "$R/$f" ] && [ "$(readlink "$f")" = "$(readlink "$R/$f")" ] && continue
   else [ -f "$R/$f" ] && cmp -s "$f" "$R/$f" && continue; fi
   echo "$f"; done | cpio -o -H newc --owner=0:0 2>/dev/null | gzip -9 > "$OUT/devpack.cpio.gz")

# 4. initramfs
(cd "$R" && find . | cpio -o -H newc --owner=0:0 | gzip -9 > "$OUT/rootfs.cpio.gz")
( cd "$OUT" && sha256sum bzImage rootfs.cpio.gz devpack.cpio.gz > SHA256SUMS )
ls -l "$OUT"

