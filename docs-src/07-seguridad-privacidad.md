---
title: Seguridad y privacidad
description: Cómo protege la plataforma el acceso y qué datos guarda.
slug: seguridad-privacidad
---

# Seguridad y privacidad

## Sin cuentas para entrar

Para entrar no se crea una cuenta. En la **fase de entrada**, a cada visitante solo se le identifica por su **dirección IP**, y eso se hace con un identificador cifrado (hash con clave): **no se guarda la IP en claro** en el historial ni en los registros.

## La puerta de entrada

![Diagrama de la puerta de entrada: visita, historial, reglas y tres salidas](img/diagrama-puerta.svg)

Una puerta analiza el comportamiento reciente de cada IP (por ejemplo, un exceso de peticiones o sondeos de rutas) y decide: **dejar pasar**, **pedir verificación** o **sacar la IP** temporalmente. Las redes compartidas (oficinas, datos móviles) cuentan con una regla que reduce los falsos positivos, y siempre existe una forma de levantar un bloqueo.

## Qué se registra de cada visita

Para diagnosticar la plataforma se guarda **un registro por visita** con: la hora, el identificador cifrado, la decisión de la puerta, una ruta de entrada simplificada (sin parámetros), una familia de navegador (por ejemplo, *chrome* o *firefox*) y cómo respondió la plataforma (estado, tiempo y memoria). **No se guardan**: tu IP en claro, el User-Agent completo, cookies, cabeceras, parámetros de la URL ni el contenido que escribes. Los registros se **borran a los 30 días**.

## Telemetría de uso

La plataforma cuenta **cuántos clics y teclas** (solo el número, nunca cuáles), cuántas ejecuciones de código y errores hay en tu sesión, para aprender cuándo una sesión termina bien. Se respeta la señal **No rastrear (Do Not Track)** y puedes desactivarla con `localStorage.hashcod_neural_optout = "1"`.

## Dónde corre todo

![Arquitectura: navegador, dos réplicas, Redis y PostgreSQL](img/diagrama-arquitectura.svg)

## Tus claves

Las claves de proveedores de IA que introduces se guardan **selladas** y por un tiempo limitado; la plataforma nunca las muestra de vuelta.

## Más información

La política completa está en [/privacy](/privacy). Si encuentras un problema de seguridad, escríbenos por los canales de [Soporte](soporte) antes de publicarlo.
