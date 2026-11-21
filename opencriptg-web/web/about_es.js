"use strict";
// Descripciones del catálogo en español: frases base traducidas y plantillas compuestas por fragmentos.
// Si una descripción no coincide con ninguna regla, se muestra la original.
function aboutEs(text) {
    if (!text || typeof ABOUT_ES === "undefined")
        return text;
    const D = ABOUT_ES;
    if (D.exact[text])
        return D.exact[text];
    const nums = text.match(/\d+/g) || [];
    const key = text.replace(/\d+/g, "#");
    if (D.tmpl[key]) {
        let i = 0;
        return D.tmpl[key].replace(/#/g, () => { var _a; return (_a = nums[i++]) !== null && _a !== void 0 ? _a : "#"; });
    }
    const m = text.match(/^([^:]{3,120}):\s*([\s\S]*)$/);
    if (!m)
        return text;
    const name = m[1], rest = m[2];
    let r;
    if ((r = rest.match(/^(.*?)\. Generates a sealed Hashcod packet/)) && D.hc[r[1]])
        return `${name}: ${D.hc[r[1]]}. Genera un paquete Hashcod sellado con carga, sal, nonce, ruta, vínculo HMAC, resumen SHA-512, vínculo SHA-256, marca de tiempo y suma de verificación, conservando el propósito práctico de la familia criptográfica elegida.`;
    if ((r = rest.match(/^(.*?)\. Generates a complex phone pattern credential/))) {
        const k = r[1].replace(/\d+/g, "#");
        const n = r[1].match(/\d+/g) || [];
        if (D.mob[k]) {
            let i = 0;
            const t = D.mob[k].replace(/#/g, () => { var _a; return (_a = n[i++]) !== null && _a !== void 0 ? _a : "#"; });
            return `${name}: ${t.charAt(0).toUpperCase() + t.slice(1)}. Genera una credencial de patrón de teléfono compleja con ruta completa de nodos, cuadrícula visual, resumen de la ruta, sal, nonce, vínculo HMAC, material SHA-512 y suma de verificación para flujos móviles o sin conexión.`;
        }
    }
    if ((r = rest.match(/^generates a unique (.*?) with visible prefix, random payload, checksum, issue stamp and integrity marker\.$/)) && D.a100[r[1]])
        return `${name}: genera ${D.a100[r[1]]}, con prefijo visible, carga aleatoria, suma de verificación, sello de emisión y marca de integridad.`;
    if ((r = rest.match(/^creates a unique (.*?) with visible OCG prefix, (\d+)-byte payload, salt, nonce, timestamp and CRC(\d+) integrity check\.$/)) && D.a200[r[1]])
        return `${name}: genera ${D.a200[r[1]]} con prefijo OCG visible, carga de ${r[2]} bytes, sal, nonce, marca de tiempo y comprobación de integridad CRC${r[3]}.`;
    if ((r = rest.match(/^creates a unique (.*?) with visible OCG-X prefix, payload, salt, nonce, timestamp, profile metadata and checksum\. Designed to integrate with database, QR Vault, certificates, (.*?), tickets and export tools\.$/)) && D.a500[r[1]])
        return `${name}: genera ${D.a500[r[1]]} con prefijo OCG-X visible, carga, sal, nonce, marca de tiempo, metadatos de perfil y suma de verificación. Pensado para integrarse con la base de datos, QR Vault, certificados, ${r[2].replace(/^sequence/, "secuencia")}, tickets y herramientas de exportación.`;
    if ((r = rest.match(/^(.*?) for (.*?), with OCG-NEO prefix, payload, salt, nonce, route, HMAC binding, SHA-512 digest, timestamp and checksum\. New ID family not present in the previous (\d+)-code set\.$/)) && D.neoA[r[1]] && D.neoB[r[2]])
        return `${name}: ${D.neoA[r[1]]} para ${D.neoB[r[2]]}, con prefijo OCG-NEO, carga, sal, nonce, ruta, vínculo HMAC, resumen SHA-512, marca de tiempo y suma de verificación. Nueva familia de ID que no estaba en el conjunto anterior de ${r[3]} códigos.`;
    if ((r = rest.match(/^(.*?) for (.*?), with OCG-APEX prefix, payload, salt, nonce, route, policy id, HMAC binding, SHA-512\/SHA-256 digest material, timestamp and checksum\. New APEX ID family not present in the previous (\d+)-code set\.$/)) && D.apexA[r[1]]) {
        const b = r[2];
        let es = D.apexB[b];
        if (!es) {
            const p = b.match(/^(.*?) for (.*)$/);
            if (p && D.apexPre[p[1]] && D.apexB[p[2]])
                es = `${D.apexPre[p[1]]} para ${D.apexB[p[2]]}`;
        }
        if (es)
            return `${name}: ${D.apexA[r[1]]} para ${es}, con prefijo OCG-APEX, carga, sal, nonce, ruta, id de política, vínculo HMAC, material de resumen SHA-512/SHA-256, marca de tiempo y suma de verificación. Nueva familia de ID APEX que no estaba en el conjunto anterior de ${r[3]} códigos.`;
    }
    return text;
}
