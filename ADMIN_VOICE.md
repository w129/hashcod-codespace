# Entrada de administrador con voz

El acceso de administrador ahora tiene tres pasos: **red autorizada → CodeKey Jupyter → voz**. La voz es un segundo factor añadido; no reemplaza nada. Desactivada por defecto (`HASHCOD_ADMIN_VOICE` sin definir = comportamiento anterior).

## Qué hace cada pieza
- **Whisper** ([openai/whisper](https://github.com/openai/whisper), MIT) solo *transcribe*: comprueba que se dijo la frase aleatoria del desafío. No identifica personas.
- **SpeechBrain ECAPA-TDNN** (Apache-2.0) compara el timbre de la grabación con la huella de voz del administrador (coseno; umbral `HASHCOD_VOICE_THRESHOLD`, 0.45 por defecto).
- Ambas condiciones deben cumplirse. Un solo mensaje genérico al fallar (no revela cuál falló).

## Flujo
1. `POST /api/admin-device/verify` (CodeKey correcta) → con el flag activo **no** abre nada; entrega una cookie `stage1` firmada (5 min, atada a la IP).
2. `POST /api/admin-device/voice-challenge` → frase de 4 palabras al azar (CSPRNG) + token firmado de 2 min.
3. `POST /api/admin-device/voice-verify` (multipart: `token`, `audio` ≤ 768 KB) → ffmpeg lo convierte a WAV 16 kHz (máx. 10 s) → `scripts/voice_gate.py check`.
4. Éxito → misma sesión y ticket de 10 min de siempre. 5 fallos en 15 min bloquean la voz para esa IP.

Fail-closed: con el flag activo, si falta la huella, el motor o ffmpeg, **nadie entra** (no hay vuelta atrás a solo-CodeKey). Escritorio (puente loopback) no cambia.

## Variables
| Variable | Uso |
|---|---|
| `HASHCOD_ADMIN_VOICE=1` | exige la voz |
| `HASHCOD_ADMIN_VOICEPRINT` | huella (base64, 768 bytes). Dato biométrico: solo como variable secreta, nunca en el repositorio. Alternativa: `data_storage/security/admin-voiceprint.b64` |
| `HASHCOD_VOICE_PYTHON` | Python con whisper+speechbrain (por defecto `/opt/l8-voice/bin/python`, luego `python3`) |
| `HASHCOD_VOICE_THRESHOLD` | umbral del hablante (0.45) |
| `HASHCOD_VOICE_WHISPER_MODEL` | `base` por defecto (`tiny` es más rápido/barato, `small` más preciso) |
| `HASHCOD_VOICE_MODELS` | carpeta de caché de modelos |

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
- La voz **sola** no es segura: una voz clonada con IA o una grabación en vivo del propio dueño puede engañar a un verificador de hablante. Por eso va encima de la IP y la CodeKey, y la frase cambia cada vez (una grabación vieja no sirve).
- El token de desafío es sin estado (funciona en las 2 réplicas) pero no es de un solo uso estricto dentro de sus 2 minutos.
- Umbral 0.45: con 4 grabaciones reales del dueño (leave-one-out) la voz propia dio 0.59–0.70 y las voces simuladas (tono alterado) 0.06–0.28. Son pocas muestras y sin impostores reales: es una calibración inicial, no una garantía.
- Coste: el motor vive en el `Dockerfile` (capa opcional y a prueba de fallos, venv `/opt/l8-voice`, modelos ya incluidos). Railway cobra memoria y CPU en uso, no tamaño de imagen: cada entrada gasta ~0.9 GB durante ~9 s (medido: base 864 MB, tiny 676 MB) y solo cuando entras como administrador, es decir, prácticamente 0. El coste real es más tiempo de build y imagen ~1.4 GB mayor. Requiere la imagen nueva desplegada antes de activar el flag.
- No probado de extremo a extremo por HTTP con la CodeKey real (su cuaderno es secreto); sí el motor real sobre un audio, y las piezas PHP/JS por separado.
