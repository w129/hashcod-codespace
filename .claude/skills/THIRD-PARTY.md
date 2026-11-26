# Skills de terceros

Copiadas tal cual de sus repositorios (instrucción del dueño, ver CLAUDE.md › Skills). Sus licencias están en `_licenses/`.
Las que chocaban con un nombre ya existente llevan prefijo (`mp-` = mattpocock). No se copiaron `caveman-setup` ni
`caveman-manage` (cambian la configuración global del agente).

| Repositorio | Commit | Licencia | Skills |
|---|---|---|---|
| github.com/addyosmani/agent-skills | e997ac5 | MIT | 26 (accessibility-engineering … using-agent-skills) |
| github.com/Leonxlnx/taste-skill | d1a2bb4 | MIT | design-taste-frontend |
| github.com/JuliusBrussee/caveman | 47c61be | Apache-2.0 | caveman, cavecrew, megacave, ultracave, caveman-*, investigate-first, lean-build, migration, safe-refactor, surgical-patch, verify-and-stop |
| github.com/Graphify-Labs/graphify | 02c27dc | Apache-2.0 | graphify (necesita la herramienta `graphifyy` de PyPI) |
| github.com/multica-ai/andrej-karpathy-skills | 2c60614 | MIT | karpathy-guidelines |
| github.com/mattpocock/skills | 6f7f783 | MIT | engineering, productivity y misc (sin in-progress) |
| github.com/cursor/plugins | b7b93c3 | MIT | thermos, thermo-nuclear-review, thermo-nuclear-code-quality-review (y sus dos agentes en `.claude/agents/`), cli-for-agents |

`auditoria-opencriptg` es propia: aplica el método de Thermos a las invariantes de la plataforma.
Superpowers (github.com/obra/superpowers) está instalada como plugin; las de github.com/anthropics/skills vienen con el entorno.
Para actualizar: volver a copiar desde el repositorio y revisar el cambio antes de confirmarlo.
