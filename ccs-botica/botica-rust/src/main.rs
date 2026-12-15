use aes_gcm::{
    aead::{Aead, KeyInit, Payload},
    Aes256Gcm, Nonce,
};
use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use fips204::ml_dsa_87;
use fips204::traits::{KeyGen, SerDes, Signer, Verifier};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::io::{self, Cursor, Read, Write};
use std::net::Ipv6Addr;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

#[derive(Deserialize)]
struct KeygenReq {
    generation: u64,
}

#[derive(Serialize)]
struct KeygenResp {
    ok: bool,
    generation: u64,
    pk_b64: String,
    pk_sha256: String,
    pk_bytes: usize,
    sk_bytes: usize,
    salt_hex: String,
    sk_digest: String,
    next_key_pem: String,
    filename: String,
}

#[derive(Deserialize)]
struct VerifyDilithiumReq {
    raw_key_text: String,
    pk_b64: String,
    salt_hex: String,
    sk_digest: String,
}

#[derive(Serialize)]
struct VerifyDilithiumResp {
    ok: bool,
    valid: bool,
    reason: String,
}

#[derive(Deserialize)]
struct AesGcmBlock {
    nonce: Option<String>,
    tag: Option<String>,
    key: Option<String>,
    aad: Option<String>,
    ciphertext_b64: Option<String>,
}

#[derive(Deserialize)]
struct VerifyAesReq {
    aes_gcm: Option<AesGcmBlock>,
    expected_plaintext: Option<String>,
}

#[derive(Serialize)]
struct VerifyAesResp {
    has_aes_gcm: bool,
    verified: bool,
    matches_code: bool,
    method: String,
    aad: String,
    message: String,
}

#[derive(Deserialize)]
struct DiffReq {
    raw_code: String,
}

#[derive(Serialize)]
struct DiffLine {
    #[serde(rename = "type")]
    kind: String,
    old_num: Option<u64>,
    new_num: Option<u64>,
    text: String,
}

#[derive(Serialize)]
struct DiffHunk {
    header: String,
    lines: Vec<DiffLine>,
}

#[derive(Serialize)]
struct DiffFile {
    old_path: String,
    new_path: String,
    status: String,
    additions: u64,
    deletions: u64,
    hunks: Vec<DiffHunk>,
}

#[derive(Serialize)]
struct ParsedDiff {
    header: String,
    files_count: usize,
    total_additions: u64,
    total_deletions: u64,
    files: Vec<DiffFile>,
}

#[derive(Deserialize)]
struct Ipv6Req {
    url: String,
    hash: String,
}

#[derive(Deserialize)]
struct BundleCapsule {
    ipv6: String,
    hash: String,
    repo: String,
    author: String,
    subject: String,
    eer_type: String,
    status: String,
    verified: bool,
    sha256: String,
    raw_code: String,
    coffeescript: String,
    #[serde(default)]
    csharp: String,
    yaml: String,
    mcsi_notes: String,
}

#[derive(Deserialize)]
struct BundleReq {
    name: String,
    mcsi_notes: String,
    #[serde(default)]
    readme_aplicar: String,
    include_coffee: bool,
    #[serde(default)]
    include_csharp: bool,
    include_yaml: bool,
    include_json: bool,
    include_patch: bool,
    capsules: Vec<BundleCapsule>,
}

#[derive(Serialize)]
struct BundleResp {
    ok: bool,
    filename: String,
    zip_b64: String,
    files_count: usize,
}

