$ErrorActionPreference = 'Stop'
$toolRoot = $PSScriptRoot
New-Item -ItemType Directory -Force -Path "$toolRoot/bin", "$toolRoot/runtime/ruby" | Out-Null
Push-Location "$toolRoot/go"
try {
    go build -buildvcs=false -trimpath -ldflags="-s -w" -o ../bin/hashcod-markdown.exe .
    if ($LASTEXITCODE -ne 0) { throw 'Markdown Go coordinator build failed.' }
} finally { Pop-Location }
python "$toolRoot/install_presenterm.py"
if ($LASTEXITCODE -ne 0) { throw 'Verified Rust presenterm installation failed.' }
python -m pip install -r "$toolRoot/python/requirements.txt" -c "$toolRoot/python/constraints.txt" pyinstaller==6.16.0
if ($LASTEXITCODE -ne 0) { throw 'Markdown conversion dependencies failed.' }
python -m PyInstaller --noconfirm --clean --onedir --collect-all markitdown --collect-all magika --copy-metadata markitdown --name converter --distpath "$toolRoot/bin" --workpath "$env:RUNNER_TEMP/markdown-converter-build" --specpath "$env:RUNNER_TEMP" "$toolRoot/python/convert.py"
if ($LASTEXITCODE -ne 0) { throw 'Markdown converter packaging failed.' }
python "$toolRoot/collect_licenses.py"
if ($LASTEXITCODE -ne 0) { throw 'Markdown dependency notice collection failed.' }
if (Test-Path "$toolRoot/runtime/converter") { Remove-Item "$toolRoot/runtime/converter" -Recurse -Force }
Move-Item "$toolRoot/bin/converter" "$toolRoot/runtime/converter" -Force
$rubyPrefix = ruby -rrbconfig -e "print RbConfig::CONFIG.fetch('prefix')"
if ($LASTEXITCODE -ne 0) { throw 'Ruby prefix detection failed.' }
Copy-Item -Path "$rubyPrefix/bin", "$rubyPrefix/lib" -Destination "$toolRoot/runtime/ruby" -Recurse -Force
Get-ChildItem -LiteralPath $rubyPrefix -File | Where-Object { $_.Name -match '^(COPYING|LICENSE|BSDL|LEGAL)' } | Copy-Item -Destination "$toolRoot/runtime/ruby" -Force
gem install bundler -v 2.6.9 --no-document
if ($LASTEXITCODE -ne 0) { throw 'Markdown Bundler installation failed.' }
$env:BUNDLE_GEMFILE = "$toolRoot/ruby/Gemfile"
$env:BUNDLE_PATH = "$toolRoot/runtime/ruby/bundle"
try {
    bundle install
    if ($LASTEXITCODE -ne 0) { throw 'Markdown lint gem installation failed.' }
    $rubyVersion = ruby -rrbconfig -e "print RbConfig::CONFIG.fetch('ruby_version')"
    Move-Item "$toolRoot/runtime/ruby/bundle/ruby/$rubyVersion" "$toolRoot/runtime/ruby/gems" -Force
    Remove-Item "$toolRoot/runtime/ruby/bundle" -Recurse -Force
} finally { Remove-Item Env:BUNDLE_GEMFILE, Env:BUNDLE_PATH -ErrorAction SilentlyContinue }
$env:MARKDOWN_TOOLS_ROOT = $toolRoot
$env:MARKDOWN_PRESENTERM_BIN = "$toolRoot/bin/presenterm.exe"
$env:MARKDOWN_CONVERTER_BIN = "$toolRoot/runtime/converter/converter.exe"
$env:MARKDOWN_RUBY_BIN = "$toolRoot/runtime/ruby/bin/ruby.exe"
$env:MARKDOWN_MDL_SCRIPT = "$toolRoot/runtime/ruby/gems/gems/mdl-0.18.1/bin/mdl"
$env:GEM_HOME = "$toolRoot/runtime/ruby/gems"
$env:GEM_PATH = $env:GEM_HOME
python "$toolRoot/test_native.py"
if ($LASTEXITCODE -ne 0) { throw 'Packaged Markdown native tools regression failed.' }
