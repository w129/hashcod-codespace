# Resolve only the locked gems installed into the Linux image.
require 'rbconfig'
require 'rubygems'
Gem.use_paths('/opt/markdown-ruby/ruby/' + RbConfig::CONFIG['ruby_version'])
load Gem.bin_path('mdl', 'mdl', '0.18.1')