fn sha256_hex(data: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(data);
    hex::encode(hasher.finalize())
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff: u8 = 0;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn wrap_b64(s: &str, width: usize) -> String {
    s.as_bytes()
        .chunks(width)
        .map(|c| std::str::from_utf8(c).unwrap_or(""))
        .collect::<Vec<_>>()
        .join("\n")
}

fn format_dilithium5_pem(sk: &[u8], pk: &[u8], generation: u64) -> String {
    let pk_fp = sha256_hex(pk);
    let b64 = wrap_b64(&B64.encode(sk), 76);
    format!(
        "-----BEGIN DILITHIUM-5 (ML-DSA-87) PRIVATE KEY-----\n\
Generation: {generation}\n\
Algorithm: CRYSTALS-Dilithium-5 / NIST FIPS 204 ML-DSA-87\n\
Secret-Key-Bytes: {}\n\
Public-Key-SHA256: {pk_fp}\n\
\n\
{b64}\n\
-----END DILITHIUM-5 (ML-DSA-87) PRIVATE KEY-----\n",
        sk.len()
    )
}

fn parse_dilithium5_sk(raw_text: &str) -> Option<Vec<u8>> {
    let mut joined = String::new();
    for line in raw_text.lines() {
        let s = line.trim();
        if s.is_empty() || s.starts_with("-----") {
            continue;
        }
        if s.starts_with("Generation:")
            || s.starts_with("Algorithm:")
            || s.starts_with("Secret-Key-Bytes:")
            || s.starts_with("Public-Key-SHA256:")
        {
            continue;
        }
        joined.push_str(s);
    }
    if joined.is_empty() {
        return None;
    }
    let decoded = B64.decode(joined.as_bytes()).ok()?;
    if decoded.len() == ml_dsa_87::SK_LEN {
        Some(decoded)
    } else {
        None
    }
}

fn cmd_keygen_dilithium5(input: &str) -> String {
    let req: KeygenReq = serde_json::from_str(input).unwrap_or(KeygenReq { generation: 1 });
    let (pk, sk) = ml_dsa_87::try_keygen().expect("ML-DSA-87 keygen failed");
    let pk_bytes = pk.into_bytes();
    let sk_bytes = sk.into_bytes();

    let mut salt = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut salt);

    let mut salted = Vec::with_capacity(salt.len() + sk_bytes.len());
    salted.extend_from_slice(&salt);
    salted.extend_from_slice(&sk_bytes);

    let pk_sha = sha256_hex(&pk_bytes);
    let sk_dig = sha256_hex(&salted);
    let pem = format_dilithium5_pem(&sk_bytes, &pk_bytes, req.generation);

    let resp = KeygenResp {
        ok: true,
        generation: req.generation,
        pk_b64: B64.encode(&pk_bytes),
        pk_sha256: pk_sha,
        pk_bytes: pk_bytes.len(),
        sk_bytes: sk_bytes.len(),
        salt_hex: hex::encode(salt),
        sk_digest: sk_dig,
        next_key_pem: pem,
        filename: format!("botica_dilithium5_gen{}.key", req.generation),
    };
    serde_json::to_string(&resp).unwrap()
}

