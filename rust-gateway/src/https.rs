//! Cliente https mínimo del gateway (solo https, nunca http en claro): rustls + hyper, una conexión por petición.
//! Lo usan Notas para consultar Supabase (cuentas) y para avisar al motor de Notas por TLS mutuo (src/notes.rs).

use std::sync::Arc;
use std::time::Duration;

use http_body_util::{BodyExt, Full, Limited};
use hyper::body::Bytes;
use hyper::{Method, Request};
use hyper_util::rt::TokioIo;
use rustls::pki_types::{CertificateDer, PrivateKeyDer, ServerName};
use rustls::{ClientConfig, RootCertStore};
use tokio::net::TcpStream;
use tokio_rustls::TlsConnector;

// ring no trae intercambio de claves poscuántico (por eso rustls lo marca obsoleto); aws-lc-rs sí, pero pide cmake en la imagen Alpine.
// El salto al motor es local (127.0.0.1, TLS 1.3 mutuo) y el de Supabase usa lo que ofrezca su servidor. Ver docs/NOTES.md.
#[allow(deprecated)]
fn provider() -> Arc<rustls::crypto::CryptoProvider> {
    Arc::new(rustls::crypto::ring::default_provider())
}

fn read_pem_certs(path: &str) -> Result<Vec<CertificateDer<'static>>, String> {
    let pem = std::fs::read(path).map_err(|e| format!("{path}: {e}"))?;
    rustls_pemfile::certs(&mut pem.as_slice()).collect::<Result<Vec<_>, _>>().map_err(|e| format!("{path}: {e}"))
}

/// Raíces públicas (webpki-roots) más, si existe, el archivo de `SSL_CERT_FILE` (como curl y Python): así las pruebas
/// pueden confiar en su propia CA sin tocar el código.
pub fn public_client() -> Arc<ClientConfig> {
    let mut roots = RootCertStore::empty();
    roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
    if let Ok(extra) = std::env::var("SSL_CERT_FILE") {
        if let Ok(certs) = read_pem_certs(extra.trim()) {
            for cert in certs {
                let _ = roots.add(cert);
            }
        }
    }
    Arc::new(
        ClientConfig::builder_with_provider(provider())
            .with_safe_default_protocol_versions()
            .expect("protocolos TLS")
            .with_root_certificates(roots)
            .with_no_client_auth(),
    )
}

/// TLS mutuo con un servidor interno: solo se confía en `ca` y se presenta `cert`/`key` (TLS 1.3).
pub fn mutual_client(ca: &str, cert: &str, key: &str) -> Result<Arc<ClientConfig>, String> {
    let mut roots = RootCertStore::empty();
    for c in read_pem_certs(ca)? {
        roots.add(c).map_err(|e| format!("{ca}: {e}"))?;
    }
    let chain = read_pem_certs(cert)?;
    let pem = std::fs::read(key).map_err(|e| format!("{key}: {e}"))?;
    let key: PrivateKeyDer<'static> = rustls_pemfile::private_key(&mut pem.as_slice())
        .map_err(|e| format!("{key}: {e}"))?
        .ok_or_else(|| format!("{key}: sin clave privada"))?;
    let config = ClientConfig::builder_with_provider(provider())
        .with_protocol_versions(&[&rustls::version::TLS13])
        .map_err(|e| e.to_string())?
        .with_root_certificates(roots)
        .with_client_auth_cert(chain, key)
        .map_err(|e| e.to_string())?;
    Ok(Arc::new(config))
}

pub struct Target<'a> {
    /// host:puerto al que se conecta
    pub addr: &'a str,
    /// nombre que se valida en el certificado del servidor
    pub server_name: &'a str,
    /// cabecera Host
    pub host: &'a str,
}

/// Una petición https. `Err` = no hubo respuesta (red, TLS, tiempo); `Ok((estado, cuerpo))` en cualquier otro caso.
pub async fn request(
    config: Arc<ClientConfig>,
    target: Target<'_>,
    method: Method,
    path: &str,
    headers: &[(&str, &str)],
    body: Bytes,
    timeout: Duration,
    max_body: usize,
) -> Result<(u16, Bytes), String> {
    let work = async {
        let stream = TcpStream::connect(target.addr).await.map_err(|e| e.to_string())?;
        let _ = stream.set_nodelay(true);
        let name = ServerName::try_from(target.server_name.to_string()).map_err(|e| e.to_string())?;
        let tls = TlsConnector::from(config).connect(name, stream).await.map_err(|e| e.to_string())?;
        let (mut sender, conn) = hyper::client::conn::http1::handshake(TokioIo::new(tls)).await.map_err(|e| e.to_string())?;
        tokio::spawn(async move {
            let _ = conn.await;
        });
        let mut req = Request::builder().method(method).uri(path).header("host", target.host);
        for (name, value) in headers {
            req = req.header(*name, *value);
        }
        let req = req.body(Full::new(body)).map_err(|e| e.to_string())?;
        let response = sender.send_request(req).await.map_err(|e| e.to_string())?;
        let status = response.status().as_u16();
        let bytes = Limited::new(response.into_body(), max_body).collect().await.map_err(|e| e.to_string())?.to_bytes();
        Ok::<_, String>((status, bytes))
    };
    tokio::time::timeout(timeout, work).await.map_err(|_| "tiempo agotado".to_string())?
}
