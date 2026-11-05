# SGSI-07 · Objetivos de seguridad y cómo se miden

Objetivos para el periodo noviembre 2026 – octubre 2027 (6.2). Se miden cada trimestre y se presentan en la
revisión por la Dirección (9.1, 9.3).

| # | Objetivo | Indicador | Meta | Cómo se mide | Frecuencia | Responsable |
|---|---|---|---|---|---|---|
| O-1 | Ningún secreto expuesto sin rotar | Secretos expuestos rotados en < 24 h / total expuestos | 100 % | REG-01 | Trimestral | Dirección |
| O-2 | Acceso de administración siempre fuerte | Acciones del admin hechas con credencial de hardware y registradas | 100 % | Registro de auditoría del admin | Trimestral | Dirección |
| O-3 | Vulnerabilidades parcheadas a tiempo | Críticas parcheadas en ≤ 7 días; altas en ≤ 30 días | 100 % / 90 % | Alertas de Dependabot y fechas de cierre | Trimestral | Desarrollo |
| O-4 | Respaldos que de verdad se restauran | Pruebas de restauración exitosas y registradas | 1 por trimestre | Registro de pruebas | Trimestral | Dirección |
| O-5 | Plataforma disponible | Disponibilidad medida por el uptime de GitHub Actions (cada 3 h) y, si se activa, un monitor externo gratuito | ≥ 99,5 % mensual | `.github/workflows/uptime.yml` | Mensual | Dirección |
| O-6 | Denuncias atendidas rápido | Denuncias de abuso resueltas (suspender o descartar) en ≤ 48 h | ≥ 95 % | Vista Denuncias del admin | Mensual | Dirección |
| O-7 | Cada cambio pasa por las pruebas | Despliegues a producción con CI verde | 100 % | GitHub Actions + historial de despliegues de Railway | Trimestral | Desarrollo |
| O-8 | Plan de tratamiento cumplido | Acciones de SGSI-05 §3 cerradas en su fecha | ≥ 80 % | Tabla de SGSI-05 | Trimestral | Dirección |
| O-9 | Formación al día | Horas de formación en seguridad registradas | ≥ 8 h/año por persona | Registro de formación | Anual | Dirección |

## Resultados

| Trimestre | O-1 | O-2 | O-3 | O-4 | O-5 | O-6 | O-7 | O-8 | O-9 | Comentarios |
|---|---|---|---|---|---|---|---|---|---|---|
| 2026-T4 | | | | | | | | | | Primera medición |

## Aprobación

| Versión | Fecha | Cambios | Aprobado por |
|---|---|---|---|
| 1.0 | | Primera versión | |
