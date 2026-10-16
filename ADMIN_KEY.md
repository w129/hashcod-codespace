# Entrada de administrador con clave

Sustituye al método de voz (retirado; sigue en el historial de git, commit `07861e10`). Para entrar al administrador se escribe la **clave de administrador** (la firma Dilithium-5 de administración). Siempre detrás de la red autorizada (`38.196.115.0/24`).

## Cómo se entra
1. Estando en la red autorizada, en la pantalla de acceso aparece la pestaña **Admin** (icono de llave) a la derecha de "Crear cuenta". Fuera de esa red no aparece ni se anuncia.
2. Se abre una ventana con un campo oculto: pegas la clave y pulsas **Entrar**. Espacios y saltos de línea se ignoran.
3. Si es correcta, se abre la sesión de administrador de 10 minutos (la misma que daba la CodeKey). Después sigues iniciando sesión con tu cuenta.
4. 5 claves incorrectas en 15 minutos bloquean la entrada por clave para esa IP. Un envío por segundo como máximo por sesión.

La CodeKey Jupyter (botón "Increase the HVV") sigue existiendo sin cambios como segunda vía.

## Variables (Railway)
| Variable | Uso |
|---|---|
| `HASHCOD_ADMIN_KEY_SHA256` | SHA-256 (hex, 64 caracteres) de la clave sin espacios. **Preferida**: el servidor no guarda la clave. |
| `DILITHIUM5_ADMIN_SIGNATURE` | Variable heredada con la firma de administración. Se usa si la anterior no existe (mínimo 24 caracteres). |

Sin ninguna de las dos, la entrada por clave no existe (no se ofrece y la ruta responde 404).

Para calcular el hash en tu equipo, sin enviarlo a ningún sitio:
```
printf %s "LA_CLAVE" | tr -d '[:space:]' | sha256sum
```

## Seguridad
- La clave viaja una vez por HTTPS a `POST /api/admin-device/key`, se compara por hash en tiempo constante y no se registra.
- **Una clave pegada en un chat se considera expuesta.** Cámbiala por una nueva en cuanto compruebes que funciona, y no la pegues en documentos, commits ni capturas.
- Esta vía permite entrar a cualquiera que tenga la clave **y esté en la red autorizada**; antes la entrada exigía el archivo CodeKey. Es una decisión del dueño.
- No cubre la edición de escritorio (puente loopback, sin cambios).
