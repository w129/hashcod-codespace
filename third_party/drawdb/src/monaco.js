// Hashcod: load the Monaco editor from this app's own files (copied to <base>monaco/vs at build time) instead of the jsdelivr CDN.
import { loader } from "@monaco-editor/react";

loader.config({ paths: { vs: `${import.meta.env.BASE_URL}monaco/vs` } });
