# MRN A-02 — local
Reimplementación de la topología A-01 de w129/hashcod-codespace (commit dadc56a28dcc284de22b5ddad20adce2e4933d6b, minired-runtime/mrn_a01.py). 9 nodos, 4 fases de entrada, 21 de transporte, dos receptores de 3 componentes y 16 unidades ocultas. Python entrena con Adam y PyTorch; C ejecuta inferencia; Java Swing presenta habilidades, probabilidades y reglas ULU/CIPA de revisión. A diferencia del original, los gradientes de las 25 conexiones se conservan. No es un reemplazo compatible con el servidor original.

Windows: instalar Python 3.10+, JDK 17+ y GCC (MinGW) en PATH. Ejecutar build.bat y después start.bat. Para entrenar con datos propios editar roles.json y ejecutar python train.py. Reiniciar Java después de entrenar. No se requiere conexión durante inferencia. El comportamiento de entrada de la interfaz es fijo a 0.5.

Linux: pip install -r requirements.txt; python train.py; gcc -O2 -Wall -Wextra neural.c -o neural -lm; javac Main.java; python test.py; java Main.

Exportación opcional: python train.py --onnx. El ONNX utiliza operadores adicionales y no se garantiza compatibilidad con el validador de Codespace. No se verificó la exportación ONNX ni la interfaz gráfica en Windows. Los ejemplos incluidos son sintéticos; la precisión de entrenamiento no mide generalización. No se implementan API remota, firma, feedback persistente ni despliegue.

ECC: metodología de planificación, separación de responsabilidades y verificación de regresión inspirada en https://github.com/affaan-m/ECC; no se ejecutó el harness ECC ni sus agentes. Pruebas realizadas en Linux: compilación C y Java, entrenamiento y paridad numérica Python/C en 12 ejemplos (tolerancia 1e-5).
