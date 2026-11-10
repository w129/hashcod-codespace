#!/bin/sh
# Operator-only, pinned upstream binary with its published SHA-256 manifest.
set -eu
version=0.4.0
case "$(uname -s)" in Linux) os=linux ;; Darwin) os=darwin ;; *) echo 'Use the Windows asset from the documented Floci CLI release.' >&2; exit 1 ;; esac
case "$(uname -m)" in x86_64|amd64) arch=amd64 ;; arm64|aarch64) arch=arm64 ;; *) echo 'Unsupported architecture.' >&2; exit 1 ;; esac
destination=${1:-./floci}
if [ -e "$destination" ]; then echo 'Destination already exists; choose a new file.' >&2; exit 1; fi
temporary=$(mktemp -d)
trap 'rm -rf "$temporary"' EXIT HUP INT TERM
asset="floci-$os-$arch"
base="https://github.com/floci-io/floci-cli/releases/download/$version"
curl --fail --location --proto '=https' --tlsv1.2 "$base/$asset" --output "$temporary/$asset"
curl --fail --location --proto '=https' --tlsv1.2 "$base/sha256sums.txt" --output "$temporary/sha256sums.txt"
checksum=$(awk -v name="$asset" '$2 == name || $2 == "*" name { print $1 }' "$temporary/sha256sums.txt")
if ! printf '%s' "$checksum" | LC_ALL=C grep -Eq '^[a-fA-F0-9]{64}$'; then echo 'Invalid or ambiguous checksum manifest.' >&2; exit 1; fi
printf '%s  %s\n' "$checksum" "$asset" > "$temporary/check.txt"
if command -v sha256sum >/dev/null 2>&1; then
  (cd "$temporary" && sha256sum --check check.txt)
else
  (cd "$temporary" && shasum -a 256 --check check.txt)
fi
cp "$temporary/$asset" "$destination"
chmod 755 "$destination"
printf 'Installed Floci CLI %s at %s\n' "$version" "$destination"