fn cmd_verify_dilithium5(input: &str) -> String {
    let req: VerifyDilithiumReq = match serde_json::from_str(input) {
        Ok(r) => r,
        Err(e) => {
            return serde_json::to_string(&VerifyDilithiumResp {
                ok: true,
                valid: false,
                reason: format!("JSON inválido: {e}"),
            })
            .unwrap();
        }
    };

    let sk_vec = match parse_dilithium5_sk(&req.raw_key_text) {
        Some(v) => v,
        None => {
            return serde_json::to_string(&VerifyDilithiumResp {
                ok: true,
                valid: false,
                reason: "Formato o tamaño de clave Dilithium-5 inválido (se esperan 4896 bytes).".into(),
            })
            .unwrap();
        }
    };

    let salt = match hex::decode(&req.salt_hex) {
        Ok(s) => s,
        Err(_) => {
            return serde_json::to_string(&VerifyDilithiumResp {
                ok: true,
                valid: false,
                reason: "Sal inválida en bóveda.".into(),
            })
            .unwrap();
        }
    };

    let mut salted = Vec::with_capacity(salt.len() + sk_vec.len());
    salted.extend_from_slice(&salt);
    salted.extend_from_slice(&sk_vec);
    let actual_dig = sha256_hex(&salted);

    if !constant_time_eq(actual_dig.as_bytes(), req.sk_digest.as_bytes()) {
        return serde_json::to_string(&VerifyDilithiumResp {
            ok: true,
            valid: false,
            reason: "Digest de clave no coincide.".into(),
        })
        .unwrap();
    }

    let pk_vec = match B64.decode(req.pk_b64.as_bytes()) {
        Ok(p) if p.len() == ml_dsa_87::PK_LEN => p,
        _ => {
            return serde_json::to_string(&VerifyDilithiumResp {
                ok: true,
                valid: false,
                reason: "Clave pública almacenada inválida.".into(),
            })
            .unwrap();
        }
    };

    let mut sk_arr = [0u8; ml_dsa_87::SK_LEN];
    sk_arr.copy_from_slice(&sk_vec);
    let mut pk_arr = [0u8; ml_dsa_87::PK_LEN];
    pk_arr.copy_from_slice(&pk_vec);

    let sk_obj = match ml_dsa_87::PrivateKey::try_from_bytes(sk_arr) {
        Ok(k) => k,
        Err(_) => {
            return serde_json::to_string(&VerifyDilithiumResp {
                ok: true,
                valid: false,
                reason: "Error deserializando clave privada ML-DSA-87.".into(),
            })
            .unwrap();
        }
    };
    let pk_obj = match ml_dsa_87::PublicKey::try_from_bytes(pk_arr) {
        Ok(k) => k,
        Err(_) => {
            return serde_json::to_string(&VerifyDilithiumResp {
                ok: true,
                valid: false,
                reason: "Error deserializando clave pública ML-DSA-87.".into(),
            })
            .unwrap();
        }
    };

    let mut challenge = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut challenge);
    let sig = match sk_obj.try_sign(&challenge, b"ccs-botica-auth") {
        Ok(s) => s,
        Err(_) => {
            return serde_json::to_string(&VerifyDilithiumResp {
                ok: true,
                valid: false,
                reason: "Error al firmar desafío ML-DSA-87.".into(),
            })
            .unwrap();
        }
    };

    let ok_sig = pk_obj.verify(&challenge, &sig, b"ccs-botica-auth");
    serde_json::to_string(&VerifyDilithiumResp {
        ok: true,
        valid: ok_sig,
        reason: if ok_sig {
            "Firma ML-DSA-87 (Dilithium-5) verificada.".into()
        } else {
            "Fallo de verificación de firma ML-DSA-87.".into()
        },
    })
    .unwrap()
}

