# MRN en el Admin y MRN A-02

## Admin › MRN
Registro de **todas** las mini redes neuronales creadas en la plataforma, cada una con la cuenta a la que pertenece
(`center-empty-state-build/admin/MrnView.jsx` → `GET/POST /api/admin/minired` → servicio privado `minired-runtime`,
`/internal/minired/admin/*`).

- **Se guardan solas**: cada MRN que una cuenta sube (`/api/minired/package`) o entrena (`/api/minired/entrenar-mrn-a01`)
  queda en `hashcod_minired.models` con su cuenta, origen, arquitectura, precisión y fecha. Antes solo existía la MRN activa
  de cada cuenta (`active_pairs`) y cada nueva borraba la anterior. Las MRN activas que ya existían se copian una vez al
  registro con origen «Anterior al registro».
- **Ver**: cuenta (correo), roles, skills, precisión, versión, si está en uso; descargar el ONNX y su `metadata.json`.
- **Filtrar** por cuenta («Ver todas las de esta cuenta») o buscar por correo, nombre o arquitectura.
- **Asignar a una cuenta**: copia la MRN elegida a la cuenta destino, que pasa a usarla en sus predicciones; queda
  registrada como «Asignada» y su MRN anterior sigue en el registro. Comprueba que la cuenta existe y que su correo
  coincide, pide la prueba de acción del administrador (`minired-assign`) y se anota en el registro de actividad.

**Traslado de la base** (`php scripts/db-move.php --minired --from-env`, de `HASHCOD_MINIRED_DB_MOVE_FROM` a
`HASHCOD_MINIRED_DATABASE_URL`): el historial completo de `hashcod_minired.models` viaja con el resto y se verifica fila a
fila y byte a byte. Si el origen es anterior al registro (sin esa tabla), sus MRN activas quedan registradas en el destino
como «Anterior al registro». Repetir el traslado no hace nada; `--verify` avisa si la base vieja recibió filas después.

## MRN A-02 (entrenamiento en el servidor)
`minired-runtime/mrn_a01.py` entrena ahora la variante **A-02**: misma topología A-01 (9 nodos, 4 + 21 conexiones,
2 receptores, 16 unidades ocultas) y mismo ONNX compatible con el validador, pero con gradiente en las 25 puertas.
En A-01 cada puerta se reconstruía como hoja nueva del grafo (`tape.leaf(gammas.data[...])`), lo que cortaba su
gradiente: las 4 puertas de entrada no aprendían y las 21 de transporte solo sentían el término L1. La operación
`Tape.pick` conserva ese gradiente. Los metadatos dicen `arquitectura: "MRN A-02"` y `topologia: "mrn_a02"`.

También se corrigió la ruta del entrenamiento: el PHP llamaba a `/internal/minired/train_mrn_a01`, que no existe
(404); ahora llama a `/internal/minired/mrn-a01/entrenar`.

El paquete local de escritorio A-02 (PyTorch + inferencia en C + interfaz Java) está en `tools/mrn-a02/` tal como se
entregó; su README explica cómo compilarlo en Windows o Linux. No es el servidor: es la versión local.

Pruebas: `python -m unittest tests/test_mrn_a01.py tests/test_minired_registry.py tests/test_minired_runtime.py`
(con `MINIRED_TEST_DATABASE_URL=postgresql://…/algo_test` corren también las de PostgreSQL) y `php tests/test_minired_api.php`.
