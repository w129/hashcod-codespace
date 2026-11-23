<?php
declare(strict_types=1);
/**
 * Registry of this platform's own Android apps, distributed as installable APKs. Scanning the QR
 * in the "Instalador APK" Toolbook tool (or opening /instalador-apk directly on the phone) shows
 * this list; each entry's "Descargar" button downloads the committed APK via
 * /instalador-apk/descargar. Add a new tool here once its APK is built and committed (see
 * twindesk-android/dist/ for the pattern) — nothing else needs its own install page or route.
 */
const APP_INSTALLER_APPS = [
    [
        'id' => 'pdfcraft',
        'name' => 'PdfCraft',
        'description' => 'Lee, anota y organiza tus documentos PDF.',
        'icon' => '/assets/pdfcraft/icon.png',
        'apkPath' => __DIR__ . '/apk-downloads/pdfcraft.apk',
        'filename' => 'PdfCraft.apk',
    ],
    [
        'id' => 'hashcod-command',
        'name' => 'Hashcod Command',
        'description' => 'La herramienta Hatch (editor de código) de la plataforma, en una app para tu teléfono.',
        'apkPath' => __DIR__ . '/hashcod-command-android/dist/hashcod-command-debug.apk',
        'filename' => 'HashcodCommand.apk',
    ],
    [
        'id' => 'twindesk',
        'name' => 'TwinDesk',
        'description' => 'Conecta tu teléfono a Hashcod Codespace: ves y controlás su pantalla desde la plataforma.',
        'apkPath' => __DIR__ . '/twindesk-android/dist/twindesk-debug.apk',
        'filename' => 'TwinDesk.apk',
    ],
    [
        'id' => 'eartrumpet',
        'name' => 'EarTrumpet',
        'description' => 'Mezclador de volumen para Android: streams del sistema, volumen por app y salidas de audio.',
        'apkPath' => __DIR__ . '/eartrumpet-android/dist/eartrumpet-debug.apk',
        'filename' => 'EarTrumpet.apk',
    ],
    [
        'id' => 'unlimited-ocr',
        'name' => 'Unlimited-OCR',
        'description' => 'Reconoce texto de imágenes sin conexión. Android ARM64. Configuración inicial de 3,44 GB.',
        'apkPath' => __DIR__ . '/apk-downloads/unlimited-ocr.apk',
        'filename' => 'Unlimited-OCR.apk',
    ],
];

function appInstallerFind(string $id): ?array {
    foreach (APP_INSTALLER_APPS as $app) {
        if ($app['id'] === $id) return $app;
    }
    return null;
}
