<?php
declare(strict_types=1);
/**
 * Políticas de uso de la plataforma (se muestran en /privacy, antes del contrato de registro y del DPA):
 * Privacidad, RaaS (pago por uso, deuda, descargas, bloqueo y retención), conservación y eliminación, y cookies.
 * Tienen su propia versión y huella SHA-256. POLICY_CONSENT_VERSION (policy-consent-lib.php) es esta versión: al cambiarla, todas
 * las personas deben volver a aceptar antes de usar la plataforma. Las reglas de cobro las aplica raas-debt-lib.php con estas mismas
 * cifras (RAAS_DEBT_*); tests/test_platform_policies.php comprueba que el texto y el código digan lo mismo.
 */

const HASHCOD_POLICIES_VERSION = '2026.12.03-1';

function hashcodPlatformPolicies(): array
{
    return [
        'version' => HASHCOD_POLICIES_VERSION,
        'published_date' => '3 de diciembre de 2026',
        'effective_date' => '4 de diciembre de 2026 (00:00 UTC)',
        'title' => 'Políticas de uso de Hashcod Codespace',
        'summary' => 'Estas políticas explican qué datos trata la plataforma, cómo se cobra el uso (RaaS), qué pasa si no se paga, cuánto tiempo se conservan los datos y qué cookies se usan. Se aceptan al marcar la casilla de la plataforma y se aplican junto con el Documento de Aceptación Contractual y la Licencia de procesamiento de datos (DPA) que siguen en esta página.',
        'policies' => [
            [
                'id' => 'politica-privacidad',
                'title' => 'Política de Privacidad',
                'sections' => [
                    ['title' => '1. Quién trata tus datos', 'paragraphs' => [
                        'El responsable es Emil Enmanuel Pieter Mora, persona física comerciante, con el establecimiento DIKTATCART y la marca HASHCOD (Hashcod Codespace), La Vega, República Dominicana. Canal de privacidad y soporte: WhatsApp +1 829 472 1257.',
                    ]],
                    ['title' => '2. Qué datos tratamos', 'bullets' => [
                        'Cuenta: correo electrónico, identificador interno de la cuenta, el método con el que entras y el estado de tu acceso (Premium+, invitaciones, complementos).',
                        'Sesión y seguridad: cookies firmadas de la sesión (ver Política de Cookies), una huella cifrada de la dirección IP como evidencia de aceptación, límites de frecuencia y señales técnicas de seguridad de la conexión.',
                        'Bitácora: tus entradas a la plataforma, cada herramienta que abres con su precio RaaS y los archivos que subes a Files. Cada registro lleva una firma que impide alterarlo sin que se note.',
                        'Cobros y pagos RaaS: lo usado por mes, tu saldo, tu referencia de pago (HC-…), y los pagos o ajustes que registra DIKTATCART con su fecha y una nota.',
                        'Tu trabajo: archivos de Files, Buzón y Hashcod Send, el estado de tu espacio de trabajo, los repositorios y bloques de código de tu tooldock, constancias y lo que crees con las herramientas.',
                        'Registro de plataformas: los datos del formulario de registro descritos en el Documento de Aceptación Contractual.',
                    ]],
                    ['title' => '3. Para qué los usamos', 'paragraphs' => [
                        'Para darte el servicio y sus herramientas; medir y cobrar el uso RaaS; aplicar estas políticas (incluido el bloqueo por deuda); proteger la plataforma y a sus usuarios; conservar evidencia de lo aceptado; y atenderte. No vendemos tus datos ni los usamos para publicidad. El uso de inteligencia artificial se rige por la sección 14 de la Licencia de procesamiento de datos.',
                        'Bases: la ejecución del servicio que solicitas, tu consentimiento al aceptar estas políticas, el cumplimiento de obligaciones legales (contables, fiscales y de protección de datos) y el interés legítimo en la seguridad y en cobrar lo usado.',
                    ]],
                    ['title' => '4. Con quién se comparten', 'paragraphs' => [
                        'Solo con los proveedores que hacen funcionar la plataforma, listados en el Anexo 5 de la Licencia de procesamiento de datos (Supabase, Railway, Cloudflare cuando esté activado y WhatsApp si escribes por ese canal). Cuando agregas un repositorio a tu tooldock, el servidor consulta a GitHub los datos públicos de ese repositorio y la foto de su dueño; tu navegador no se conecta a GitHub. También se entregarán datos cuando una autoridad competente lo exija conforme a la ley.',
                    ]],
                    ['title' => '5. Tus derechos', 'paragraphs' => [
                        'Conforme a la Ley núm. 172-13 puedes pedir acceso, rectificación, actualización, cancelación u oposición sobre tus datos personales, por el canal de privacidad. Indica que es una solicitud de privacidad y no envíes contraseñas ni claves.',
                        'Un bloqueo por deuda (Política RaaS) limita el uso del servicio y el acceso a tus archivos de trabajo, pero no tus derechos sobre tus datos personales: puedes seguir ejerciéndolos por ese canal.',
                    ]],
                    ['title' => '6. Seguridad', 'paragraphs' => [
                        'Las cookies van firmadas, los campos sensibles se guardan cifrados, la bitácora y la evidencia de aceptación son de solo añadir y cada descarga de archivos se comprueba en el servidor. Ningún sistema elimina todo riesgo; las medidas se revisan con la operación de la plataforma.',
                    ]],
                    ['title' => '7. Edad mínima', 'paragraphs' => ['La plataforma es para personas de 18 años o más.']],
                    ['title' => '8. Cambios', 'paragraphs' => [
                        'Cada versión tiene número y huella SHA-256. Un cambio que te imponga nuevas obligaciones se presenta para que lo aceptes de nuevo antes de seguir usando la plataforma.',
                    ]],
                ],
            ],
            [
                'id' => 'politica-raas',
                'title' => 'Política RaaS: pago por uso, deuda, descargas y bloqueo',
                'sections' => [
                    ['title' => '1. Qué es RaaS', 'paragraphs' => [
                        'RaaS es el único plan de Premium+: no hay cuota fija; pagas cada mes solo lo que usaste. Cada herramienta tiene su precio por uso, que se muestra en la página de pago antes de usarla. Algunas tienen precio propio (por ejemplo, la entrada a Jupyter MFA o cada certificado PSOT). Files, Buzón y el Manual no se cobran.',
                    ]],
                    ['title' => '2. Cómo se mide', 'paragraphs' => [
                        'Cada uso cobrado queda en tu bitácora, con su fecha y su precio, y firmado para que no pueda cambiarse sin que se note. Un registro alterado no se cobra. Puedes ver el detalle en tu bitácora y el total del mes en tu resumen RaaS.',
                    ]],
                    ['title' => '3. Ciclo de cobro y vencimiento', 'paragraphs' => [
                        'Cada mes cierra el último día a las 11:59 p. m. (UTC). Lo usado en un mes cerrado y no pagado es tu saldo pendiente.',
                        'El saldo vence el día 15 del mes siguiente, a las 11:59 p. m., hora de República Dominicana.',
                        'Si tu saldo es menor de US$1.00, no se cobra todavía: pasa al mes siguiente y se suma a lo que uses.',
                    ]],
                    ['title' => '4. Cómo pagar', 'paragraphs' => [
                        'Pagas por WhatsApp (+1 829 472 1257) indicando tu referencia de cuenta (HC-…), que ves en la plataforma. DIKTATCART confirma el pago y lo registra; al registrarse, tu saldo se actualiza. Lo que pagues de más queda a tu favor para los meses siguientes.',
                    ]],
                    ['title' => '5. Con deuda no se descarga nada', 'paragraphs' => [
                        'Desde que cierra el mes y mientras tengas un saldo pendiente de US$1.00 o más, no puedes descargar nada de la plataforma: ni archivos de Files, Buzón, Hashcod Send o la Nube, ni constancias, ni lo que exporten las herramientas. Puedes seguir usando la plataforma y viendo las vistas previas. Al pagar, las descargas vuelven al momento.',
                    ]],
                    ['title' => '6. Bloqueo por falta de pago', 'paragraphs' => [
                        'Si llega el vencimiento sin que se registre el pago, tu cuenta queda bloqueada: no puedes usar las herramientas ni ver o descargar tus archivos. Mientras tanto solo puedes entrar y salir de tu cuenta, ver tu saldo, tu bitácora y estas políticas, y pagar.',
                    ]],
                    ['title' => '7. Retención de tus archivos y tu trabajo', 'paragraphs' => [
                        'Durante el bloqueo, tus archivos y todo tu trabajo quedan retenidos: se conservan intactos y sin acceso hasta que pagues. Al pagar, la cuenta se desbloquea y todo vuelve como estaba.',
                        'La retención no es una forma de pago ni una cesión: Hashcod no usa, no vende, no publica ni se hace dueño de tus archivos o tu trabajo, y la deuda solo se paga con dinero.',
                    ]],
                    ['title' => '8. Fin de la retención', 'paragraphs' => [
                        'Si pasan 90 días desde el bloqueo sin pago, Hashcod podrá eliminar la cuenta y su contenido de forma definitiva. La fecha límite se muestra en la pantalla de la cuenta bloqueada. Eliminar la cuenta no extingue la deuda, que podrá reclamarse por las vías legales.',
                    ]],
                    ['title' => '9. Reclamos', 'paragraphs' => [
                        'Si crees que un cobro es incorrecto, escríbenos por el canal antes del vencimiento con tu referencia y el detalle. Si el reclamo procede, se corrige con un ajuste en tu saldo. Esto no limita tu derecho a reclamar ante Pro Consumidor conforme a la Ley núm. 358-05 cuando la relación sea de consumo.',
                    ]],
                    ['title' => '10. Cambios de precios', 'paragraphs' => [
                        'Los precios se publican antes de aplicarse y nunca se aplican hacia atrás: cada uso se cobra al precio que tenía cuando ocurrió.',
                    ]],
                    ['title' => '11. Entrada en vigor', 'paragraphs' => [
                        'Estas reglas se aplican a los usos desde el 4 de diciembre de 2026 a las 00:00 (UTC). Lo usado antes de esa fecha no genera deuda, bloqueo ni límite de descargas bajo esta política.',
                    ]],
                ],
            ],
            [
                'id' => 'politica-conservacion',
                'title' => 'Política de Conservación y Eliminación de Datos',
                'sections' => [
                    ['title' => '1. Cuánto tiempo se conserva cada cosa', 'bullets' => [
                        'Tu cuenta y tu trabajo: mientras la cuenta exista, o hasta que borres lo que quieras borrar.',
                        'Archivos de una cuenta bloqueada por deuda: retenidos hasta 90 días desde el bloqueo (Política RaaS).',
                        'Bitácora, cobros y pagos RaaS: se conservan para la contabilidad, la evidencia de lo cobrado y el cumplimiento de obligaciones fiscales, por el tiempo que esas obligaciones exijan, aunque la cuenta se elimine.',
                        'Contadores RaaS del navegador y de la cuenta: tres meses.',
                        'Evidencia de aceptación de estas políticas: se conserva como prueba de lo aceptado, con la versión y la huella del texto.',
                    ]],
                    ['title' => '2. Al eliminar una cuenta', 'paragraphs' => [
                        'Se elimina el acceso de la cuenta y, en un plazo razonable, el contenido asociado a ella. Se conservan solo los registros que la ley o estas políticas obligan a mantener (cobros, pagos y evidencia de aceptación).',
                    ]],
                ],
            ],
            [
                'id' => 'politica-cookies',
                'title' => 'Política de Cookies y Almacenamiento Local',
                'sections' => [
                    ['title' => '1. Cookies que usa la plataforma', 'paragraphs' => [
                        'Solo cookies propias y necesarias para que la plataforma funcione, firmadas por el servidor para que no puedan falsificarse:',
                    ], 'bullets' => [
                        'hashcod_auth_v1: tu sesión de cuenta.',
                        'hashcod_platform_period_v1: tu acceso a la plataforma.',
                        'hashcod_policy_consent_v1: la prueba de que aceptaste estas políticas.',
                        'hashcod_visitor_v1: un identificador anónimo del navegador para la actividad y el consumo RaaS sin sesión.',
                        'Cookies de funciones concretas cuando las usas (invitados, inicio de sesión, herramientas como el Cuaderno de IA) y del acceso administrativo.',
                    ]],
                    ['title' => '2. Sin publicidad ni rastreo', 'paragraphs' => [
                        'La plataforma no usa cookies de publicidad ni de analítica de terceros. Si Cloudflare Turnstile está activado, Cloudflare puede usar las suyas para comprobar que la conexión es legítima.',
                    ]],
                    ['title' => '3. Almacenamiento local', 'paragraphs' => [
                        'El navegador guarda preferencias en tu propio equipo (por ejemplo, el borde donde dejaste la tooldock o el estado de un editor). Puedes borrarlas desde tu navegador; la plataforma seguirá funcionando.',
                    ]],
                ],
            ],
        ],
        'legal_references' => [
            'Ley núm. 172-13 sobre Protección Integral de los Datos Personales.',
            'Ley núm. 358-05 General de Protección de los Derechos del Consumidor o Usuario.',
            'Ley núm. 126-02 sobre Comercio Electrónico, Documentos y Firmas Digitales.',
        ],
    ];
}

function hashcodPlatformPoliciesCanonicalText(): string
{
    $p = hashcodPlatformPolicies();
    $lines = [$p['title'], 'Versión: ' . $p['version'], 'Publicada: ' . $p['published_date'], 'Vigente desde: ' . $p['effective_date'], $p['summary']];
    foreach ($p['policies'] as $policy) {
        $lines[] = '## ' . $policy['title'];
        foreach ($policy['sections'] as $section) {
            $lines[] = '### ' . $section['title'];
            foreach ($section['paragraphs'] ?? [] as $text) $lines[] = $text;
            foreach ($section['bullets'] ?? [] as $text) $lines[] = '- ' . $text;
        }
    }
    foreach ($p['legal_references'] as $ref) $lines[] = 'Referencia: ' . $ref;
    return implode("\n", $lines) . "\n";
}

function hashcodPlatformPoliciesSha256(): string
{
    return hash('sha256', hashcodPlatformPoliciesCanonicalText());
}
