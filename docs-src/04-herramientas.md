---
title: Herramientas
description: Qué hace cada herramienta del Toolbook.
slug: herramientas
---

# Herramientas

> Las descripciones están basadas en lo que cada herramienta hace hoy. Algunas requieren Hashcod Pro; la plataforma te lo indica al abrirlas.

## Cuaderno de IA

![Cuaderno de IA: proveedor, modelo, clave de API y fuentes de Files](img/captura-cuaderno-ia.png)

Un cuaderno para **preguntar a una IA sobre tus propios archivos**. Eliges el **proveedor** (por ejemplo, Anthropic), el **modelo** y pegas **tu clave de API**; marcas la autorización de envío y pulsas *Validar y guardar clave*. La clave se cifra y se guarda **30 minutos en tu navegador** y no se muestra de nuevo; las llamadas consumen **tu** cuota del proveedor.

Después eliges hasta **8 fuentes de Files** y usas atajos como *Resumen*, *Puntos clave*, *Guía de estudio* y *Glosario*, o escribes tu pregunta abajo. Requiere el periodo Pro.

## drawDB

![drawDB: tablas, relaciones y barra de herramientas del diagrama](img/captura-drawdb.png)

Editor visual de **diagramas de bases de datos**: tablas, vistas y relaciones, con *Archivo*, *Editar*, *Ver*, *Configuración* y *Ayuda*. Tus diagramas **se guardan en tu navegador**; *Copia en Files* los lleva a tu cuenta (web y escritorio) y *Restaurar copia* los recupera. Incluye **Compartir** y se puede abrir en una pestaña nueva. Se ejecuta **sin conexiones externas**. Es software libre (licencia AGPL-3.0), con el código fuente de esta versión enlazado al pie. Está disponible para cualquier periodo activo, gratis o Pro.

## Diagramas

![Diagramas: tipo de diagrama, tema, nodos y vista previa](img/captura-diagramas.png)

Constructor de diagramas **que funciona sin IA**: eliges un *tipo de diagrama* (por ejemplo, Arquitectura), un tema (*Claro*, *Oscuro* o *Editorial*), rellenas título, nodos y conexiones, y ves la **vista previa** al instante (zoom 100, 75 o 50 %). Hay pestañas para *Construir*, *Crear con IA (opcional)*, *Galería* y *Editor*. Puedes exportar a **HTML, SVG o PNG** o **publicarlo en Files**. Hay muchos tipos: ER, esquema de base de datos, clases UML, Venn, explotado y axonométrico, swimlane, despliegue, anidado, matriz de seguridad, kanban, story map y recorrido de usuario. Se basa en la skill *diagram-design* (licencia MIT, de Cathryn Lavery).

## Backend

Panel con el **estado en vivo** del backend de tu espacio y ejecución de tareas (comprobación de salud, tareas diferidas y programadas).

## Empaquetador

![Empaquetador: archivos de Files, formato y opciones](img/captura-empaquetador.png)

Reúne **archivos de Files** en un único documento pensado para dárselo a una IA (inspirado en *Repomix*, licencia MIT). Eliges el **formato** (por ejemplo, XML) y opciones: quitar comentarios, comprimir código (solo estructura), quitar líneas vacías, numerar líneas y **ocultar secretos** (claves, tokens y contraseñas; viene activado). Puedes añadir instrucciones para la IA. Verás el tamaño en **tokens** (una estimación: unos 4 caracteres por token) y los secretos encontrados. Cada archivo pide su código y **se lee en tu navegador: nada se sube**.

## Espacio de agentes

![Espacio de agentes: sesiones, proyectos, archivos y chat con el agente](img/captura-espacio-agentes.png)

Un espacio de trabajo con **proyectos** y **sesiones**, un **agente con herramientas** (modo *Agente*, *Auto*), un panel de **archivos** del proyecto y **planificación**. Eliges el modelo en la parte inferior. Usas tu propio proveedor de IA: tú pagas tu uso. Está basado en *PI-Desktop*.

## Hashcod Bash

![Hashcod Bash arrancando: un Bash real dentro de una máquina Linux en tu pestaña](img/captura-hashcod-bash.png)

Un **Bash real (Bash 5 con bash-it)** que se ejecuta en una **máquina Linux dentro de tu pestaña del navegador**: los comandos **no tienen acceso a la plataforma** ni se ejecutan en el servidor. La primera vez se descargan unos **25 MB**, que se guardan en caché para que las siguientes aperturas sean rápidas. Si prefieres ejecutar en tu propio equipo, hay un **agente local opcional**: se empareja con un token y solo escucha en tu máquina.

## Constructor visual

![Constructor visual: páginas, paleta de elementos, vista previa y panel de la página](img/captura-constructor-visual.png)

Constructor de **sitios web sin código**. A la izquierda eliges qué **añadir** (secciones, contenedores, 2, 3 o 4 columnas, pestañas, carrusel, títulos, párrafos, enlaces, botones, imágenes y más de 45 elementos y secciones), consultas la **estructura** y el **diseño**. En el centro ves la página y puedes cambiar entre **escritorio, tablet y móvil**; a la derecha editas el **contenido, el estilo y las opciones avanzadas** del elemento seleccionado. Arriba tienes **Probar**, deshacer y rehacer, **Versiones**, **Compartir**, **Comentarios** (enlaces de revisión) y **Publicar**. El trabajo se **guarda en la nube** como borrador y cuenta contra tu cuota de almacenamiento (la barra inferior muestra lo usado, por ejemplo 0,01 MiB de 10 MiB). Los vídeos y mapas incrustados solo admiten orígenes permitidos.

## Escáner OCR

![Escáner OCR: añadir páginas, reconocer y descargar un PDF con texto seleccionable](img/captura-escaner-ocr.png)

Convierte **fotos y escaneos de páginas en un PDF con texto seleccionable** en tres pasos: **añade páginas** (elige imágenes o un PDF, usa la **cámara en vivo** o una **foto con el móvil**; también puedes pegar con *Ctrl* + *V*), **reconoce** y **descarga**. Admite hasta **40 páginas** (imágenes de 25 MB, PDF de 60 MB) y **reconoce 14 idiomas**. Usa **Tesseract OCR** (Apache-2.0) compilado a WebAssembly: las imágenes, el texto y el PDF **se quedan en tu navegador y nada sale de tu equipo**.

## Vision

Cámara con detección de objetos, tabla de registro y grabación.

## Analizador de PDF y formularios PSOT

El analizador extrae contenido de PDF y puede publicar el resultado en **Files**. La biblioteca PSOT ofrece **100 formularios PDF** con vista previa y descarga.

## Files

Tu almacenamiento en la nube dentro de la plataforma. Se puede **bloquear** con un token de desbloqueo y admite importar y exportar carpetas de tu equipo.
