# hashcod-files

Tus archivos de **Files** (Hashcod Codespace) desde el terminal (cmd, PowerShell, Terminal). Solo ves los archivos de tu
cuenta; para descargar uno se pide su código, el mismo que en la web.

```bash
npx -y https://hashcodcodespace.dev/npm/hashcod-files.tgz login hcf_…     # el token se crea en Files › Terminal
npx -y https://hashcodcodespace.dev/npm/hashcod-files.tgz ls
npx -y https://hashcodcodespace.dev/npm/hashcod-files.tgz get "informe.pdf" --out descargas
```

O instálalo una vez: `npm i -g https://hashcodcodespace.dev/npm/hashcod-files.tgz` y usa `hashcod-files ls`.

- `link "<nombre>"` vincula a tu cuenta un archivo que subiste antes de usar el terminal (demuestras que es tuyo con su código).
- `--json` para scripts; `--code` o `HASHCOD_FILE_CODE` para no preguntar el código; `HASHCOD_TOKEN` en lugar de `login`.
- El token se guarda en `~/.hashcod/files.json` (solo para tu usuario). `logout` lo borra; revócalo en Files › Terminal.
- Solo HTTPS. Sin dependencias. Node 18 o superior.
