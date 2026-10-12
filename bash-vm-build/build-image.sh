#!/bin/sh
# Builds the Linux image that runs inside the user's browser (v86 emulator): Alpine x86 userland + Bash + bash-it (MIT, pinned commit),
# packed as an initramfs. Needs Linux, curl, tar, cpio, gzip. Nothing here runs on the platform's server: the platform only serves the files.
#   usage: sh build-image.sh <outDir>        (default ../apps/bash/image)
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=${1:-$HERE/../apps/bash/image}
ALPINE=${ALPINE_MIRROR:-https://dl-cdn.alpinelinux.org/alpine/latest-stable}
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
R="$WORK/rootfs"; mkdir "$R"
"$WORK/tools/sbin/apk.static" --root "$R" --arch x86 --initdb --no-scripts --no-cache --allow-untrusted -X "$ALPINE/main" -X "$ALPINE/community" \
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

# 4. initramfs
(cd "$R" && find . | cpio -o -H newc --owner=0:0 | gzip -9 > "$OUT/rootfs.cpio.gz")
( cd "$OUT" && sha256sum bzImage rootfs.cpio.gz > SHA256SUMS )
ls -l "$OUT"
