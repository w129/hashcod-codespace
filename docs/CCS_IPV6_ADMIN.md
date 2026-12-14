# CCS en el admin y servidores IPv6 en el dominio

El programa del paquete CCS (`tools/ccs/#!prcom.py`, la misma terminal `#!ccs`) está en el panel:

**Hashcod Admin → CCS** (`/hashcod-admin#ccs`).

Ahí se escribe en la terminal. Un `ipv6 #1` (o `coffee #1`), después de listar un repositorio, no abre un socket en `::1`. Publica la página del commit en el dominio:

`https://hashcodcodespace.dev/ipv6/{dirección}`

`/ipv6` lista los servidores publicados. Solo el administrador entra (la misma sesión que el panel). La página lleva el MCSI de la plataforma y, debajo, OpencriptG del admin (`/admin/opencriptg/`).

## Qué se guarda

En `data_storage/ccs-ipv6/` (no se versiona): la lista de commits de la terminal, la carpeta de trabajo de git y cada página (`pages/{dirección}/page.html`, el `.coffee`, el `.yaml` y el favicon).

## Escritorio

Es el mismo PHP. Hace falta `python3` en el PATH (o `CCS_PYTHON` apuntando al ejecutable). Si no está, la terminal lo dice y las páginas ya publicadas siguen abriéndose. En el escritorio la URL usa el host local (`http://127.0.0.1:…/ipv6/…`), no el dominio público.
