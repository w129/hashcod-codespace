#!/usr/bin/env bash
# Stand-in for `java -jar opendataloader-pdf-cli.jar` (tests/test_pdf_extract_gateway.php): what it writes depends on the input.
if [ "$1" = "-version" ]; then echo 'openjdk version "21"' >&2; exit 0; fi
args=(); seen=0; out=""; formats=""
for a in "$@"; do
  if [ $seen = 1 ]; then args+=("$a"); fi
  [ "$a" = "-jar" ] && seen=1
done
prev=""
for a in "$@"; do
  [ "$prev" = "--output-dir" ] && out="$a"
  [ "$prev" = "--format" ] && formats="$a"
  prev="$a"
done
input="${@: -1}"
kind=$(head -c 40 "$input" | tr -d '\0' | sed -n 's/^%PDF-\([a-z]*\).*/\1/p')
[ "$kind" = "fail" ] && exit 3
[ "$kind" = "empty" ] && exit 0
argline="${args[*]:1}"   # after the jar path, with the per-run temporary paths replaced
argline="${argline//$input/IN}"; argline="${argline//$out/OUT}"
for f in ${formats//,/ }; do
  case $f in
    pdf) printf '%%PDF-1.7 annotated \x00\x01\xff %s' "$kind" > "$out/input_annotated.pdf" ;;
    json) if [ "$kind" = "nopages" ]; then printf '{"pages":[]}' > "$out/input.json"; else printf '{"number of pages": "3", "kind": "%s", "título": "ñ/€"}' "$kind" > "$out/input.json"; fi ;;
    markdown) printf '# Título\n\nargs: %s\n' "$argline" > "$out/input.md" ;;
    html) printf '<p>%s</p>\n' "$kind" > "$out/input.html" ;;
    text)
      if [ "$kind" = "big" ]; then
        # 3 MiB minus one byte of "a", then "€" (3 bytes) and more: the cut at 3 MiB lands inside a character
        { head -c 3145727 /dev/zero | tr '\0' 'a'; printf '€ tail\n'; } > "$out/input.txt"
      elif [ "$kind" = "badutf" ]; then
        printf 'ok \xed\xa0\x80 \xf4\x90\x80\x80 \xff end \xe2\x80\xa8 \x01' > "$out/input.txt"
      else
        printf 'texto: %s\n' "$argline" > "$out/input.txt"
      fi ;;
  esac
done
exit 0
