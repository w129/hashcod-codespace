#!/usr/bin/env bash
# Compila el verificador Java y lo empaqueta con ZXing core 3.5.3 (Apache-2.0) en un único JAR.
# SHA-1 de core-3.5.3.jar en Maven Central: ca1349214a356cd7958651b2d5a0e1f3811a9c4b
set -euo pipefail
cd "$(dirname "$0")"
echo "ca1349214a356cd7958651b2d5a0e1f3811a9c4b  lib/zxing-core-3.5.3.jar" | sha1sum -c -
rm -rf build && mkdir -p build/classes
(cd build/classes && jar xf ../../lib/zxing-core-3.5.3.jar && rm -rf META-INF)
javac --release 11 -Xlint:all -Werror -cp lib/zxing-core-3.5.3.jar -d build/classes $(find src -name '*.java')
jar --create --file ../../runtime/opencriptg-java-verifier.jar --main-class ocg.Verifier -C build/classes .
rm -rf build
echo "OK runtime/opencriptg-java-verifier.jar"