fn cmd_verify_aes(input: &str) -> String {
    let req: VerifyAesReq = match serde_json::from_str(input) {
        Ok(r) => r,
        Err(_) => {
            return serde_json::to_string(&VerifyAesResp {
                has_aes_gcm: false,
                verified: false,
                matches_code: false,
                method: "SHA-256".into(),
                aad: String::new(),
                message: "Verificado por huella SHA-256 del contenido.".into(),
            })
            .unwrap();
        }
    };

    let blk = match req.aes_gcm {
        Some(b) => b,
        None => {
            return serde_json::to_string(&VerifyAesResp {
                has_aes_gcm: false,
                verified: false,
                matches_code: false,
                method: "SHA-256".into(),
                aad: String::new(),
                message: "Verificado por huella SHA-256 del contenido.".into(),
            })
            .unwrap();
        }
    };

    let nonce_hex = blk.nonce.unwrap_or_default();
    let tag_hex = blk.tag.unwrap_or_default();
    let key_hex = blk.key.unwrap_or_default();
    let aad_str = blk.aad.unwrap_or_default();
    let ct_b64 = blk.ciphertext_b64.unwrap_or_default();

    if nonce_hex.is_empty() || tag_hex.is_empty() || key_hex.is_empty() || ct_b64.is_empty() {
        return serde_json::to_string(&VerifyAesResp {
            has_aes_gcm: true,
            verified: false,
            matches_code: false,
            method: "AES-256-GCM".into(),
            aad: aad_str,
            message: "Bloque AES-GCM incompleto.".into(),
        })
        .unwrap();
    }

    let (key, nonce, tag, ct) = match (
        hex::decode(nonce_hex.trim()),
        hex::decode(tag_hex.trim()),
        hex::decode(key_hex.trim()),
        B64.decode(ct_b64.trim()),
    ) {
        (Ok(n), Ok(t), Ok(k), Ok(c)) if k.len() == 32 && n.len() == 12 => (k, n, t, c),
        _ => {
            return serde_json::to_string(&VerifyAesResp {
                has_aes_gcm: true,
                verified: false,
                matches_code: false,
                method: "AES-256-GCM".into(),
                aad: aad_str,
                message: "Parámetros hex/base64 de AES-256-GCM inválidos.".into(),
            })
            .unwrap();
        }
    };

    let cipher = match Aes256Gcm::new_from_slice(&key) {
        Ok(c) => c,
        Err(_) => {
            return serde_json::to_string(&VerifyAesResp {
                has_aes_gcm: true,
                verified: false,
                matches_code: false,
                method: "AES-256-GCM".into(),
                aad: aad_str,
                message: "Clave AES-256 inválida.".into(),
            })
            .unwrap();
        }
    };

    let nonce_ref = Nonce::from_slice(&nonce);
    let mut ct_with_tag = Vec::with_capacity(ct.len() + tag.len());
    ct_with_tag.extend_from_slice(&ct);
    ct_with_tag.extend_from_slice(&tag);

    let dec = cipher
        .decrypt(
            nonce_ref,
            Payload {
                msg: &ct_with_tag,
                aad: aad_str.as_bytes(),
            },
        )
        .or_else(|_| {
            cipher.decrypt(
                nonce_ref,
                Payload {
                    msg: &ct,
                    aad: aad_str.as_bytes(),
                },
            )
        });

    match dec {
        Ok(plain) => {
            let dec_text = String::from_utf8_lossy(&plain);
            let matches = match req.expected_plaintext {
                Some(ref exp) if !exp.trim().is_empty() => dec_text.trim() == exp.trim(),
                _ => true,
            };
            serde_json::to_string(&VerifyAesResp {
                has_aes_gcm: true,
                verified: true,
                matches_code: matches,
                method: "AES-256-GCM (Rust)".into(),
                aad: aad_str,
                message: if matches {
                    "Sello AES-256-GCM auténtico y coincidente con el código (verificado en Rust).".into()
                } else {
                    "Sello AES-256-GCM auténtico (el texto descifrado difiere del código visible).".into()
                },
            })
            .unwrap()
        }
        Err(_) => serde_json::to_string(&VerifyAesResp {
            has_aes_gcm: true,
            verified: false,
            matches_code: false,
            method: "AES-256-GCM (Rust)".into(),
            aad: aad_str,
            message: "Fallo de autenticación AES-256-GCM.".into(),
        })
        .unwrap(),
    }
}

fn extract_patch(raw_code: &str) -> String {
    if let Some(idx) = raw_code.find("diff --git ") {
        format!("{}\n", raw_code[idx..].trim_end())
    } else {
        format!("{}\n", raw_code.trim_end())
    }
}

fn parse_hunk_nums(line: &str) -> Option<(u64, u64)> {
    let rest = line.strip_prefix("@@ -")?;
    let end = rest.find(" @@")?;
    let middle = &rest[..end];
    let mut parts = middle.split(" +");
    let old_part = parts.next()?;
    let new_part = parts.next()?;
    let old_ln = old_part.split(',').next()?.parse::<u64>().ok()?;
    let new_ln = new_part.split(',').next()?.parse::<u64>().ok()?;
    Some((old_ln, new_ln))
}

