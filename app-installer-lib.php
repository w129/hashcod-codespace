<?php
declare(strict_types=1);
/**
 * Registry of this platform's own Android apps, distributed as installable APKs. Scanning the QR
 * in the "Instalador APK" Toolbook tool (or opening /instalador-apk directly on the phone) shows
 * this list; each entry's "Descargar" button downloads the committed APK via
 * /instalador-apk/descargar. Add a new tool here once its APK is available in the release build.
 * Entries share the same install page and download route.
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
        'id' => 'unlimited-ocr',
        'name' => 'Unlimited-OCR',
        'description' => 'Reconoce texto de imágenes sin conexión. Android ARM64. Configuración inicial de 3,44 GB.',
        'icon' => '/assets/baidu/icon.png',
        'apkPath' => __DIR__ . '/apk-downloads/unlimited-ocr.apk',
        'filename' => 'Unlimited-OCR.apk',
    ],
    [
        'id' => 'wordcraft',
        'name' => 'WordCraft',
        'description' => 'Crea y edita documentos .docx sin conexión.',
        'icon' => '/assets/wordcraft/icon.png',
        'apkPath' => __DIR__ . '/apk-downloads/wordcraft.apk',
        'filename' => 'WordCraft.apk',
    ],
    [
        'id' => 'gridcraft',
        'name' => 'GridCraft',
        'description' => 'Crea y edita hojas de cálculo .xlsx sin conexión.',
        'icon' => '/assets/gridcraft/icon.png',
        'apkPath' => __DIR__ . '/apk-downloads/gridcraft.apk',
        'filename' => 'GridCraft.apk',
    ],
];

function appInstallerFind(string $id): ?array {
    foreach (APP_INSTALLER_APPS as $app) {
        if ($app['id'] === $id) return $app;
    }
    return null;
}
