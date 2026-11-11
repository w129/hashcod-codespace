<?php
declare(strict_types=1);

/**
 * A made-up set of requests (no real person or account) and questions an administrator would ask, each with the requests
 * that answer it. Used by tests/eval/admin_search_eval.php to measure every stage of admin-search-lib.php and by
 * tests/security/test-admin-search.php. Three kinds of question:
 *   exact       the words (an e-mail, a number, a file name) are in the request
 *   paraphrase  the question says the same thing with other words
 *   related     the answer includes requests tied to the obvious one by account, file, server or contact
 */
require_once __DIR__ . '/../../admin-search-lib.php';

return (static function (): array {
    $t = 1794000000;   // a fixed "now" for the fixture
    $day = 86400;
    $ai = fn($id, $email, $agent, $task, $plan, $status, $age, $contact = '', $ref = '') => adminSearchDoc('ai', $id, "Acceso para $agent · $email",
        ['Correo' => $email, 'Agente' => $agent, 'Tarea' => $task, 'Plan' => $plan, 'Referencia' => $ref, 'Contacto' => $contact], $status, $t - $age * $day, ['account' => $email, 'contact' => $contact], 'solicitudes-ia');
    $co = fn($id, $email, $holder, $asset, $desc, $files, $status, $age, $number = '', $reason = '') => adminSearchDoc('constancia', $id, "Constancia de «{$asset}»",
        ['Titular' => $holder, 'Correo' => $email, 'Obra' => $asset, 'Descripción' => $desc, 'Archivos' => $files, 'Número' => $number, 'Motivo' => $reason], $status, $t - $age * $day, ['account' => $email, 'file' => $asset], 'constancias');
    $re = fn($id, $reason, $details, $url, $contact, $server, $owner, $status, $age, $resolution = '') => adminSearchDoc('report', $id, "Denuncia: $reason",
        ['Motivo' => $reason, 'Detalles' => $details, 'Dirección' => $url, 'Contacto' => $contact, 'Servidor' => $server, 'Dueño del servidor' => $owner, 'Resolución' => $resolution], $status, $t - $age * $day, ['account' => $owner, 'server' => $server, 'contact' => $contact], 'denuncias');
    $fi = fn($id, $name, $type, $who, $email, $phone, $note, $age) => adminSearchDoc('file', $id, "Documento «{$name}»",
        ['Archivo' => $name, 'Tipo' => $type, 'Subido por' => $who, 'Correo' => $email, 'Teléfono' => $phone, 'Nota' => $note], 'uploaded', $t - $age * $day, ['account' => $email, 'file' => $name], 'revisar-solicitudes');

    $docs = [
        // ---- Solicitudes de IA
        $ai('a01', 'ana.rojas@example.com', 'Claude Code', 'Migrar la base de datos de facturación de MySQL a PostgreSQL sin perder los pagos históricos', 'Pro', 'pending', 9, '+18095550101'),
        $ai('a02', 'luis.mendez@example.org', 'Cursor', 'Corregir el formulario de inicio de sesión que no deja entrar desde el teléfono', 'Gratis', 'pending', 2),
        $ai('a03', 'carla.pena@example.net', 'Devin', 'Escribir pruebas automáticas para el carrito de compras de la tienda', 'Pro', 'approved', 30),
        $ai('a04', 'tomas.vidal@example.com', 'Gemini CLI', 'Traducir la documentación del proyecto al inglés y al portugués', 'Gratis', 'rejected', 21),
        $ai('a05', 'ines.cabral@example.org', 'Claude Code', 'Revisar la seguridad de la API de pagos y buscar inyecciones SQL', 'Pro', 'pending', 12, 'ines@seguridad.example'),
        $ai('a06', 'pablo.sosa@example.com', 'Codex', 'Optimizar las consultas lentas del panel de reportes de ventas', 'Pro', 'approved', 44),
        $ai('a07', 'marta.diaz@example.net', 'Cursor', 'Crear una aplicación móvil para reservar citas en una clínica dental', 'Gratis', 'pending', 1),
        $ai('a08', 'jorge.lima@example.com', 'Claude Code', 'Automatizar el despliegue en Railway con una canalización de integración continua', 'Pro', 'approved', 60),
        $ai('a09', 'rosa.marte@example.org', 'Grok Build', 'Generar imágenes de producto para el catálogo de zapatos', 'Gratis', 'rejected', 15),
        $ai('a10', 'kevin.ortiz@example.com', 'Devin', 'Conectar la plataforma con el servicio de mensajes de WhatsApp para avisar a los clientes', 'Pro', 'pending', 3, 'kevin@agencia.example'),
        $ai('a11', 'sofia.nunez@example.net', 'Claude Code', 'Reescribir el módulo de inventario del almacén que falla al contar existencias', 'Pro', 'pending', 8),
        $ai('a12', 'dario.pimentel@example.com', 'Antigravity', 'Analizar los registros del servidor para encontrar por qué se cae cada madrugada', 'Gratis', 'approved', 18),
        $ai('a13', 'ana.rojas@example.com', 'Cursor', 'Añadir exportación a Excel de las facturas del mes', 'Pro', 'approved', 40, '+18095550101'),
        $ai('a14', 'hector.bravo@example.org', 'Claude Code', 'Montar un sitio de noticias con suscripción de pago para lectores', 'Pro', 'pending', 5),
        // ---- Solicitudes de constancia
        $co('c01', 'ana.rojas@example.com', 'Ana Rojas', 'Atlas de Rutas', 'Aplicación de mapas para repartidores con cálculo del camino más corto', 'atlas.zip, rutas.py, README.md', 'issued', 35, 'HC-2026-000014'),
        $co('c02', 'carla.pena@example.net', 'Carla Peña', 'Tienda Brisa', 'Código de una tienda en línea de ropa con carrito y pasarela de cobro', 'tienda-brisa.zip', 'pending', 4),
        $co('c03', 'miguel.tavarez@example.com', 'Miguel Tavárez', 'Sinfonía Caribe', 'Partitura y grabación de una obra musical para orquesta', 'sinfonia-caribe.pdf, sinfonia.wav', 'pending', 10),
        $co('c04', 'laura.espinal@example.org', 'Laura Espinal', 'Manual de Cocina Criolla', 'Libro de recetas dominicanas con fotografías propias', 'manual-cocina.pdf', 'rejected', 25, '', 'El archivo no coincide con la huella declarada'),
        $co('c05', 'pablo.sosa@example.com', 'Pablo Sosa', 'Panel Ventas Pro', 'Tablero de indicadores comerciales con gráficos en tiempo real', 'panel-ventas.zip', 'issued', 50, 'HC-2026-000009'),
        $co('c06', 'diana.frias@example.net', 'Diana Frías', 'Logo Aurora', 'Identidad visual y logotipo de una marca de cosméticos', 'aurora-logo.svg, aurora-manual.pdf', 'pending', 6),
        $co('c07', 'jorge.lima@example.com', 'Jorge Lima', 'Despliegue Uno', 'Guiones de infraestructura como código para publicar servicios', 'deploy.tf, pipeline.yml', 'issued', 58, 'HC-2026-000005'),
        $co('c08', 'elena.guzman@example.org', 'Elena Guzmán', 'Novela El Faro', 'Manuscrito de una novela de misterio ambientada en un pueblo costero', 'el-faro.docx', 'pending', 13),
        $co('c09', 'sofia.nunez@example.net', 'Sofía Núñez', 'Inventario Ágil', 'Sistema de control de existencias para ferreterías', 'inventario-agil.zip', 'rejected', 20, '', 'Falta el documento de identidad del titular'),
        $co('c10', 'raul.castillo@example.com', 'Raúl Castillo', 'Curso de Guitarra', 'Vídeos y cuaderno de ejercicios para aprender guitarra desde cero', 'curso-guitarra.mp4, ejercicios.pdf', 'pending', 2),
        $co('c11', 'hector.bravo@example.org', 'Héctor Bravo', 'Diario La Mañana', 'Plantillas y código del sitio de un periódico digital', 'la-manana.zip', 'pending', 5),
        $co('c12', 'miguel.tavarez@example.com', 'Miguel Tavárez', 'Bolero Azul', 'Letra y melodía de una canción romántica', 'bolero-azul.pdf', 'issued', 70, 'HC-2026-000002'),
        // ---- Denuncias
        $re('r01', 'Suplantación de identidad (phishing)', 'La página imita el acceso de un banco y pide la clave y el número de tarjeta', 'https://banco-seguro.p.example/entrar', 'victima1@example.com', 'srv-kevin-01', 'kevin.ortiz@example.com', 'open', 3),
        $re('r02', 'Software malicioso', 'El servidor reparte un instalador que bloquea los archivos y pide un rescate', 'https://descargas.p.example/setup.exe', 'soporte@antivirus.example', 'srv-dario-02', 'dario.pimentel@example.com', 'actioned', 16, 'Servidor suspendido tras confirmar el archivo'),
        $re('r03', 'Contenido con derechos de autor', 'Publican completa mi novela sin permiso y cobran por descargarla', 'https://libros.p.example/el-faro', 'elena.guzman@example.org', 'srv-rosa-01', 'rosa.marte@example.org', 'open', 11),
        $re('r04', 'Correo no deseado', 'Desde esta dirección salen miles de mensajes publicitarios de apuestas', 'https://promo.p.example', 'abuso@correo.example', 'srv-tomas-03', 'tomas.vidal@example.com', 'dismissed', 22, 'No se pudo reproducir'),
        $re('r05', 'Estafa', 'Venden entradas falsas para un concierto y no responden después de cobrar', 'https://entradas.p.example', 'compras@example.net', 'srv-kevin-01', 'kevin.ortiz@example.com', 'open', 1),
        $re('r06', 'Contenido con derechos de autor', 'Usan mi logotipo y mis fotografías de producto en otra tienda', 'https://copia.p.example/aurora', 'diana.frias@example.net', 'srv-hector-01', 'hector.bravo@example.org', 'open', 9),
        $re('r07', 'Minería de criptomonedas', 'La página carga un guion que usa el procesador de los visitantes para minar', 'https://juegos.p.example', 'vigilancia@example.org', 'srv-luis-01', 'luis.mendez@example.org', 'actioned', 28, 'Proyecto retirado'),
        $re('r08', 'Acoso', 'Publican mi dirección y mi teléfono para que me molesten', 'https://foro.p.example/hilo/88', 'afectada@example.com', 'srv-tomas-03', 'tomas.vidal@example.com', 'open', 14),
        // ---- Documentos subidos
        $fi('f01', 'contrato-atlas.pdf', 'application/pdf', 'Ana Rojas', 'ana.rojas@example.com', '+18095550101', 'Contrato firmado con la empresa de mensajería', 34),
        $fi('f02', 'cedula-sofia.jpg', 'image/jpeg', 'Sofía Núñez', 'sofia.nunez@example.net', '+18295550144', 'Documento de identidad que pidieron para la constancia', 7),
        $fi('f03', 'comprobante-pago-marzo.pdf', 'application/pdf', 'Carla Peña', 'carla.pena@example.net', '+18495550190', 'Recibo de la transferencia del plan Pro', 29),
        $fi('f04', 'sinfonia-caribe.pdf', 'application/pdf', 'Miguel Tavárez', 'miguel.tavarez@example.com', '+18095550177', 'Partitura completa para registrar la obra', 10),
        $fi('f05', 'poder-notarial.pdf', 'application/pdf', 'Laura Espinal', 'laura.espinal@example.org', '+18095550123', 'Autorización para que mi abogada gestione el registro', 24),
        $fi('f06', 'factura-servidor-abril.pdf', 'application/pdf', 'Jorge Lima', 'jorge.lima@example.com', '+18095550166', 'Factura del alojamiento para la deducción fiscal', 12),
        $fi('f07', 'aurora-logo.svg', 'image/svg+xml', 'Diana Frías', 'diana.frias@example.net', '+18295550111', 'Archivo original del logotipo con fecha de creación', 6),
        $fi('f08', 'captura-banco-falso.png', 'image/png', 'Víctima', 'victima1@example.com', '+18095550199', 'Pantallazo de la página que me robó la clave', 3),
    ];

    $q = fn(string $type, string $text, array $ids) => ['type' => $type, 'q' => $text, 'expect' => $ids];
    $queries = [
        // exact
        $q('exact', 'ana.rojas@example.com', ['ai:a01', 'ai:a13', 'constancia:c01', 'file:f01']),
        $q('exact', 'HC-2026-000009', ['constancia:c05']),
        $q('exact', 'contrato-atlas.pdf', ['file:f01']),
        $q('exact', 'srv-kevin-01', ['report:r01', 'report:r05']),
        $q('exact', 'Sinfonía Caribe', ['constancia:c03', 'file:f04']),
        $q('exact', 'solicitudes de Devin', ['ai:a03', 'ai:a10']),
        $q('exact', 'phishing', ['report:r01']),
        $q('exact', 'Miguel Tavárez', ['constancia:c03', 'constancia:c12', 'file:f04']),
        $q('exact', 'poder notarial', ['file:f05']),
        $q('exact', '+18095550101', ['ai:a01', 'ai:a13', 'file:f01']),
        $q('exact', 'denuncias de derechos de autor', ['report:r03', 'report:r06']),
        $q('exact', 'inventario', ['ai:a11', 'constancia:c09']),
        // paraphrase
        $q('paraphrase', 'alguien que quiere pasar sus datos de cobros a otro motor de base de datos', ['ai:a01']),
        $q('paraphrase', 'no pueden entrar a su cuenta desde el celular', ['ai:a02']),
        $q('paraphrase', 'página que finge ser un banco para robar contraseñas', ['report:r01', 'file:f08']),
        $q('paraphrase', 'ransomware', ['report:r02']),
        $q('paraphrase', 'piratería de un libro', ['report:r03']),
        $q('paraphrase', 'registro de una pieza de música', ['constancia:c03', 'constancia:c12', 'file:f04']),
        $q('paraphrase', 'quieren publicar su servicio automáticamente en la nube', ['ai:a08', 'constancia:c07']),
        $q('paraphrase', 'el sitio se cuelga por las noches', ['ai:a12']),
        $q('paraphrase', 'recetario', ['constancia:c04']),
        $q('paraphrase', 'boletos fraudulentos para un espectáculo', ['report:r05']),
        $q('paraphrase', 'marca de maquillaje', ['constancia:c06']),
        $q('paraphrase', 'publicaron mis datos personales para hostigarme', ['report:r08']),
        $q('paraphrase', 'comprobante de que pagó la suscripción', ['file:f03']),
        $q('paraphrase', 'auditoría de vulnerabilidades', ['ai:a05']),
        $q('paraphrase', 'clases para tocar un instrumento', ['constancia:c10']),
        $q('paraphrase', 'spam de casinos', ['report:r04']),
        $q('paraphrase', 'app para turnos del dentista', ['ai:a07']),
        $q('paraphrase', 'usan la computadora de la gente para generar monedas digitales', ['report:r07']),
        // related: the obvious request and what hangs from it
        $q('related', 'denuncia por estafa de entradas y qué más ha pedido el dueño de ese servidor', ['report:r05', 'report:r01', 'ai:a10']),
        $q('related', 'constancia rechazada por falta de documento de identidad', ['constancia:c09', 'file:f02', 'ai:a11']),
        $q('related', 'todo lo de la novela El Faro', ['constancia:c08', 'report:r03']),
        $q('related', 'logotipo Aurora copiado', ['report:r06', 'constancia:c06', 'file:f07']),
        $q('related', 'servidor suspendido por software malicioso y su dueño', ['report:r02', 'ai:a12']),
        $q('related', 'periódico digital', ['constancia:c11', 'ai:a14', 'report:r06']),
        $q('related', 'aplicación de mapas para repartidores', ['constancia:c01', 'file:f01', 'ai:a01', 'ai:a13']),
        $q('related', 'acoso en un foro', ['report:r08', 'report:r04', 'ai:a04']),
    ];
    return ['docs' => $docs, 'queries' => $queries, 'now' => $t];
})();
