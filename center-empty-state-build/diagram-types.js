// The 44 visual types of the diagram-design skill (assets/diagram-design/references/type-<id>.md), grouped for the picker.
// Rows: [id, label, what it shows]. Ids must match the skill's files; tests/test_diagram_design.php checks the count on the server.
export const DIAGRAM_GROUPS = [
  { id: 'systems', title: 'Sistemas y arquitectura', types: [
    ['architecture', 'Arquitectura', 'Componentes y conexiones de un sistema en una sola vista.'],
    ['architecture-delta', 'Arquitectura (antes / después)', 'Cambio estructural entre dos topologías sincronizadas, con lista de cambios.'],
    ['it-state', 'Estado actual de TI', 'Panorama heredado por fase o departamento: el "antes".'],
    ['high-level', 'Alto nivel', 'Pila de datos de punta a punta sobre un clúster de contenedores.'],
    ['deployment', 'Despliegue', 'Dónde corre el software: zonas, hosts, artefactos, réplicas y puertos.'],
    ['dependency', 'Dependencias', 'Qué depende de qué, con ramificaciones y ciclos que un árbol no expresa.'],
    ['dp-integration', 'Integración de plataforma de datos', 'Fuentes → núcleo → consumidores.'],
    ['dp-security-matrix', 'Matriz de seguridad', 'Permisos de acceso por rol y componente.'],
    ['medallion', 'Medallón', 'Almacenamiento por niveles de calidad con políticas de acceso.'],
    ['data-flow', 'Flujo de datos', 'Quién hace qué en cada paso de un pipeline, por rol.'],
  ] },
  { id: 'process', title: 'Procesos y lógica', types: [
    ['flowchart', 'Diagrama de flujo', 'Lógica de decisión con ramas.'],
    ['sequence', 'Secuencia', 'Mensajes ordenados en el tiempo entre actores.'],
    ['state', 'Máquina de estados', 'Estados, transiciones y condiciones.'],
    ['swimlane', 'Carriles (swimlane)', 'Proceso entre áreas con traspasos.'],
    ['process', 'Proceso', 'Proceso secuencial de varios actores con entrega de datos.'],
    ['loop', 'Ciclo / volante', 'Ciclo que se refuerza: el último paso alimenta al primero.'],
    ['journey', 'Recorrido de usuario', 'Qué hace una persona en cada etapa y cómo se siente.'],
    ['story-map', 'Mapa de historias', 'Columna narrativa dividida en entregas, con la línea de corte.'],
    ['kanban', 'Kanban', 'Trabajo en curso por estado, con límites y bloqueos.'],
  ] },
  { id: 'data', title: 'Datos y modelos', types: [
    ['er', 'Entidad-relación', 'Entidades, campos y relaciones.'],
    ['db-schema', 'Esquema de base de datos', 'Tablas físicas: tipos SQL, restricciones, índices y claves foráneas.'],
    ['uml-class', 'Clases UML', 'Clases con operaciones, herencia y composición.'],
  ] },
  { id: 'structure', title: 'Jerarquía y estructura', types: [
    ['tree', 'Árbol', 'Relaciones padre → hijos.'],
    ['org-chart', 'Organigrama', 'Responsables, dependencias, enrutamiento y escalamiento.'],
    ['nested', 'Anidado', 'Jerarquía por contención o alcance.'],
    ['layers', 'Capas', 'Niveles de abstracción apilados.'],
    ['pyramid', 'Pirámide / embudo', 'Jerarquía ordenada o pérdida de conversión.'],
    ['venn', 'Venn', 'Solapamiento entre conjuntos.'],
    ['exploded', 'Axonométrico explotado', 'Partes de un objeto separadas en un eje: desmontaje o ensamblaje.'],
    ['axonometric-plan', 'Plano axonométrico', 'Una planta o sitio visto desde arriba, con habitaciones y mobiliario.'],
  ] },
  { id: 'time', title: 'Tiempo', types: [
    ['timeline', 'Línea de tiempo', 'Eventos ubicados en el tiempo.'],
    ['gantt', 'Gantt', 'Tareas y fases sobre un calendario.'],
  ] },
  { id: 'charts', title: 'Gráficas', types: [
    ['bar', 'Barras', 'Comparación cuantitativa entre categorías.'],
    ['waterfall', 'Cascada', 'Un total inicial puenteado a uno final por aportes con signo.'],
    ['treemap', 'Treemap', 'Partes de un todo donde importan los tamaños relativos.'],
    ['heatmap', 'Mapa de calor', 'Datos cruzados: el relleno codifica el valor de cada celda.'],
    ['line', 'Líneas', 'Tendencias, pendiente entre dos estados, distribuciones y ranking.'],
    ['scatter', 'Dispersión', 'Correlación o distribución de dos variables (burbujas y enjambre).'],
    ['radar', 'Radar', 'Varias entidades puntuadas en 3–5 criterios.'],
    ['polar', 'Polar', 'Una serie cuantitativa en categorías cíclicas.'],
    ['sankey', 'Sankey', 'Una cantidad que se divide y une entre etapas; el ancho es la cantidad.'],
    ['quadrant', 'Cuadrante', 'Posicionamiento o priorización en dos ejes.'],
  ] },
  { id: 'analysis', title: 'Análisis', types: [
    ['fishbone', 'Espina de pescado', 'Causas de un efecto, agrupadas por categoría.'],
    ['wardley', 'Mapa de Wardley', 'Cadena de valor frente a evolución: qué construir, comprar y qué se mueve.'],
  ] },
];

export const DIAGRAM_TYPES = DIAGRAM_GROUPS.flatMap(group => group.types.map(([id, label, desc]) => ({ id, label, desc, group: group.title })));
export const TYPE_BY_ID = Object.fromEntries(DIAGRAM_TYPES.map(type => [type.id, type]));

export const VARIANTS = { light: 'Claro', dark: 'Oscuro', full: 'Editorial' };
export const SIZES = {
  'doc-inline': 'Documento (en línea)', 'doc-wide': 'Documento (ancho)', 'slide-16x9': 'Diapositiva 16:9', 'slide-4x3': 'Diapositiva 4:3', 'social-og': 'Redes (OG 1200×630)',
  'social-square': 'Redes (cuadrado)', 'print-a4-landscape': 'Impresión A4 horizontal', 'print-a3-landscape': 'Impresión A3 horizontal', 'print-letter-landscape': 'Impresión Carta horizontal', fit: 'Ajustar al contenido',
};
export const DETAILS = { faithful: 'Fiel (hasta 24 nodos, por zonas)', balanced: 'Equilibrado (hasta 12)', simplified: 'Simplificado (hasta 7)' };
export const AUDIENCES = { engineer: 'Ingeniería', mixed: 'Mixta', executive: 'Directiva' };
