# Review Scientific Article

Desarrolla en esta carpeta toda la interfaz y el código del proyecto. `index.html` define el contenido visible y `serve.php` responde a la ruta que le asigna el enrutador de Codespace.

Al integrar cambios en `main`, Railway despliega la nueva versión y la URL pública muestra el contenido de `index.html`. [Abrir Review Scientific Article](https://hashcodcodespace.dev/review-scientific-article)

`cover.css` contiene los estilos de la portada (`index.html`), cuyo botón `Begin` navega hacia `/review-scientific-article/access` (`access.html`). `assets/` reúne las ilustraciones WebP para escritorio, móvil y el fondo de montañas con árboles y hojas negras (`topt-mountains-trees.webp`), la tipografía Instrument Serif y su licencia. El diseño usa el espacio central despejado y las ramas laterales de la guía de composición de MengTo. [Compose a Woodland Landing Page](https://github.com/MengTo/Skills/tree/main/agent-skills/web-design/compose-a-woodland-landing-page)

### Bloqueo TOPT (`/review-scientific-article/access`)

- **Componente reutilizable**: `components/topt-gate.js` + `components/topt-gate.css`, con historias CSF3 en `components/topt-gate.stories.js` y configuración aislada de Storybook en `.storybook/` + `package.json` (`npm install && npm run storybook` dentro de esta carpeta).
- **Verificación estrictamente en servidor**: `topt-gate.php` expone `GET` y `POST /review-scientific-article/api/topt` mediante `serve.php` y `router.php`.
  - El código TOPT **nunca** se guarda en texto plano en el repositorio ni en el cliente; se verifica contra un hash **Argon2id** con dominio HMAC-SHA256.
  - Aplica comprobación de mismo origen (`mldsaOriginAllowed()` + `X-Requested-With: XMLHttpRequest` + `Sec-Fetch-Site`), límite deslizante (`5` intentos cada `5` minutos, `429 Retry-After`) y cookie firmada `HttpOnly; SameSite=Strict` (`rsa_topt_access_v1`) sellada con `mldsaSeal()`.
  - Para rotar el código en cualquier momento sin tocar el repositorio, define la variable de entorno `RSA_TOPT_CODE_HASH` en Railway con el hash Argon2id de `hash_hmac('sha256', 'topt|' . $code, 'hashcod-review-scientific-article-topt-v1')`. Al cambiar el hash, las cookies emitidas con el hash anterior quedan invalidadas automáticamente.

### Dashboard de Auditoría Científica (`/review-scientific-article/dashboard`)

- **Acceso protegido por TOPT**: tras verificar el código en `/review-scientific-article/access`, el flujo redirige automáticamente a `/review-scientific-article/dashboard`. Cualquier petición sin cookie `rsa_topt_access_v1` válida redirige (`302`) a `/access` y la API `/review-scientific-article/api/research` responde `401`.
- **Componentes Storybook (CSF3)**: `components/search-bar.{js,stories.js}`, `components/article-audit-card.{js,stories.js}`, `components/collection-summary.{js,stories.js}` y `components/dashboard.{js,css}`.
- **Iconos vectoriales originales (`generate-icons`)**: biblioteca original de 14 iconos SVG monocromáticos en `icons/` (`icons.json`, `sprite.svg`, `svg/`, `icons.css`, `manifest.json`), validada con `generate-icons/scripts/validate.py`.
- **Motor de búsqueda y auditoría Sampieri 6ª Ed.** (`research-api.php`): consulta OpenAlex, arXiv y GitHub desde el servidor; ejecuta la rúbrica de Hernández-Sampieri (6ª Ed.) usando **Groq** (`GROQ_API_KEY`, modelo `openai/gpt-oss-120b` con respaldo automático `openai/gpt-oss-20b`) como proveedor principal (con soporte para `OPENROUTER_API_KEY`, `GEMINI_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY` y respaldo determinista local). Además expone `GET/POST/DELETE /review-scientific-article/api/ai-key` para que cada usuario pueda configurar su propia API key cifrada en servidor dentro de una cookie `HttpOnly; SameSite=Strict` (`rsa_ai_key_v1`, 2 h), sin guardarla en `localStorage` ni en disco.

Cuando agregues recursos que el navegador deba cargar o nuevas rutas de API, define de forma explícita sus URL públicas y cómo las servirá Caddy o el enrutador PHP. Comprueba la integración tanto en la web como en el entorno local de escritorio.
