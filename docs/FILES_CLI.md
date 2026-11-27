# Terminal de Files (`hashcod-files`)

Debajo del panel **Files** y antes de «Ver planes de Hashcod Pro» está la píldora `hashcod-files · v1.0.0 · N archivos`
(diseño de NpmBadge de jalco-ui, MIT). Al abrirla: crear un token, el comando para listar y el comando para descargar.

```bash
npx -y https://hashcodcodespace.dev/npm/hashcod-files.tgz login hcf_…
npx -y https://hashcodcodespace.dev/npm/hashcod-files.tgz ls
npx -y https://hashcodcodespace.dev/npm/hashcod-files.tgz get "informe.pdf" --out descargas
npx -y https://hashcodcodespace.dev/npm/hashcod-files.tgz link "archivo de antes.pdf"
```

El paquete lo sirve la propia plataforma (`/npm/hashcod-files.tgz`, construido desde `cli/hashcod-files/` con el origen de la
plataforma dentro): no hace falta publicarlo en el registro de npm. Sin dependencias; Node 18 o superior; solo HTTPS.

## Solo tus archivos

La lista de la nube de Files es común a todas las cuentas (lo que protege cada archivo es su código). Por eso la plataforma
anota de quién es cada archivo:

- **Al subir** (`files.prepare` en `hashcod-shared-cloud.php`), el archivo queda vinculado a la cuenta con sesión y al período
  del navegador (`hashcod-files-cli-lib.php`, en el PostgreSQL compartido).
- **Archivos de antes** de esta función: `link "<nombre exacto>"` pide su código; si es correcto (es el que eligió quien lo
  subió), se vincula a tu cuenta.
- El terminal solo ve y descarga archivos vinculados a su cuenta; un archivo de otra cuenta responde «Ese archivo no es de tu cuenta».
- Descargar pide el código de cada archivo, igual que en la web (o `--code` / `HASHCOD_FILE_CODE`).

## Tokens

`hcf_` + 192 bits aleatorios; se guarda solo su SHA-256 y, cifrado, el período del navegador que lo creó (para descargar con las
mismas reglas que la web, renovándolo si caduca). Hasta 5 por cuenta, revocables desde la tarjeta; un token revocado deja de
funcionar en el terminal al instante. En el equipo se guarda en `~/.hashcod/files.json` (permisos 600).

API: `/api/files-cli` — web: `GET ?action=status`, `POST token.create | token.revoke`; terminal (Bearer): `GET ?action=whoami | files`,
`POST download | link`.

Prueba: `node tests/e2e/test_files_cli.js` (HTTPS real con router.php, PostgreSQL real, el paquete instalado con `npx` desde la
plataforma y el componente en la página; la nube de Files apunta a una dirección vacía para no tocar producción).
