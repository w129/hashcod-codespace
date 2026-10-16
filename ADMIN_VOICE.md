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

## Velocidad (motor caliente)
Cargar Whisper + ECAPA tarda ~8 s; comprobar una grabación ya cargada tarda ~1.5–2 s. Para que no lo notes: al pedir la frase, PHP arranca en segundo plano `scripts/voice_gate.py serve` (socket unix privado `data_storage/security/voice.sock`, permisos 0600). Los modelos se cargan mientras lees la frase y grabas (7 s), y la comprobación responde en ~2 s. Medido por el servidor real (PHP router + motor real): 1.8 s por intento con el motor caliente. El trabajador se apaga solo tras 5 min sin uso (`HASHCOD_VOICE_IDLE`), así que la memoria (~0.9 GB) solo se usa alrededor de un inicio de sesión de administrador. Si el trabajador no estuviera, se usa el comando de un solo uso (~10 s) como respaldo.

## Variables
| Variable | Uso |
|---|---|
| `HASHCOD_ADMIN_VOICE=1` | exige la voz |
| `HASHCOD_ADMIN_VOICEPRINT` | huella (base64, 768 bytes). Dato biométrico: solo como variable secreta, nunca en el repositorio. Alternativa: `data_storage/security/admin-voiceprint.b64` |
| `HASHCOD_VOICE_PYTHON` | Python con whisper+speechbrain (por defecto `/opt/l8-voice/bin/python`, luego `python3`) |
| `HASHCOD_VOICE_THRESHOLD` | umbral del hablante (0.45) |
| `HASHCOD_VOICE_WHISPER_MODEL` | `base` por defecto (`tiny` es más rápido/barato, `small` más preciso) |
| `HASHCOD_VOICE_MODELS` | carpeta de caché de modelos |
| `HASHCOD_VOICE_SOCKET` / `HASHCOD_VOICE_IDLE` | socket del motor caliente / segundos de inactividad antes de apagarse (300) |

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