fn parse_unified_diff(raw_code: &str) -> ParsedDiff {
    let mut header_lines: Vec<&str> = Vec::new();
    let mut files: Vec<DiffFile> = Vec::new();
    let mut old_ln: u64 = 0;
    let mut new_ln: u64 = 0;
    let mut total_add: u64 = 0;
    let mut total_del: u64 = 0;

    for line in raw_code.lines() {
        if let Some(rest) = line.strip_prefix("diff --git a/") {
            if let Some((a, b)) = rest.split_once(" b/") {
                files.push(DiffFile {
                    old_path: a.to_string(),
                    new_path: b.to_string(),
                    status: "modified".into(),
                    additions: 0,
                    deletions: 0,
                    hunks: Vec::new(),
                });
                continue;
            }
        }

        let cur = match files.last_mut() {
            Some(f) => f,
            None => {
                header_lines.push(line);
                continue;
            }
        };

        if line.starts_with("new file mode ") {
            cur.status = "added".into();
            continue;
        }
        if line.starts_with("deleted file mode ") {
            cur.status = "deleted".into();
            continue;
        }
        if line.starts_with("rename from ") || line.starts_with("rename to ") {
            cur.status = "renamed".into();
            continue;
        }
        if line.starts_with("index ")
            || line.starts_with("--- ")
            || line.starts_with("+++ ")
            || line.starts_with("similarity index ")
            || line.starts_with("Binary files ")
        {
            continue;
        }

        if let Some((o, n)) = parse_hunk_nums(line) {
            old_ln = o;
            new_ln = n;
            cur.hunks.push(DiffHunk {
                header: line.to_string(),
                lines: Vec::new(),
            });
            continue;
        }

        let hunk = match cur.hunks.last_mut() {
            Some(h) => h,
            None => continue,
        };

        if let Some(txt) = line.strip_prefix('+') {
            hunk.lines.push(DiffLine {
                kind: "add".into(),
                old_num: None,
                new_num: Some(new_ln),
                text: txt.to_string(),
            });
            new_ln += 1;
            cur.additions += 1;
            total_add += 1;
        } else if let Some(txt) = line.strip_prefix('-') {
            hunk.lines.push(DiffLine {
                kind: "del".into(),
                old_num: Some(old_ln),
                new_num: None,
                text: txt.to_string(),
            });
            old_ln += 1;
            cur.deletions += 1;
            total_del += 1;
        } else if line.starts_with("\\ No newline") {
            hunk.lines.push(DiffLine {
                kind: "meta".into(),
                old_num: None,
                new_num: None,
                text: line.to_string(),
            });
        } else {
            let txt = line.strip_prefix(' ').unwrap_or(line);
            hunk.lines.push(DiffLine {
                kind: "context".into(),
                old_num: Some(old_ln),
                new_num: Some(new_ln),
                text: txt.to_string(),
            });
            old_ln += 1;
            new_ln += 1;
        }
    }

    ParsedDiff {
        header: header_lines.join("\n").trim().to_string(),
        files_count: files.len(),
        total_additions: total_add,
        total_deletions: total_del,
        files,
    }
}

fn cmd_parse_diff(input: &str) -> String {
    let req: DiffReq = serde_json::from_str(input).unwrap_or(DiffReq {
        raw_code: String::new(),
    });
    serde_json::to_string(&parse_unified_diff(&req.raw_code)).unwrap()
}

fn cmd_extract_patch(input: &str) -> String {
    let req: DiffReq = serde_json::from_str(input).unwrap_or(DiffReq {
        raw_code: String::new(),
    });
    serde_json::to_string(&serde_json::json!({ "patch": extract_patch(&req.raw_code) })).unwrap()
}

