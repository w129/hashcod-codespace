# SGSI-02 · Política de seguridad de la información

## 1. Propósito

DIKTATCART protege la **confidencialidad, integridad y disponibilidad** de la información de la plataforma
Hashcod Codespace y de sus usuarios. Esta política fija el marco; los detalles están en los demás documentos del SGSI.

## 2. Compromisos de la Dirección

La Dirección de DIKTATCART se compromete a:

1. **Cumplir** los requisitos legales (Ley 172-13, Ley 53-07 y demás aplicables), contractuales (DPA, términos de
   proveedores) y los de la norma ISO/IEC 27001:2022 dentro del alcance definido en SGSI-01.
2. **Gestionar los riesgos**: identificarlos, evaluarlos y tratarlos según SGSI-05, al menos una vez al año y ante
   cambios importantes.
3. **Dar recursos**: tiempo, herramientas y presupuesto para operar el SGSI y la certificación.
4. **Mejorar continuamente**: medir los objetivos (SGSI-07), aprender de los incidentes y corregir las fallas.
5. **Comunicar** esta política a quien trabaje en la plataforma y ponerla a disposición de las partes interesadas
   que la pidan.

## 3. Principios

1. **El servidor decide.** Los controles se aplican en el backend; ocultar un botón no autoriza nada.
2. **Mínimo privilegio.** Cada persona, servicio o agente tiene solo el acceso que necesita. La administración
   exige credencial de hardware, red autorizada y sesiones cortas.
3. **Nunca ejecutar en equipos de los usuarios.** La plataforma solo muestra instrucciones; los usuarios deciden.
4. **Secretos fuera del código y del chat.** Las claves viven en las variables de Railway y en un gestor de
   secretos; nunca en Git, capturas, correos ni conversaciones con agentes de IA. Una clave expuesta se rota.
5. **Privacidad por diseño.** Recoger solo los datos necesarios, tokenizar o cifrar los sensibles y decir con
   claridad para qué se usan.
6. **Cada cambio, probado.** Todo cambio pasa pruebas automáticas antes de llegar a producción; los cambios de
   seguridad llevan prueba propia.
7. **Registrar y aprender.** Todo incidente o casi-incidente se anota en REG-01 con su lección.
8. **Honestidad.** No afirmar certificaciones ni controles que no existen.

## 4. Reglas obligatorias

- **Acceso:** 2FA en todas las cuentas de proveedores (GitHub, Railway, Cloudflare, Supabase, correo). Revisar
  quién tiene acceso cada trimestre.
- **Dispositivos:** la laptop de administración con disco cifrado (BitLocker), bloqueo automático de pantalla,
  sistema y antivirus actualizados.
- **Datos:** tratar la información según su clasificación (SGSI-04). Nada Restringido en capturas o mensajes.
- **Proveedores:** antes de añadir un proveedor que reciba datos, revisar su seguridad y actualizar el Anexo 5 del DPA.
- **Desarrollo con IA:** los agentes de IA trabajan en ramas, sus cambios pasan las pruebas y una persona es
  responsable de lo que llega a `main`. No se les entregan secretos de producción.
- **Incidentes:** quien detecte un posible incidente lo reporta de inmediato (correo de seguridad o WhatsApp de
  DIKTATCART) y se registra en REG-01.
- **Comunicación pública:** se describe el SGSI con la frase autorizada; no se usa el logotipo ISO.

## 5. Incumplimiento

Incumplir esta política puede llevar a la retirada de accesos y, para colaboradores, a las medidas previstas en su
contrato. Las excepciones deben aprobarse por escrito por la Dirección, con fecha de fin, y registrarse.

## 6. Revisión

Esta política se revisa al menos una vez al año en la revisión por la Dirección, o antes si cambia el contexto.

## Compromiso de la Dirección

Yo, en nombre de DIKTATCART, apruebo esta política, asumo la responsabilidad del SGSI y me comprometo a dotarlo
de los recursos necesarios.

| Nombre | Cargo | Fecha | Firma |
|---|---|---|---|
| Emil Enmanuel Pieter Mora | Fundador / Dirección | | |

## Aprobación

| Versión | Fecha | Cambios | Aprobado por |
|---|---|---|---|
| 1.0 | | Primera versión | |
