package desktop

import "embed"

// WebAssets is the bundled offline React/TypeScript application and exact supplied SVG.
//
//go:embed web/*
var WebAssets embed.FS

// KotlinJVM is the compiled JDK 21 Kotlin companion backend.
//
//go:embed runtime/opencriptg-kotlin-core.jar
var KotlinJVM []byte

// JavaVerifier is the independent Java verifier (JDK 11+, ZXing 3.5.3 Apache-2.0) built by native/java-verifier/build.sh.
//
//go:embed runtime/opencriptg-java-verifier.jar
var JavaVerifier []byte