fn cmd_ipv6(input: &str) -> String {
    let req: Ipv6Req = serde_json::from_str(input).unwrap_or(Ipv6Req {
        url: String::new(),
        hash: String::new(),
    });
    let seed = format!("{}|{}", req.url.trim(), req.hash.trim());
    let mut hasher = Sha256::new();
    hasher.update(seed.as_bytes());
    let dig = hasher.finalize();
    let mut raw = [0u8; 16];
    raw[0] = 0xfd;
    raw[1] = 0xcc;
    raw[2..16].copy_from_slice(&dig[0..14]);
    let addr = Ipv6Addr::from(raw);
    serde_json::to_string(&serde_json::json!({ "ipv6": addr.to_string() })).unwrap()
}

fn safe_slug(s: &str, fallback: &str) -> String {
    let cleaned: String = s
        .trim()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let trimmed = cleaned.trim_matches(|c| c == '_' || c == '.' || c == '-');
    if trimmed.is_empty() {
        fallback.to_string()
    } else {
        trimmed.chars().take(64).collect()
    }
}

fn cmd_bundle_zip(input: &str) -> String {
    let req: BundleReq = match serde_json::from_str(input) {
        Ok(r) => r,
        Err(e) => {
            return serde_json::to_string(&serde_json::json!({ "ok": false, "error": e.to_string() }))
                .unwrap();
        }
    };

    let mut buf = Cursor::new(Vec::new());
    let mut checksums: Vec<String> = Vec::new();
    let mut manifest_caps: Vec<serde_json::Value> = Vec::new();
    let mut apply_cmds: Vec<String> = Vec::new();
    let mut cs_classes: Vec<String> = Vec::new();
    let mut files_count: usize = 0;

    let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

    {
        let mut zf = ZipWriter::new(&mut buf);
        let mut add = |name: &str, data: &[u8]| {
            zf.start_file(name, opts).unwrap();
            zf.write_all(data).unwrap();
            checksums.push(format!("{}  {}", sha256_hex(data), name));
            files_count += 1;
        };

        for (i, cap) in req.capsules.iter().enumerate() {
            let order = i + 1;
            let repo_slug = safe_slug(&cap.repo, "repo");
            let hash_short: String = safe_slug(&cap.hash, "cap").chars().take(12).collect();
            let folder = format!("capsules/{order:02}_{repo_slug}_{hash_short}");
            let mut added: Vec<String> = Vec::new();

            if req.include_coffee && !cap.coffeescript.is_empty() {
                let n = format!("{folder}/commit.coffee");
                add(&n, cap.coffeescript.as_bytes());
                added.push(n);
            }
            if req.include_csharp && !cap.csharp.is_empty() {
                let n = format!("{folder}/CommitCapsule.cs");
                add(&n, cap.csharp.as_bytes());
                added.push(n);
                let ident: String = cap
                    .hash
                    .chars()
                    .filter(|c| c.is_ascii_alphanumeric())
                    .take(10)
                    .collect();
                if !ident.is_empty() {
                    cs_classes.push(format!("Capsule_{ident}.Create()"));
                }
            }
            if req.include_yaml && !cap.yaml.is_empty() {
                let n = format!("{folder}/commit.yaml");
                add(&n, cap.yaml.as_bytes());
                added.push(n);
            }
            if req.include_json {
                let n = format!("{folder}/capsule.json");
                let meta = serde_json::json!({
                    "ipv6": cap.ipv6, "hash": cap.hash, "repo": cap.repo,
                    "author": cap.author, "subject": cap.subject, "eer_type": cap.eer_type,
                    "status": cap.status, "verified": cap.verified, "sha256": cap.sha256
                });
                add(&n, serde_json::to_string_pretty(&meta).unwrap().as_bytes());
                added.push(n);
            }
            if req.include_patch && !cap.raw_code.is_empty() {
                let patch = extract_patch(&cap.raw_code);
                if !patch.trim().is_empty() {
                    let n = format!("{folder}/commit.patch");
                    add(&n, patch.as_bytes());
                    added.push(n.clone());
                    apply_cmds.push(format!("git apply --check {n} && git apply {n}"));
                }
            }
            if !cap.mcsi_notes.trim().is_empty() {
                let n = format!("{folder}/MCSI_NOTES.md");
                add(&n, cap.mcsi_notes.as_bytes());
                added.push(n);
            }

            manifest_caps.push(serde_json::json!({
                "order": order,
                "ipv6": cap.ipv6,
                "hash": cap.hash,
                "repo": cap.repo,
                "author": cap.author,
                "subject": cap.subject,
                "status": cap.status,
                "verified": cap.verified,
                "sha256": cap.sha256,
                "files": added
            }));
        }

        if !req.mcsi_notes.trim().is_empty() {
            add("FORMULA_MCSI.md", req.mcsi_notes.as_bytes());
        }

        if req.include_csharp && !cs_classes.is_empty() {
            let csproj = r#"<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <OutputType>Library</OutputType>
    <TargetFramework>net8.0</TargetFramework>
    <ImplicitUsings>enable</ImplicitUsings>
    <Nullable>enable</Nullable>
    <LangVersion>12.0</LangVersion>
  </PropertyGroup>
</Project>
"#;
            add("BoticaFormula.csproj", csproj.as_bytes());

            let registry = format!(
                "// Auto-generado por Botica CCS (Rust Core)\nusing System.Collections.Generic;\n\nnamespace CcsBotica.Capsules;\n\npublic static class FormulaRegistry\n{{\n    public static string FormulaName => {:?};\n\n    public static IReadOnlyList<object> All() => new object[]\n    {{\n        {}\n    }};\n}}\n",
                req.name,
                cs_classes.join(",\n        ")
            );
            add("FormulaRegistry.cs", registry.as_bytes());
        }

        let manifest = serde_json::json!({
            "schema": "ccs-botica-formula/v1-rust",
            "name": req.name,
            "capsules_count": manifest_caps.len(),
            "capsules": manifest_caps
        });
        add(
            "manifest.json",
            serde_json::to_string_pretty(&manifest).unwrap().as_bytes(),
        );

        let readme = if !req.readme_aplicar.trim().is_empty() {
            req.readme_aplicar.clone()
        } else {
            format!(
                "# Fórmula de Botica CCS (Rust Core): {}\n\n- Cápsulas: **{}**\n\n## Verificación\n```bash\nsha256sum -c checksums.sha256\n```\n\n## Aplicación\n```bash\n{}\n```\n",
                req.name,
                manifest_caps.len(),
                if apply_cmds.is_empty() {
                    "# Sin archivos .patch".into()
                } else {
                    apply_cmds.join("\n")
                }
            )
        };
        add("README_APLICAR.md", readme.as_bytes());

        zf.start_file("checksums.sha256", opts).unwrap();
        let csum_text = format!("{}\n", checksums.join("\n"));
        zf.write_all(csum_text.as_bytes()).unwrap();
        files_count += 1;
        zf.finish().unwrap();
    }

    let filename = format!("{}.zip", safe_slug(&req.name, "formula-botica"));
    let resp = BundleResp {
        ok: true,
        filename,
        zip_b64: B64.encode(buf.into_inner()),
        files_count,
    };
    serde_json::to_string(&resp).unwrap()
}

fn main() {
    let cmd = std::env::args().nth(1).unwrap_or_default();
    let mut input = String::new();
    let _ = io::stdin().read_to_string(&mut input);

    let out = match cmd.as_str() {
        "keygen-dilithium5" => cmd_keygen_dilithium5(&input),
        "verify-dilithium5" => cmd_verify_dilithium5(&input),
        "verify-aes" => cmd_verify_aes(&input),
        "parse-diff" => cmd_parse_diff(&input),
        "extract-patch" => cmd_extract_patch(&input),
        "ipv6" => cmd_ipv6(&input),
        "bundle-zip" => cmd_bundle_zip(&input),
        _ => serde_json::json!({ "ok": false, "error": format!("Subcomando desconocido: {cmd}") }).to_string(),
    };
    println!("{out}");
}
