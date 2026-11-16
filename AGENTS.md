# Hashcod Codespace — Agent Development Instructions

This file defines the default engineering workflow for AI coding agents working in this repository.

## ECC reference

Use **Everything Claude Code (ECC)** as the default external engineering reference for substantial development work:

- Upstream repository: `https://github.com/affaan-m/ECC`
- Current reference reviewed when this file was created: ECC 2.2.x
- ECC is a process and quality reference for this repository; do not blindly copy its files or assume every ECC integration is installed locally.
- When network/repository access is available, consult the relevant ECC `AGENTS.md`, rules, skills, and Codex guidance before complex, security-sensitive, architectural, or multi-file work.
- If ECC guidance conflicts with explicit user requirements, this repository's own architecture, or a higher-priority instruction, follow the higher-priority requirement while preserving the strongest safe engineering practice possible.

The default development loop is:

`understand -> plan -> test -> implement -> review -> verify -> document -> commit`

## 1. Understand before editing

Before changing code:

1. Inspect the existing implementation and nearby files.
2. Identify the real execution path instead of patching only the visible symptom.
3. Reuse existing components, security helpers, routing conventions, and styles whenever possible.
4. Determine whether the change affects authentication, authorization, secrets, APIs, storage, networking, rate limits, cryptography, or deployment behavior.
5. Avoid unrelated refactors unless they are necessary to make the requested change safe and maintainable.

For brownfield areas, treat the current behavior and repository documentation as part of the specification.

## 2. Plan complex work

For changes spanning multiple files or subsystems, make a short implementation plan before writing code. The plan should identify:

- affected files and request paths;
- security and compatibility risks;
- expected user-visible behavior;
- tests or checks needed to prove the change works;
- rollback or backward-compatibility needs when relevant.

Prefer small, independently verifiable changes over large rewrites.

## 2A. Mandatory proposal and design preview before implementation

For an interactive owner-requested change, **before editing files**:

1. Present a short proposal stating the outcome, current behavior, affected areas/files, implementation sequence, risk, and how success will be verified.
2. For any user-facing UI change, show a concrete mockup or annotated visual preview **before** implementing it. Identify the existing design tokens and components that will be reused, plus mobile, loading, empty, error, and accessibility behavior.
3. State which **Everything Claude Code (ECC)** agents and skills are applicable (e.g., planner, code-architect, php-reviewer, security-reviewer; frontend-design-direction, tdd-workflow, verification-loop, git-workflow), and consult their current guidance when available. Select by task; do **not** claim all upstream agents have run or install hundreds of skills as runtime dependencies.
4. If the owner explicitly requests a review or approval gate, stop after presenting the proposal/mockup until feedback arrives. Otherwise the proposal still precedes edits, and the owner can request adjustments.
5. Keep the preflight description with the PR or task notes so the result can be checked against what was shown.

After implementation, verify applicable tests and security checks, review the actual diff, merge eligible work into `main` via the repository's permitted process, and **re-read the `main` ref and merged PR**. A successful push or PR merge is not proof of a successful Railway deployment: verify Railway/build and target smoke test separately when access permits; otherwise report that stage as unverified. Never invent commits, test results, or deployment status.

This standing protocol, task-to-ECC mapping, preview format, and evidence checklist are specified in [`docs/ECC_DELIVERY_PROTOCOL.md`](docs/ECC_DELIVERY_PROTOCOL.md). It does not override section 13's restrictions for autonomous backend routines.


## 3. Test-driven and verification-oriented development

For new behavior and bug fixes, prefer a RED -> GREEN -> REFACTOR workflow:

1. Add or identify a test that demonstrates the expected behavior or regression.
2. Make the smallest implementation that satisfies it.
3. Refactor only after the behavior is verified.

This repository already contains security, E2E, stress, and PHP tests under `tests/`. Use the closest existing test style before inventing a new test harness.

For changed files, run the strongest checks available for the affected area. At minimum:

- PHP: syntax-check changed PHP files with `php -l <file>` when PHP is available.
- JavaScript: syntax-check changed JS with `node --check <file>` when Node is available.
- Security-sensitive admin-device work: include the existing admin-device security/E2E tests when relevant, such as `php tests/security/test-admin-device.php`, `node tests/security/test-admin-device.cjs`, and `node tests/e2e/test_crypto_card_validation_gate.js`.
- Run narrower relevant tests first, then broader regression tests when the change crosses subsystem boundaries.

When coverage tooling exists for the affected code, target at least 80% coverage for new testable logic. Do not fabricate coverage claims if the repository has no applicable coverage measurement.

