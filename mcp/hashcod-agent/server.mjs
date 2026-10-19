#!/usr/bin/env node
// Run `npm ci && npm run build` in this directory before starting the server.
import { main } from './dist/stdio.js';
main().catch(() => {
  process.stderr.write('Hashcod MCP could not start. Check the origin, browser installation and optional Exa configuration.\n');
  process.exitCode = 1;
});
