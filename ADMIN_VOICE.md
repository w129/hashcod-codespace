# Entrada de administrador con voz

**Decisión del dueño: la voz es la entrada.** En la pantalla de cuentas, la pestaña **Voz** (a la derecha de "Crear cuenta") pide el micrófono, no un archivo: **red autorizada → voz**. La CodeKey sigue existiendo por el botón "Increase the HVV" y, con el flag activo, también termina pidiendo la voz. Desactivada por defecto (`HASHCOD_ADMIN_VOICE` sin definir = comportamiento anterior).

## Qué hace cada pieza
- **Whisper** ([openai/whisper](https://github.com/openai/whisper), MIT) solo *transcribe*: comprueba que se dijo la frase aleatoria del desafío. No identifica personas.
- **SpeechBrain ECAPA-TDNN** (Apache-2.0) compara el timbre de la grabación con la huella de voz del administrador (coseno; umbral `HASHCOD_VOICE_THRESHOLD`, 0.45 por defecto).
- Ambas condiciones deben cumplirse. Un solo mensaje genérico al fallar (no revela cuál falló).

## Flujo
1. `POST /api/admin-device/voice-challenge` (solo desde la red autorizada) → frase de 5 palabras al azar (CSPRNG) + token firmado de 2 min atado a la IP. (La ruta de la CodeKey, `verify`, con el flag activo solo entrega una cookie `stage1` y también termina aquí.)
2. El navegador graba 7 s.
3. `POST /api/admin-device/voice-verify` (multipart: `token`, `audio` ≤ 768 KB) → ffmpeg lo convierte a WAV 16 kHz (máx. 10 s) → `scripts/voice_gate.py check`.
4. Éxito → misma sesión y ticket de 10 min de siempre. 5 fallos en 15 min bloquean la voz para esa IP.

Fail-closed: con el flag activo, si falta la huella, el motor o ffmpeg, **nadie entra** (no hay vuelta atrás a solo-CodeKey: con el flag activo la CodeKey sola ya no abre nada). Escritorio (puente loopback) no cambia.

## Velocidad: menos de 1 s para el veredicto
Medido con el servidor real (router PHP + motor real, grabaciones de 7 s con silencios): **0.77–0.87 s** desde que se envía el audio hasta la respuesta, también en el primer intento tras arrancar el motor en frío.
- Al pedir la frase, PHP arranca en segundo plano `scripts/voice_gate.py serve` (socket unix privado 0600 en `data_storage/security/voice.sock`). El socket solo existe cuando los modelos ya cargaron y se calentaron, así que "conectable" = "listo".
- **Sin esperas muertas:** el motor se pre-calienta en cuanto la pantalla de acceso consulta el estado desde la red autorizada (solo esa red puede arrancarlo) y de nuevo al pedir la frase; el botón Grabar está disponible de inmediato y el motor termina de cargar mientras hablas. La grabación **termina sola** cuando haces una pausa de ~0.7 s después de hablar (máximo 7 s): una frase típica dura ~4–5 s en total, no 7. Si el motor aún no terminó de cargar al acabar de hablar, el servidor espera lo que falte (ruta `voice-ready` disponible para consultar el estado).
- Trabajo por intento: ffmpeg recorta los silencios (~0.13 s), ECAPA sobre los primeros 3 s de voz con 1 hilo (~0.4 s) y Whisper `tiny` sin marcas de tiempo (~0.3 s). Whisper `tiny` puede fallar una palabra: un desafío de 5 palabras tolera una; la identidad la decide el hablante.
- Con las grabaciones del dueño y los 3 s de ECAPA, la voz propia dio 0.56–0.61 (umbral 0.45) y las voces simuladas 0.08–0.18.
- El trabajador se apaga solo tras 15 min sin uso (`HASHCOD_VOICE_IDLE`, 900 s): la memoria (~0.7 GB) solo se usa alrededor de un inicio de sesión de administrador. Si el trabajador no estuviera, se usa el comando de un solo uso (~10 s) como respaldo.

## Variables
| Variable | Uso |
|---|---|
| `HASHCOD_ADMIN_VOICE=1` | exige la voz |
| `HASHCOD_ADMIN_VOICEPRINT` | huella (base64, 768 bytes). Dato biométrico: solo como variable secreta, nunca en el repositorio. Alternativa: `data_storage/security/admin-voiceprint.b64` |
| `HASHCOD_VOICE_PYTHON` | Python con whisper+speechbrain (por defecto `/opt/l8-voice/bin/python`, luego `python3`) |
| `HASHCOD_VOICE_THRESHOLD` | umbral del hablante (0.45) |
| `HASHCOD_VOICE_WHISPER_MODEL` | `tiny` por defecto (más rápido; `base` es más preciso pero más lento) |
| `HASHCOD_VOICE_MODELS` | carpeta de caché de modelos |
| `HASHCOD_VOICE_SOCKET` / `HASHCOD_VOICE_IDLE` | socket del motor caliente / segundos de inactividad antes de apagarse (900) |

## Crear la huella (una vez, en tu equipo)
```
python3 -m venv voice && voice/bin/pip install --index-url https://download.pytorch.org/whl/cpu torch torchaudio
voice/bin/pip install -r scripts/voice-requirements.txt
# 3 o más grabaciones tuyas de 5-10 s, frases distintas, en el mismo micrófono que usarás:
ffmpeg -i g1.m4a -ac 1 -ar 16000 g1.wav     # (igual g2, g3)
voice/bin/python scripts/voice_gate.py enroll g1.wav g2.wav g3.wav     # imprime {"voiceprint":"..."}
```
Pega ese valor en la variable `HASHCOD_ADMIN_VOICEPRINT`. Borra las grabaciones si no las necesitas.

## Límites honestos
- La voz **sola** es más débil que voz + CodeKey: una voz clonada con IA o una captura en vivo del dueño puede engañar a un verificador de hablante. Compensaciones: red autorizada obligatoria, frase de 5 palabras nueva cada vez (una grabación vieja no sirve), 5 fallos = bloqueo de 15 min, umbral 0.45. Decisión tomada por el dueño; si se quiere más seguridad, se puede volver a exigir la CodeKey además.
- El token de desafío es sin estado (funciona en las 2 réplicas) pero no es de un solo uso estricto dentro de sus 2 minutos.
- Umbral 0.45: con 4 grabaciones reales del dueño (leave-one-out) la voz propia dio 0.59–0.70 y las voces simuladas (tono alterado) 0.06–0.28. Son pocas muestras y sin impostores reales: es una calibración inicial, no una garantía.
- Coste: el motor vive en el `Dockerfile` (capa opcional y a prueba de fallos, venv `/opt/l8-voice`, modelos ya incluidos). Railway cobra memoria y CPU en uso, no tamaño de imagen: cada entrada gasta ~0.9 GB durante ~9 s (medido: base 864 MB, tiny 676 MB) y solo cuando entras como administrador, es decir, prácticamente 0. El coste real es más tiempo de build y imagen ~1.4 GB mayor. Requiere la imagen nueva desplegada antes de activar el flag.
- No probado de extremo a extremo por HTTP ni con micrófono real; sí el motor real sobre audios del dueño, y las piezas PHP/JS por separado.