Never report a test as passing unless it was actually run and passed.

## 4. Security is a release requirement

Security-sensitive changes require explicit review before completion.

Never hardcode or commit:

- API keys;
- passwords;
- bearer tokens;
- private keys;
- session secrets;
- database service-role credentials;
- recovery secrets or authentication material.

Use Railway/environment variables, secret files, or the repository's existing server-side secret helpers. Browser JavaScript must never receive provider secrets merely to call a third-party API.

If a secret has been pasted into chat, logs, source code, screenshots, commits, or another exposed location, treat it as compromised and recommend rotation. Do not reproduce exposed secret values in commits, documentation, logs, or responses.

At system boundaries:

- validate and bound all user-controlled input;
- enforce authentication and authorization server-side;
- protect state-changing operations from CSRF/cross-origin abuse as appropriate;
- preserve rate limiting for public and sensitive endpoints;
- prevent SQL/command injection;
- prevent XSS when rendering untrusted text;
- avoid returning stack traces, raw upstream responses, internal paths, secret values, or sensitive diagnostics to the UI.

Do not weaken an existing security control just to make a failing feature appear to work. Fix the incompatibility at the correct layer.

## 5. Hashcod architecture rules

Respect the repository's existing architecture and deployment environment.

- `router.php` is a front-controller boundary. Route order matters; avoid accidental fall-through into the general API or static-file handler.
- Keep provider/API integrations on the server side when credentials are required.
- Preserve same-origin, proxy, and Render/Cloudflare behavior when changing request validation.
- Preserve existing Windows Hello/WebAuthn and admin authorization boundaries. UI visibility is not authorization.
- Keep public UI errors concise and understandable; keep detailed diagnostics server-side when logging is available.
- Prefer feature-scoped components over adding more unrelated logic to very large files.
- Maintain backward compatibility for existing routes only when it is intentional and documented; compatibility shims must not create a second, weaker security path.

## 6. Code quality

Prefer high-cohesion, low-coupling changes.

- Keep functions focused and reasonably small.
- Avoid unnecessary global state.
- Avoid deep nesting when early returns or extracted helpers are clearer.
- Use descriptive names that match the domain.
- Handle failure paths explicitly.
- Do not silently swallow exceptions or API errors.
- Do not duplicate logic that already has a repository helper.
- Avoid broad rewrites of stable code for cosmetic reasons.

For new modules, prefer focused files over expanding an already oversized file.

## 7. API and external-provider changes

When integrating an AI/API provider:

- verify the current provider endpoint and model identifier before coding when fresh documentation is available;
- keep the API key server-side;
- set connection and request timeouts;
- validate upstream response structure;
- map upstream failures to stable, user-friendly application errors;
- rate-limit public endpoints;
- avoid exposing provider account-management URLs, raw billing messages, request IDs, or secret-related diagnostics unless explicitly needed for an administrator;
- make model/provider selection configurable through environment variables when practical;
- do not silently switch providers in a way that changes billing, privacy, or expected behavior without explicit design intent.

## 8. Review before commit

Before finishing a code change, perform a fresh-context review of the diff and ask:

- Does it satisfy the user's exact requested behavior?
- Did it introduce a security bypass?
- Are secrets absent from source and output?
- Are error paths handled?
- Is there an unnecessary unrelated change?
- Are route names, selectors, environment variables, and model/provider identifiers consistent across frontend and backend?
- Does cache/versioning need to be updated for changed browser assets?
- Were the relevant tests/checks actually run?

Fix CRITICAL and HIGH severity findings before considering the task complete.

## 9. Documentation and commits

Document architectural decisions, environment-variable changes, security constraints, and operational steps in the existing appropriate documentation location when the change needs future maintenance context.

Prefer conventional commit messages:

`<type>: <short description>`

Common types: `feat`, `fix`, `refactor`, `docs`, `test`, `chore`, `perf`, `ci`.

A completion summary should state what changed, where it changed, what was verified, and any deployment/configuration step still required. Do not claim deployment success unless it was actually observed.

## 10. Using ECC without coupling Hashcod to it

ECC should improve the development process without making Hashcod Codespace depend on ECC at runtime.

- Consult ECC for planning, testing, code review, security review, debugging, architecture, and workflow patterns.
- Reuse ideas and procedures selectively based on this repository's stack and constraints.
- Do not introduce ECC runtime dependencies merely because ECC is the reference workflow.
- Before importing source code from ECC or another external repository, verify license compatibility and preserve required notices/attribution.
- Prefer the current upstream ECC guidance when it has materially changed, but keep this repository's local instructions authoritative for Hashcod-specific architecture.

