# Concord — coordinación entre agentes de código en este repositorio

Varios agentes de IA (Claude Code, Codex, Cursor, Gemini CLI, Grok Build, GitHub Copilot CLI, Devin, Antigravity, Goose) pueden trabajar a la vez en `hashcod-codespace` sin pisarse: reclaman archivos antes de editar, se avisan si hay solapamiento y se pasan tareas con evidencia, todo a través de MCP. Es **herramienta de desarrollo para este repositorio**, no una función de la plataforma Hashcod Codespace en sí (eso es `mcp/hashcod-agent` + `components/hashcod-webmcp.js`, documentado en `docs/WEBMCP.md`).

Viene de [Concord MCP](https://github.com/Get-Concord-AI/concord-mcp) (MIT), `@concord-ai/concord-mcp` en npm.

## Ya está configurado en este repositorio

`concord setup --no-global` ya se ejecutó aquí. Quedó registrado en:

- `.mcp.json`, `.cursor/mcp.json`, `.agents/mcp_config.json`, `.github/mcp.json`, `.gemini/settings.json`, `.grok/config.toml`, `.devin/mcp_config.json` — el servidor MCP `concord-mcp` para cada cliente.
- `AGENTS.md`, `CLAUDE.md`, `.codex/concord.md`, `.cursor/rules/concord.mdc`, `.github/copilot-instructions.md`, `.agents/rules/concord.md` — el mismo bloque de instrucciones (`<!-- concord:start -->` … `<!-- concord:end -->`), que se fusiona con lo ya existente y nunca lo reemplaza; `concord setup` es seguro de volver a correr.
- `.agents/hooks.json`, `.devin/hooks.v1.json` — ganchos de ciclo de vida para que Antigravity y Devin reciban mensajes de otros agentes en vivo.

`.concord/` (el estado local: `concord.db`, `events.jsonl`, `WORK_STATE.json`) nunca se versiona — tiene su propio `.gitignore` interno.

## Para que cada agente lo use de verdad

1. Instala el CLI una vez por máquina: `npm install -g @concord-ai/concord-mcp` (o `curl -fsSL https://getconcord.ai/install.sh | sh` sin Node.js).
2. **Reinicia el cliente** (Claude Code, Cursor, etc.) para que cargue el servidor MCP del proyecto.
3. Si `.mcp.json`/los demás archivos tienen una ruta absoluta de otra máquina (`CONCORD_REPO_ROOT`), corre `concord setup --no-global` de nuevo en tu copia — la corrige para tu ruta y no toca el resto.
4. Antes de editar, el agente llama `start_work` (tarea, tipo de agente, archivos esperados); antes de terminar, `finish_work` con lo cambiado, pruebas y evidencia. `inspect_work`, `update_work` y `transfer_work` cubren el resto. El bloque de instrucciones en `AGENTS.md`/`CLAUDE.md` ya se lo explica al agente — no hace falta repetirlo a mano.

Comandos útiles desde la terminal: `concord status`, `concord who`, `concord doctor` (adopción por agente), `concord dashboard` (vista en vivo de solo lectura).

## Alcance y límites

- Sin una decisión explícita, el modo global quedó **apagado** (`--no-global`): Concord solo coordina en este repositorio, no en cualquier otro que un agente abra en esta máquina.
- No se activó el gancho opcional de bloqueo por solapamiento exacto de `--claude-hooks` (bloquearía una edición si otro agente ya reclamó el mismo archivo); hoy la coordinación es por instrucción al agente, no forzada por el cliente. Si se quiere ese bloqueo real, `concord setup --claude-hooks` lo añade sin tocar lo demás.
- Esto no otorga a ningún agente acceso nuevo a la plataforma Hashcod Codespace, a cuentas, a secretos ni a producción: coordina *entre agentes trabajando en el código de este repositorio*, nada más.
