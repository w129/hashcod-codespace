# Syntax-highlighting engines

Prism React Renderer 2.4.1 is used directly as the Prism namespace and preview renderer. Additional Bash, Ruby and Java grammars come from PrismJS 1.30.0 (MIT) and are wrapped in a function to keep Prism scoped instead of assigning a browser global.

Rainbow core, its pure utility functions and D/Scheme/Smalltalk grammars come from https://github.com/ccampbell/rainbow at revision 05892a8ebe7689ab3b9ab96cfc77414d8467e749 (package version 2.1.7, Apache-2.0). Changes: scoped imports, a local adapter implementing the original `Rainbow.extend` registration API, and removal of the unused worker-creation export from util. The tokenization core and language patterns retain their original algorithms. DOM scanning, `innerHTML` insertion, timers and Rainbow's nested worker creation are never used. The application runs these pure engines in its own bounded Worker, then translates recognized spans into plain text segments and class names; source identity is checked before rendering.

All engines operate locally. Syntax highlighting never executes the document or sends it to another origin.