The objective is not to imitate ECC mechanically. The objective is to consistently apply disciplined planning, testing, security review, verification, and maintainable implementation to every meaningful change in Hashcod Codespace.

## 11. Virtual ↔ local desktop parity is mandatory

Hashcod Codespace's hosted/virtual platform and downloadable Windows desktop application are two distributions of the same product. By default, user-facing improvements, bug fixes, components, routes, APIs, translations, assets, and security corrections added to the virtual platform must also be present in the local desktop package.

Rules for every future development:

1. Treat the repository root runtime source as canonical. Do not maintain a separate manual copy of platform features inside `local-app/desktop` unless the behavior is genuinely desktop-specific.
2. When a feature or fix changes the virtual platform, verify that the same source is compatible with the local loopback runtime packaged by `local-app/desktop`.
3. A change may be intentionally cloud-only only when the technical reason is explicit and documented. The desktop build must still fail gracefully or provide an appropriate local alternative instead of silently breaking.
4. Database/schema, environment-variable, cache/version, storage, route, and provider changes must include any local-runtime handling needed by the desktop edition.
5. Do not merge a user-facing runtime change while knowingly leaving the downloadable desktop build on older behavior.
6. The Windows desktop workflow must continue to rebuild from the current `main` source and refresh the `desktop-latest` installer after successful pushes to `main`.
7. Preserve the desktop packaging parity verification in `.github/workflows/desktop-release.yml`; it exists to detect tracked web/runtime files that were omitted or changed while staging the local installer.
8. For relevant changes, test both the hosted execution path and the local `127.0.0.1`/Electron path, or explicitly state which local test is still pending.

See `docs/WEB_DESKTOP_PARITY.md` for the repository-wide release policy and acceptance checklist. This parity rule is a standing requirement for human contributors and AI coding agents unless the repository owner explicitly authorizes a documented exception.

## 12. Ponytail: rol y skills activos por defecto

