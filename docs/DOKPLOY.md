# Dokploy en el admin — plataformas de los usuarios por cuenta DNI

**Dónde:** panel de administrador, última entrada del menú: **Dokploy** (`/hashcod-admin#dokploy`), con el icono original de Dokploy.
**Para qué:** crear y lanzar las plataformas de los usuarios. Cada cuenta DNI tiene su propio proyecto en Dokploy.

## Qué es y qué no es

[Dokploy](https://github.com/Dokploy/dokploy) (Apache-2.0) es una plataforma de despliegue que se instala en **un servidor propio con
Docker**. No corre dentro de esta aplicación ni dentro de Railway: esta sección es el **control remoto** de tu Dokploy a través de su
API. Sin un Dokploy conectado, la sección muestra los pasos para conectarlo y no ofrece acciones.

## Conectarlo

1. Instala Dokploy en un servidor (VPS) siguiendo su documentación y ponle una dirección **https**.
2. En Dokploy: **Settings › API Keys** → crea una clave.
3. En Railway, variables del servicio (nunca por chat):

| Variable | Valor |
|---|---|
| `DOKPLOY_URL` | Dirección https de tu Dokploy, p. ej. `https://dokploy.tudominio.com` (http se rechaza) |
| `DOKPLOY_API_KEY` | La clave del paso 2 |
| `DOKPLOY_APPS_DOMAIN` | Opcional. Un dominio cuyo comodín `*.dominio` apunte al servidor de Dokploy; cada plataforma recibe `nombre-XXXX.dominio` con https y certificado automático |

## Qué se puede hacer

- Ver todas las cuentas DNI (buscar por número), su proyecto y sus plataformas con estado: Sin desplegar, Desplegando, En línea, Con error.
- **Nueva plataforma** para una cuenta, desde un **repositorio Git https público** (rama, carpeta, tipo de construcción: Nixpacks,
  Dockerfile, Railpack, estático o buildpacks) o una **imagen de Docker pública**, con su puerto. Se crea y arranca el primer despliegue.
- **Desplegar / Volver a desplegar, Detener, Iniciar y Eliminar** cada plataforma.
- Hasta 8 plataformas por cuenta.

## Cómo funciona

`admin-dokploy-lib.php` · ruta `/api/admin/dokploy` (detrás de `adminRequire()`) · vista `center-empty-state-build/admin/DokployView.jsx`.

Llamadas a Dokploy (nombres y campos tomados del `openapi.json` de su repositorio; cabecera `x-api-key`):

| Paso | Operación |
|---|---|
| Proyecto de la cuenta (`dni-XXXX-XXXX-XXX`) | `project.create`, `project.one`, `project.all` |
| Plataforma | `application.create` (en el entorno del proyecto) |
| Origen | `application.saveGitProvider` + `application.saveBuildType`, o `application.saveDockerProvider` |
| Dirección | `domain.create` (https, Let's Encrypt) |
| Ciclo | `application.deploy`, `redeploy`, `stop`, `start`, `delete` |

Qué cuenta es dueña de qué proyecto y plataforma se guarda en la base de datos de constancias (`admin_dokploy_projects`,
`admin_dokploy_apps`), compartida por las réplicas.

## Seguridad

- La clave de Dokploy vive solo en el servidor; la página nunca la recibe.
- Solo **https** hacia Dokploy, sin seguir redirecciones.
- Antes de cualquier acción se comprueba que la plataforma está registrada a esa cuenta **y** está dentro del proyecto de esa cuenta
  en Dokploy: un identificador viejo o falsificado no toca nada más del servidor.
- Repositorios: solo `https://` públicos, sin usuario ni contraseña en la dirección, sin IPs ni nombres internos. Imágenes: solo el
  formato de nombre de Docker. Nada de eso se interpreta como comando.
- Si un paso de la creación falla, la aplicación a medio hacer se borra de Dokploy.
- Eliminar pide la prueba de passkey por acción cuando la doble entrada del admin está armada.
- Cada creación, despliegue, parada y eliminación queda en el registro encadenado del admin.
- Los errores de Dokploy se traducen; su texto interno no llega a la página.

## Lo que no incluye todavía

- Repositorios privados, variables de entorno, bases de datos y servicios Compose: se gestionan en el propio Dokploy.
- Registros (logs) de despliegue en la página.
- Que el usuario gestione su plataforma desde su cuenta: por ahora lo hace el administrador.
- Límites de CPU y memoria por plataforma.

## Verlo funcionar con un Dokploy real, gratis

`.github/workflows/dokploy-e2e.yml` (Actions › «Dokploy real de punta a punta» › Run workflow). En un runner desechable de GitHub:

1. instala Dokploy con su instalador oficial (versión fijada, por defecto v0.31.0);
2. crea su primer administrador y una clave de API, igual que su panel (`/api/auth/sign-up/email`, `user.createApiKey`);
3. le pone delante un frente https en 127.0.0.1;
4. pasa **el mismo código del admin** (`admin-dokploy-lib.php`, sin cambios) por `scripts/dokploy-e2e/run.php`: proyecto de una
   cuenta DNI → plataforma desde `nginx:1.27-alpine` → espera a «En línea» → la abre por https a través del Traefik de Dokploy →
   detener → iniciar → volver a desplegar → otra cuenta no puede tocarla → eliminar.

El resumen de la ejecución muestra cada paso con su tiempo. Límites honestos: en el runner no hay DNS para el dominio de prueba
ni Let's Encrypt, así que el paso https usa el certificado por defecto de Traefik; en producción el certificado es real.
En un repositorio **privado** gasta minutos de Actions (≈10 por ejecución); en uno público es gratis.

## Pruebas

```bash
php tests/security/test-admin-dokploy.php
```

Usa un Dokploy simulado que exige el contrato real de la API (`tests/fixtures/dokploy-openapi-contract.json`: método, campos
obligatorios y campos aceptados de cada operación). **No se ha probado contra un Dokploy real.** La vista se prueba en
`tests/e2e/test_admin_dashboard_browser.js`.
