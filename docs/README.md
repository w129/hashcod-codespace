# Documentación interna — Hashcod Codespace

Índice de la documentación técnica del repositorio. La documentación **pública** (la que se sirve en `/docs`) vive en `docs-src/` y se compila a `docs-site/` con `scripts/build-docs.mjs`; esta carpeta es para quien desarrolla y opera la plataforma.

En la raíz del repo solo quedan los documentos que GitHub y los agentes buscan ahí: [README](../README.md), [LICENSE](../LICENSE.md), [SECURITY](../SECURITY.md), [CHANGELOG](../CHANGELOG.md), [THIRD_PARTY_NOTICES](../THIRD_PARTY_NOTICES.md), [AGENTS](../AGENTS.md), [CLAUDE](../CLAUDE.md) y [CONCORD](../CONCORD.md).

## Arquitectura y operación

- [BACKEND_RUNTIME.md](BACKEND_RUNTIME.md) — Backend runtime
- [SCALING.md](SCALING.md) — Escala y fiabilidad
- [COSTOS.md](COSTOS.md) — Control de costes del backend
- [CROSS_DEVICE_RUNTIME.md](CROSS_DEVICE_RUNTIME.md) — Disponibilidad de herramientas entre dispositivos
- [WEB_DESKTOP_PARITY.md](WEB_DESKTOP_PARITY.md) — Política de paridad web / escritorio
- [HOSTED_WORKSPACE.md](HOSTED_WORKSPACE.md) — Espacio de trabajo alojado por usuario
- [SHARED_CLOUD_STORAGE.md](SHARED_CLOUD_STORAGE.md) — Almacenamiento compartido en la nube
- [LARAGON_LOCAL.md](LARAGON_LOCAL.md) — Versión local en Laragon
- [REQUEST_FLOW.md](REQUEST_FLOW.md) — Flujo de las solicitudes del visitante
- [request-review.md](request-review.md) — Revisión privada de solicitudes

## Supabase

- [SUPABASE_INTEGRATION_PLAN.md](SUPABASE_INTEGRATION_PLAN.md) — Plan de integración
- [SUPABASE_AUDIT_PHASE0.md](SUPABASE_AUDIT_PHASE0.md) — Auditoría fase 0 (RLS y claves)

## Seguridad y puerta de entrada

- [SECURITY_OPERATIONS.md](SECURITY_OPERATIONS.md) — Operaciones de seguridad
- [ABUSE_GATE.md](ABUSE_GATE.md) — Puerta de entrada por IP
- [COBIT_GATE.md](COBIT_GATE.md) — COBIT 4.1 aplicado a la fase de entrada
- [GATE_RUNBOOK.md](GATE_RUNBOOK.md) — Runbook de la puerta de entrada
- [GATE_AUDIT_BRIEF.md](GATE_AUDIT_BRIEF.md) — Dossier para auditoría externa
- [ADMIN_KEY.md](ADMIN_KEY.md) — Entrada de administrador ML-DSA-87
- [ADMIN-DEVICE.md](ADMIN-DEVICE.md) — Acceso administrativo de la laptop

## Acceso, pagos y políticas

- [PLATFORM_ACCESS_PERIOD.md](PLATFORM_ACCESS_PERIOD.md) — Checkout, sesión gratuita y Hashcod Pro
- [ENTRY_ACCESS_AND_COUPONS.md](ENTRY_ACCESS_AND_COUPONS.md) — Acceso de entrada y cupones
- [POLICY_CONSENT.md](POLICY_CONSENT.md) — Aceptación de políticas de uso y privacidad
- [FILE_CODES.md](FILE_CODES.md) — Códigos de archivo generados por la plataforma (únicos)
- [FILE_VAULT_VALUE.md](FILE_VAULT_VALUE.md) — Valor de archivos en USD
- [TOKENIZATION.md](TOKENIZATION.md) — Solicitudes de tokenización de archivos

## Herramientas del Toolbook

- [MARKDOWN_LIBRARY.md](MARKDOWN_LIBRARY.md) — Biblioteca Markdown local
- [ANALYSIS_LIBRARY.md](ANALYSIS_LIBRARY.md) — Biblioteca de análisis
- [MAGPIE.md](MAGPIE.md) — Magpie
- [HASHCOD_SEND.md](HASHCOD_SEND.md) — Enviar archivos entre dispositivos (círculo 18)
- [OPEN_DESIGN.md](OPEN_DESIGN.md) — OpenDesign (círculo 13)
- [skill-chat.md](skill-chat.md) — Editor de roles y skills
- [RECOMMENDATION_CARD.md](RECOMMENDATION_CARD.md) — Tarjeta de recomendación
- [UI_INTERACTION_SOUNDS.md](UI_INTERACTION_SOUNDS.md) — Sonidos de interacción
- [WEBMCP.md](WEBMCP.md) — Acceso de IA a Hashcod Codespace
- [IRIS_VISUAL_QA.md](IRIS_VISUAL_QA.md) — QA visual con Iris

## IA, redes neuronales y constancias

- [NEURAL_NET.md](NEURAL_NET.md) — Mini red neuronal «Hashcod Integral Net»
- [NEURAL_ROADMAP.md](NEURAL_ROADMAP.md) — Hoja de ruta de HIN
- [MINIRED_CLOUD.md](MINIRED_CLOUD.md) — Fábrica de miniredes y Oblivious
- [CONSTANCIA.md](CONSTANCIA.md) — Constancias de integridad de activos de IA

## Formatos EFT

- [EFT_FORMAT.md](EFT_FORMAT.md) — Formato EFT
- [EFT_JUPYTERLAB_MODEL.md](EFT_JUPYTERLAB_MODEL.md) — Modelo de notebook EFT
- [eft-thealgorithms-jupyter-profile.md](eft-thealgorithms-jupyter-profile.md) — Perfil TheAlgorithms/Jupyter

## Integraciones

- [DESKCOMM_CRM_INTEGRATION.md](DESKCOMM_CRM_INTEGRATION.md) — Puente CRM + DeskcommCRM
- [integrations/gods-eye-view.md](integrations/gods-eye-view.md)
- [integrations/orbitron-satellite-tracking.md](integrations/orbitron-satellite-tracking.md)

## Proyecto de firmas vectoriales post-cuánticas

- [ORIGINAL_REQUEST.md](ORIGINAL_REQUEST.md) — Solicitud original
- [PROJECT.md](PROJECT.md) — Contratos de interfaz
- [TEST_INFRA.md](TEST_INFRA.md) — Infraestructura de pruebas E2E
- [TEST_READY.md](TEST_READY.md) — Estado de preparación de pruebas