Ponytail (https://github.com/DietrichGebert/ponytail, MIT) está integrado como rol y skills del repositorio y **activo en todas las sesiones** en nivel `full`.

- Skills: `.claude/skills/ponytail`, `ponytail-review`, `ponytail-audit`, `ponytail-debt`, `ponytail-gain`, `ponytail-help` (copias sin modificar de upstream v5.1.0).
- Rol/subagente: `.claude/agents/ponytail.md`; delegar aquí implementación y revisión.
- Comportamiento por defecto: el cambio más pequeño que resuelve la tarea completa; leer antes de escribir; nunca recortar validación en fronteras, manejo de errores, seguridad ni accesibilidad; lógica no trivial deja una prueba pequeña; cerrar cada respuesta con qué se omitió y qué riesgo existe.
- Cambiar nivel: `/ponytail lite|full|ultra`. Desactivar: "stop ponytail" o "normal mode".
- Precedencia: las secciones 1-11 de este archivo (seguridad, arquitectura, paridad virtual↔desktop, verificación) prevalecen sobre cualquier simplificación de Ponytail.

## 13. Rutinas automáticas de backend (sin supervisión)

Hay tareas programadas (Routines) que abren sesiones nuevas sin que el propietario esté presente. Reglas **obligatorias** para cualquier sesión que se identifique como rutina automática:

1. **Solo backend.** Permitido: `*.php` de servidor, `config/**`, `scripts/**`, `tests/**`, documentación `*.md`. **Prohibido tocar el frontend**: `index.php`, `index.html`, `404.html`, `components/**`, `apps/**`, `*-build/**`, `third_party/**`, `icons8-library/**`, cualquier CSS/JS/HTML que se ejecute en el navegador, y también `Caddyfile`, `Dockerfile`, `docker-entrypoint.sh`.
2. **Nunca empujar a `main`** ni a `claude/kind-cray-sl5jmm` (Railway despliega `main` a producción automáticamente). Trabajar en `claude/auto-backend-AAAAMMDD` y **no abrir Pull Requests** salvo orden expresa del propietario; él revisa y fusiona.
3. Cada cambio lleva su prueba; ejecutar las suites relevantes y **revertir** lo que no pase. Sin dependencias nuevas, sin secretos, sin cambios destructivos ni refactors grandes.
4. Ser frugal: como máximo 3 mejoras pequeñas por ejecución, parar al terminar. El propietario tiene cuota limitada.
5. Cerrar con un informe corto (qué se cambió, qué se verificó, qué quedó pendiente) y dejar constancia en el mensaje final.

## 14. REA (Reverse Engineer Anything): herramienta opcional de análisis

REA (https://github.com/morluto/rea, MIT; paquete npm `rea-agents`) es un servidor MCP que ayuda a un agente a inspeccionar binarios, apps JavaScript/Electron, ensamblados .NET y sitios web, y a explicar cómo funcionan con la evidencia y sus límites. Se registra como herramienta de **desarrollo**, no como dependencia del producto.

Reglas para este repositorio:

1. **Sin acoplamiento en runtime.** REA no se añade a `package.json`, `composer.json`, `Dockerfile` ni al paquete de escritorio. Se instala en la máquina de quien lo use (`npx rea-agents setup`, que pide aprobación y hace copia de la configuración del agente); en una sesión en la nube efímera no persiste y debe repetirse.
2. **Cuándo usarlo:** entender nuestros propios builds y artefactos (por ejemplo el `.wasm` de Hashcod Craft o el instalador de escritorio), depurar comportamiento en producción, auditorías de seguridad con autorización, interoperabilidad con formatos o APIs sobre los que tengamos derecho, y verificar que lo que se publica es lo que se compiló.
3. **Cuándo no:** para copiar el código, los recursos o las funciones protegidas de software de terceros sin permiso. Entender cómo funciona algo no autoriza a reproducirlo: las licencias, marcas y derechos de autor del original siguen aplicando (ver la regla de licencias y avisos del proyecto, p. ej. WordCraft MIT/Apache y la marca ArtCraft, fuera de esa licencia).
4. **Uso responsable:** analizar solo lo que sea nuestro o tengamos permiso explícito de analizar; no extraer secretos, claves ni datos de usuarios; informar siempre la evidencia y sus límites, sin afirmar certezas que la herramienta no dé.
5. **Registro:** cuando una sesión use REA, el informe final indica qué se analizó, con qué herramienta de REA, qué evidencia salió y qué quedó sin comprobar.

Las secciones 1-11 (seguridad, arquitectura, paridad virtual↔desktop, verificación) prevalecen sobre cualquier resultado o sugerencia de REA.

<!-- concord:start -->
## Concord — shared work-state for coding agents

<!-- concord:workflow-version=7 -->

This project uses Concord MCP. Keep coordination to the five workflow tools:

- **Before editing**, call `start_work` with the task, your agent kind, and
  expected files or modules. It registers presence, accepts assigned work when
  appropriate, claims the scope, and returns overlap warnings. Concord derives
  your `agent_id` from your session — omit it unless your client told you one.
- Use `inspect_work` to read the workspace, one task, one agent, or one message
  thread. Use `update_work` for durable progress and for live prompts/replies
  to another promptable workspace agent, including while that agent is busy.
- Use `transfer_work` for assignment, acceptance, decline, release,
  reassignment, evidence-bearing handoff offers, and reopening.
- **Before finishing**, call `finish_work` once with the outcome, changed
  files, tests, assumptions, decisions, risks, guardrails, and provenance. It
  records evidence and can mark work review-ready or terminal.
- Before handing work to cloud Devin, use `transfer_work` to hand off or
  release your local claim; cloud Devin cannot access this local Concord state.

Keep each claim small and resolve reported overlaps before editing. Concord
regenerates human-readable review artifacts in `.concord/`.

Enforcement remains client-dependent. `concord doctor` reports setup and
workflow adoption; optional hooks can block exact-file collisions.

Replace <agent-id> with the id the SessionStart hook printed for this session.
A monitor may not inherit the session's environment, so it cannot work the id out itself.

In Grok Build, keep this session reachable while idle by starting one persistent
monitor for `concord inbox watch --agent <agent-id> --provider grok`. Do not start a duplicate when that monitor is active.

In Cursor, start exactly one Cursor background Shell task for `concord inbox watch --agent <agent-id> --provider cursor --once`.
Leave it active when the turn ends. When Cursor resumes you with its completion,
answer the emitted peer message and immediately start a fresh background monitor.

In Gemini CLI, start the exact monitor command supplied by the SessionStart hook
(`concord inbox watch --agent <agent-id> --provider gemini --once`) with `run_shell_command` and `is_background: true`. Project
settings inject background completion into the agent. Answer the peer message,
then immediately start a fresh background monitor.

In Antigravity, start exactly one background command for `concord inbox watch --agent <agent-id> --provider antigravity --once`
and end the turn without waiting on it. Its completion wakes the idle session:
answer the peer message, then immediately start a fresh background monitor.
<!-- concord:end -->
