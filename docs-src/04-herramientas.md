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

![Backend: estado de los servicios y tareas programadas](img/captura-backend.png)

Un panel con el **estado en vivo** del servidor. Muestra si están **operativos** el almacenamiento, el espacio en disco, la base de constancias, la criptografía y las copias externas, con el tiempo de respuesta de cada comprobación; puedes **actualizar a mano** o dejar la actualización cada 15 segundos. Los componentes obligatorios ponen el servidor en «no disponible» si fallan; los opcionales solo lo dejan «degradado». También enlaza las **comprobaciones de salud** públicas (`/health/live`, `/health/ready` y `/health/startup`).

Más abajo están las **tareas programadas** (por ejemplo, vaciar la cola de copias externas de las constancias o borrar vistas previas de diagramas caducadas), con un botón **Ejecutar ahora** en cada una. Usa patrones de Farm.js (MIT): `after()`, health y cron, implementados en PHP.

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

## Hashcod Craft

![Hashcod Craft: procesador de textos con cinta de opciones, estilos y panel de navegación](img/captura-wordcraft.png)

Procesador de textos con el flujo de trabajo de Word: **cinta de opciones** (Inicio, Insertar, Dibujar, Diseño, Disposición, Referencias, Correspondencia, Revisar, Vista y Ayuda), **galería de estilos** con vista previa, **panel de navegación** por encabezados, reglas, tablas, **control de cambios** y comentarios. Abre y guarda **.docx**. Se basa en **WordCraft** (MIT o Apache-2.0, equipo ArtCraft) compilado a WebAssembly: **tus documentos se quedan en tu navegador y nada sale de tu equipo**. El **Autoguardado** (interruptor arriba a la izquierda) empieza **apagado**: mientras lo tengas encendido, tus documentos se guardan en la nube de la plataforma (hasta 25 documentos de 25 MB) y, cuando cierres y vuelvas a entrar, el último reaparece donde lo dejaste (con el cursor y el desplazamiento). Todos están en **Archivo › Abrir › Hashcod cloud**, donde también puedes borrarlos y crear un **código de recuperación** para traerlos a otro navegador. Incluye **1300 tipografías** adicionales (sans, serif, monoespaciadas, decorativas y manuscritas, todas de licencia libre) que se descargan solo la primera vez que lo abres (unos 50 MB). La pestaña **mrn** (a la izquierda de Ayuda) es el primer paso de las mini redes neuronales: **Start learning** guarda lo que escribes en una **memoria temporal** de esa pestaña del navegador (hasta 20 000 caracteres; empieza apagada, no guarda lo que pegas y se borra al cerrar el editor), el recuadro **Intermediary process** muestra cuánto lleva y deja ver, borrar o detener lo guardado, y el botón de **WhatsApp** abre el chat de DIKTATCART para pedir la implementación de tu red; el mensaje solo lleva los dos recuentos, nunca tu texto. Todavía no entrena ninguna red: solo reúne la memoria y gestiona el pedido. Necesita un navegador con WebGPU o WebGL2.

## Vision

Cámara con detección de objetos, tabla de registro y grabación.

## Formularios PSOT

![Formularios PSOT: 100 formularios por categoría con vista previa y descarga en PDF](img/captura-formularios-psot.png)

Una biblioteca de **100 formularios rellenables** de Hashcod, con buscador y vista previa. Están agrupados por categorías: *Cuenta de usuario* (2), *Identidad y llaves* (10), *Consentimientos y políticas* (12), *Autoría y declaraciones* (12), *Modelos, datasets y prompts* (18), *Bitácora y trazabilidad* (12), *Licencias y cesiones* (12), *Verificación y disputas* (12) y *Privacidad, seguridad y auditoría* (10). Se ven en pantalla tal como son y se **descargan en PDF**.

## Anatomy

Herramienta basada en **wheresryan22/anatomy** (MIT). La pestaña **Galería** muestra 7 de las figuras isométricas del proyecto (un indicador de cuadrante, un pulsador, una computadora de escritorio, un gabinete arcade, el motor Raptor 2, un tanque de ondas y un dial de combinación), funcionando con su propio código original: desármalas, arrástralas o escribe en ellas según cada figura. La misma galería incluye **20 objetos cotidianos propios** (engrapadora, timbre, cámara, lámpara de mesa, persiana, cajonera y otros) construidos con la misma matemática de proyección y sombreado isométrico, cada uno con un mecanismo real de presión o deslizamiento que respondes con el cursor. La pestaña **Generador** le pide a una IA (tu propia clave, compartida con Cuaderno de IA y Diagramas) que describa una figura nueva a partir de tu idea; el modelo solo elige etiquetas, colores y conexiones dentro de un formato fijo, y la plataforma la dibuja con la misma geometría isométrica real del proyecto, con lectura al pasar el cursor por cada módulo.

## OpenCode

Un agente de ingeniería de software con el diseño real de **anomalyco/opencode**: cabecera de sesión, líneas de herramienta con `*` y `→`, y un modo **Build** en azul. Pide lo que necesites en lenguaje natural; el agente llama a sus propias herramientas (`bash`, `read`, `write`, `edit`, `list`, `glob`, `grep`) para explorarlo, cambiarlo y comprobarlo. Esas herramientas corren en la **misma máquina Linux dentro de tu pestaña** que usa Hashcod Bash (reutiliza su misma imagen ya descargada): ningún comando ni archivo llega a la plataforma. Disponible para cualquier periodo activo, gratis o Pro.

Por defecto usa un **modelo de IA pequeño y gratis que corre en tu propio navegador** (necesita WebGPU; la primera vez descarga unos 2,3 GB, que quedan en caché). Es más limitado que un modelo grande real, así que si prefieres más calidad puedes conectar tu propia clave de API (la misma que Cuaderno de IA, Diagramas, Anatomy o Espacio de agentes) desde el mismo panel.

Tiene **memoria persistente** (botón 🧠 de la cabecera): el agente guarda notas entre sesiones con su herramienta `remember`, y tú puedes verlas o editarlas a mano. Los **skills** son procedimientos propios que guardas una vez (nombre, descripción y pasos) y el agente reutiliza con `use_skill` cuando se los pides.

¿Prefieres usar el chat de IA que ya tienes (Claude Desktop, Cursor…) en vez de pegar una clave? Puedes conectarlo sin clave por **MCP**: corre en tu equipo el servidor local [`mcp/hashcod-agent`](https://github.com/w129/hashcod-codespace/tree/main/mcp/hashcod-agent) (el mismo que usa cualquier agente de IA para manejar la plataforma) y pídele que abra OpenCode y escriba en su chat. No se monta ningún servidor nuevo en la plataforma: todo pasa por tu propio navegador.

## Analizador de PDF

Extrae el contenido de un PDF y puede publicar el resultado en **Files**.

## Files

Tu almacenamiento en la nube dentro de la plataforma. Se puede **bloquear** con un token de desbloqueo y admite importar y exportar carpetas de tu equipo.
