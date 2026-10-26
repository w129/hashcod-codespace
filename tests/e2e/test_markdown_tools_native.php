<?php
declare(strict_types=1);
require_once __DIR__ . '/../../markdown-tools-lib.php';
$root = __DIR__ . '/../../tools/markdown-edit';
$lint = markdownToolsRun(['action' => 'lint', 'content' => "#Title\n"], $root);
if (!in_array('MD018', array_column($lint['issues'], 'rule'), true)) throw new RuntimeException('Native lint contract failed.');
$fixed = markdownToolsRun(['action' => 'lint-fix', 'content' => "#Title\n"], $root);
if (!str_contains($fixed['markdown'], '# Title')) throw new RuntimeException('Native correction contract failed.');
$converted = markdownToolsRun(['action' => 'convert', 'filename' => 'table.csv', 'data' => base64_encode("Nombre,Valor\nEmil,42\n")], $root);
if (!str_contains($converted['markdown'], 'Emil')) throw new RuntimeException('Native conversion contract failed.');
$deck = markdownToolsRun(['action' => 'present', 'content' => "# Uno\n\nTexto\n\n---\n\n# Dos\n\nTexto\n"], $root);
if (substr_count($deck['html'], 'class="container"') !== 2) throw new RuntimeException('Native Rust contract failed.');
echo "PASS: PHP facade through real Go, Ruby, Python and Rust engines.\n";
