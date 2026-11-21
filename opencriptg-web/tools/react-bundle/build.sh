#!/usr/bin/env bash
# Regenera web/react.min.js (React + ReactDOM, versión fijada en package-lock.json) sin CDN.
set -euo pipefail
cd "$(dirname "$0")"
npm ci --silent
V=$(node -p 'require("react/package.json").version')
{ printf '/*\n React v%s + ReactDOM v%s (react, react-dom, react-dom/client, scheduler)\n Copyright (c) Meta Platforms, Inc. and affiliates.\n This source code is licensed under the MIT license found in the\n LICENSE file in the root directory of this source tree.\n Empaquetado local con esbuild para OpencriptG Desktop: expone window.React y window.ReactDOM.\n*/\n' "$V" "$V"
  ./node_modules/.bin/esbuild entry.js --bundle --minify --format=iife --define:process.env.NODE_ENV='"production"' --legal-comments=none --target=chrome100; } > ../../web/react.min.js
cp node_modules/react/LICENSE ../../web/react-LICENSE.txt
echo "OK web/react.min.js (React $V)"
