//! Notas sin PHP (docs/NOTES.md). Dos cosas, las dos en Rust:
//!
//! 1. `/api/notes-gate`: Caddy pregunta aquí (forward_auth) antes de pasarle `/api/notes/*` al motor en Go. Se abre la
//!    cookie de cuenta `hashcod_auth_v1` con las mismas reglas que `hashcodAuthSession()` de PHP (firma HMAC-SHA256 con el
//!    mismo secreto, dominio, caducidad, cuenta, ventana de invitado) y, con `HASHCOD_REQUIRE_LOGIN`, se consulta a Supabase si
//!    la cuenta sigue activa con las mismas reglas y la misma caché que `hashcodAuthStillValid()`. Si todo está bien, se
//!    devuelven en cabeceras el id opaco de la cuenta y su clave (HMAC con la clave de datos), que Caddy copia hacia el motor.
//! 2. Hashcod Send: cuando un `finish` sale bien y quien envía tiene sesión, el gateway le da el código al motor por https con
//!    TLS mutuo (su propio certificado de cliente) y añade `savedToNotes` a la respuesta. La API de Send sigue siendo la misma.
//!
//! Los secretos se leen como `envValue()` de PHP: variable de entorno o `/etc/secrets/<NOMBRE>`. Si falta alguno, Notas queda
//! cerrado (503) en vez de adivinar.

use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use base64::alphabet;
use base64::engine::general_purpose::{GeneralPurpose, GeneralPurposeConfig, STANDARD};
use base64::engine::DecodePaddingMode;
use base64::Engine as _;
use hmac::{Hmac, Mac};
use http_body_util::{BodyExt, Full, Limited};
use hyper::body::{Bytes, Incoming};
use hyper::header::{self, HeaderMap, HeaderValue};
use hyper::{Method, Request, Response, StatusCode};
use rustls::ClientConfig;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::{https, Body, State};

type HmacSha256 = Hmac<Sha256>;

const AUTH_COOKIE: &str = "hashcod_auth_v1";
const RATE_MAX: usize = 600; // como securityRateAllowSliding('notes', 600, 60): el editor guarda mientras escribes
const RATE_WINDOW: Duration = Duration::from_secs(60);

fn hmac(key: &[u8], msg: &[u8]) -> [u8; 32] {
    let mut m = HmacSha256::new_from_slice(key).expect("HMAC acepta cualquier clave");
    m.update(msg);
    m.finalize().into_bytes().into()
}

fn sha256(msg: &[u8]) -> [u8; 32] {
    Sha256::digest(msg).into()
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn unhex64(s: &str) -> Option<[u8; 32]> {
    if s.len() != 64 || !s.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let mut out = [0u8; 32];
    for (i, o) in out.iter_mut().enumerate() {
        *o = u8::from_str_radix(&s[i * 2..i * 2 + 2], 16).ok()?;
    }
    Some(out)
}

const B64URL_LENIENT: GeneralPurpose = GeneralPurpose::new(&alphabet::URL_SAFE, GeneralPurposeConfig::new().with_decode_padding_mode(DecodePaddingMode::Indifferent));

/// `envSanitize()` de PHP: recorta y quita comillas envolventes.
fn sanitize(raw: &str) -> String {
    let v = raw.trim();
    if v.len() >= 2 && ((v.starts_with('"') && v.ends_with('"')) || (v.starts_with('\'') && v.ends_with('\''))) {
        return v[1..v.len() - 1].trim().to_string();
    }
    v.to_string()
}

/// `envValue()` de PHP: entorno y luego `/etc/secrets/<NOMBRE>` (tal cual, en minúsculas o en mayúsculas).
pub fn env_value(name: &str) -> String {
    let mut candidates = Vec::new();
    if let Ok(v) = std::env::var(name) {
        candidates.push(v);
    }
    for file in [name.to_string(), name.to_lowercase(), name.to_uppercase()] {
        if let Ok(v) = std::fs::read_to_string(format!("/etc/secrets/{file}")) {
            candidates.push(v);
        }
    }
    candidates.iter().map(|raw| sanitize(raw)).find(|v| !v.is_empty()).unwrap_or_default()
}

// ------------------------------------------------------------------ secretos y cookie

pub struct Secrets {
    cookie: [u8; 32],
    data: [u8; 32],
}

impl Secrets {
    /// Mismo origen que PHP: `mldsaAccessSecret()` (mldsa-access.php) y `secretsDataKey()` (secrets.php).
    pub fn load(get: &dyn Fn(&str) -> String) -> Result<Self, &'static str> {
        let cookie = ["L8_ACCESS_GATE_COOKIE_SECRET", "L8_AUTH_PEPPER", "L8_VAULT_MASTER_KEY"]
            .iter()
            .map(|n| get(n))
            .find(|v| v.len() >= 32)
            .map(|v| sha256(format!("hc|mldsa87|v2|{v}").as_bytes()))
            .ok_or("falta L8_ACCESS_GATE_COOKIE_SECRET, L8_AUTH_PEPPER o L8_VAULT_MASTER_KEY (32 caracteres o más)")?;
        let raw = get("L8_DATA_ENCRYPTION_KEY");
        let data = if !raw.is_empty() {
            unhex64(&raw).unwrap_or_else(|| sha256(raw.as_bytes()))
        } else {
            let master = get("L8_VAULT_MASTER_KEY");
            if master.is_empty() {
                return Err("falta L8_DATA_ENCRYPTION_KEY o L8_VAULT_MASTER_KEY");
            }
            let key = unhex64(&master)
                .or_else(|| STANDARD.decode(&master).ok().filter(|d| d.len() == 32).map(|d| d.try_into().expect("32 bytes")))
                .unwrap_or_else(|| sha256(master.as_bytes()));
            hmac(&key, b"l8|data-at-rest|v1")
        };
        Ok(Secrets { cookie, data })
    }

    /// `mldsaOpen()`: «base64url(json).base64url(HMAC)»; `None` si la firma no cuadra.
    pub fn open(&self, token: &str) -> Option<Value> {
        let (body, mac) = token.trim().split_once('.')?;
        let mac = B64URL_LENIENT.decode(mac.trim()).ok()?;
        if mac.len() != 32 {
            return None;
        }
        let mut m = HmacSha256::new_from_slice(&self.cookie).ok()?;
        m.update(body.as_bytes());
        if m.verify_slice(&mac).is_err() {
            warn_foreign_seal(body);
            return None;
        }
        let json = B64URL_LENIENT.decode(body.trim()).ok()?;
        serde_json::from_slice::<Value>(&json).ok().filter(Value::is_object)
    }

    /// `notesAccountId()` / `notesAccountKey()`: el motor nunca ve el uid.
    pub fn account(&self, uid: &str) -> (String, String) {
        let id = hex(&hmac(&self.data, format!("hashcod-notes|acct|v1|{uid}").as_bytes()))[..32].to_string();
        let key = STANDARD.encode(hmac(&self.data, format!("hashcod-notes|key|v1|{uid}").as_bytes()));
        (id, key)
    }
}

/// Una cookie de sesión bien formada que no cuadra suele ser que PHP firmó con un secreto que Rust no lee (lo generó en su bóveda local o en
/// el almacén compartido, que Rust no abre). Se avisa una sola vez para no llenar el registro si alguien manda cookies falsas.
fn warn_foreign_seal(body: &str) {
    static WARNED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    let looks_real = B64URL_LENIENT.decode(body.trim()).ok().and_then(|j| serde_json::from_slice::<Value>(&j).ok()).is_some_and(|d| d.get("kind").and_then(Value::as_str) == Some("auth-v1"));
    if looks_real && !WARNED.swap(true, std::sync::atomic::Ordering::Relaxed) {
        eprintln!("[gateway] notas: llegó una cookie de sesión con firma distinta. Si pasa con sesiones reales, define L8_ACCESS_GATE_COOKIE_SECRET (≥ 32 caracteres) como variable de entorno para que PHP y Rust usen el mismo secreto (docs/NOTES.md).");
    }
}

fn int(v: &Value) -> Option<i64> {
    v.as_i64()
}

fn uuid_ok(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 36
        && b.iter().enumerate().all(|(i, c)| if [8, 13, 18, 23].contains(&i) { *c == b'-' } else { c.is_ascii_digit() || (b'a'..=b'f').contains(c) })
}

pub struct Session {
    pub uid: String,
    pub ep: i64,
    pub guest_until: i64,
}

/// `hashcodAuthSession()` sin la consulta a Supabase (eso es `Accounts::still_valid`).
pub fn session(secrets: &Secrets, token: &str, host: &str, now: i64) -> Option<Session> {
    let d = secrets.open(token)?;
    if d.get("kind").and_then(Value::as_str) != Some("auth-v1") || d.get("host").and_then(Value::as_str).unwrap_or("") != host {
        return None;
    }
    let exp = d.get("exp").and_then(int)?;
    if exp <= now {
        return None;
    }
    let uid = d.get("uid").and_then(Value::as_str).filter(|u| uuid_ok(u))?.to_string();
    let ep = d.get("ep").and_then(int).unwrap_or(0);
    let guest_until = d.get("guestUntil").and_then(int).unwrap_or(0);
    if guest_until > 0 && (guest_until <= now || exp > guest_until) {
        return None;
    }
    Some(Session { uid, ep, guest_until })
}

/// La primera cookie con ese nombre, como `$_COOKIE`.
fn cookie<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .filter_map(|pair| pair.trim().split_once('='))
        .find(|(k, _)| *k == name)
        .map(|(_, v)| v)
}

// ------------------------------------------------------------------ cuentas en Supabase

/// `empty()` de PHP sobre un valor JSON.
fn php_empty(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => true,
        Some(Value::Bool(b)) => !b,
        Some(Value::Number(n)) => n.as_f64() == Some(0.0),
        Some(Value::String(s)) => s.is_empty() || s == "0",
        Some(Value::Array(a)) => a.is_empty(),
        Some(Value::Object(o)) => o.is_empty(),
    }
}

fn isset(v: Option<&Value>) -> bool {
    !matches!(v, None | Some(Value::Null))
}

/// `hashcodAuthGuestUntil()`.
fn guest_until_of(user: &Value) -> i64 {
    let g = &user["app_metadata"]["hashcod_guest"];
    match (g.get("issuedAt").and_then(int), g.get("until").and_then(int)) {
        (Some(issued), Some(until)) if until == issued + 3 * 86400 => until,
        _ => 0,
    }
}

/// `hashcodAuthNeedsRecovery()`.
fn needs_recovery(user: &Value) -> bool {
    let meta = &user["app_metadata"];
    if isset(meta.get("hashcod_guest")) {
        return false;
    }
    if user.get("email").and_then(Value::as_str).is_some_and(|e| e.to_lowercase().ends_with("@accounts.hashcod.internal")) {
        return false;
    }
    let email_provider = meta.get("providers").and_then(Value::as_array).is_some_and(|p| p.iter().any(|x| x.as_str() == Some("email")));
    email_provider && !isset(meta.get("hashcod_recovery"))
}

/// Qué decide la respuesta de Supabase para una sesión (`hashcodAuthStillValid()` tras la llamada).
pub fn decide(status: u16, body: &[u8], s: &Session, now: i64) -> bool {
    let user: Value = serde_json::from_slice(body).unwrap_or(Value::Null);
    let mut ok = status == 200 && user.is_object() && php_empty(user.get("banned_until")) && php_empty(user.get("deleted_at"));
    let epoch = user["app_metadata"].get("hashcod_epoch").and_then(int).unwrap_or(0);
    ok = ok && epoch == s.ep;
    if ok && s.guest_until > 0 {
        ok = guest_until_of(&user) == s.guest_until && s.guest_until > now;
    }
    // hashcodRecoveryReady(): con clave de administrador PHP siempre tiene (o crea) la clave de recuperación.
    if ok && needs_recovery(&user) {
        ok = false;
    }
    ok
}

pub struct Accounts {
    required: bool,
    url: String,
    admin_key: String,
    revalidate: u64,
    client: Arc<ClientConfig>,
    cache: Mutex<HashMap<String, (bool, Instant)>>,
}

impl Accounts {
    pub fn from_env() -> Self {
        let required = ["1", "true", "yes", "on"].contains(&env_value("HASHCOD_REQUIRE_LOGIN").to_lowercase().as_str());
        let url = [env_value("HASHCOD_AUTH_SUPABASE_URL"), env_value("SUPABASE_URL")].into_iter().find(|v| !v.is_empty()).unwrap_or_default();
        let admin_key = ["HASHCOD_AUTH_SUPABASE_SERVICE_KEY", "SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY"].iter().map(|n| env_value(n)).find(|v| !v.is_empty()).unwrap_or_default();
        let revalidate = env_value("HASHCOD_AUTH_REVALIDATE_SECONDS").parse::<u64>().ok().filter(|v| (1..=3600).contains(v)).unwrap_or(600);
        Accounts { required, url: url.trim_end_matches('/').to_string(), admin_key, revalidate, client: https::public_client(), cache: Mutex::new(HashMap::new()) }
    }

    pub async fn still_valid(&self, s: &Session, now: i64) -> bool {
        if !self.required || self.admin_key.is_empty() {
            return true;
        }
        let key = format!("{}|{}", s.uid, s.ep); // por época de sesión, como hashcodAuthLiveKey()
        if let Some(&(ok, until)) = self.cache.lock().unwrap().get(&key) {
            if Instant::now() < until {
                return ok;
            }
        }
        // Sin respuesta (o 5xx) PHP deja pasar y no lo recuerda; aquí igual. Solo https: una URL http no se llama.
        let Some(rest) = self.url.strip_prefix("https://") else {
            eprintln!("[gateway] notas: la URL de Supabase no es https; no se consulta");
            return true;
        };
        let (authority, base) = rest.split_once('/').map(|(a, b)| (a, format!("/{b}"))).unwrap_or((rest, String::new()));
        let addr = if authority.contains(':') { authority.to_string() } else { format!("{authority}:443") };
        let server_name = authority.split(':').next().unwrap_or(authority);
        let bearer = format!("Bearer {}", self.admin_key);
        let path = format!("{base}/auth/v1/admin/users/{}", s.uid);
        let headers = [("apikey", self.admin_key.as_str()), ("authorization", bearer.as_str()), ("accept", "application/json")];
        let target = https::Target { addr: &addr, server_name, host: authority };
        let answer = https::request(self.client.clone(), target, Method::GET, &path, &headers, Bytes::new(), Duration::from_secs(3), 1 << 20).await;
        let (status, body) = match answer {
            Ok(a) => a,
            Err(error) => {
                eprintln!("[gateway] notas: Supabase no respondió ({error})");
                return true;
            }
        };
        if status >= 500 {
            return true;
        }
        let ok = decide(status, &body, s, now);
        let ttl = if ok { self.revalidate } else { self.revalidate.min(5) };
        let mut cache = self.cache.lock().unwrap();
        if cache.len() > 50_000 {
            let t = Instant::now();
            cache.retain(|_, (_, until)| *until > t);
        }
        cache.insert(key, (ok, Instant::now() + Duration::from_secs(ttl)));
        ok
    }
}

// ------------------------------------------------------------------ estado de Notas en el gateway

pub struct Notes {
    secrets: Result<Secrets, &'static str>,
    accounts: Accounts,
    rate: Mutex<HashMap<String, VecDeque<Instant>>>,
    engine_addr: String,
    tls_dir: String,
    engine_tls: Mutex<Option<Arc<ClientConfig>>>,
}

impl Notes {
    /// Una sola configuración por proceso (secretos, caché de Supabase, límite por cuenta), leída la primera vez que se usa.
    pub fn global() -> &'static Notes {
        static NOTES: std::sync::OnceLock<Notes> = std::sync::OnceLock::new();
        NOTES.get_or_init(Notes::from_env)
    }

    fn from_env() -> Self {
        let secrets = Secrets::load(&env_value);
        if let Err(why) = &secrets {
            eprintln!("[gateway] notas cerrado: {why}");
        }
        Notes {
            secrets,
            accounts: Accounts::from_env(),
            rate: Mutex::new(HashMap::new()),
            engine_addr: crate::env_or("HASHCOD_NOTES_ENGINE", "127.0.0.1:8096"),
            tls_dir: crate::env_or("HASHCOD_NOTES_TLS_DIR", "/var/www/html/data_storage/security/notes-tls"),
            engine_tls: Mutex::new(None),
        }
    }

    fn allow(&self, acct: &str) -> bool {
        let now = Instant::now();
        let mut rate = self.rate.lock().unwrap();
        if rate.len() > 50_000 {
            rate.retain(|_, q| q.back().is_some_and(|t| now.duration_since(*t) < RATE_WINDOW));
        }
        let q = rate.entry(acct.to_string()).or_default();
        while q.front().is_some_and(|t| now.duration_since(*t) >= RATE_WINDOW) {
            q.pop_front();
        }
        if q.len() >= RATE_MAX {
            return false;
        }
        q.push_back(now);
        true
    }

    /// Sesión válida de la petición (cookie + Supabase), o `None`.
    async fn signed_in(&self, headers: &HeaderMap) -> Option<(String, String)> {
        let secrets = self.secrets.as_ref().ok()?;
        let token = cookie(headers, AUTH_COOKIE)?;
        let now = unix();
        let s = session(secrets, token, &host(headers), now)?;
        if !self.accounts.still_valid(&s, now).await {
            return None;
        }
        Some(secrets.account(&s.uid))
    }

    fn engine_client(&self) -> Result<Arc<ClientConfig>, String> {
        let mut slot = self.engine_tls.lock().unwrap();
        if let Some(c) = slot.as_ref() {
            return Ok(c.clone());
        }
        let d = &self.tls_dir;
        let c = https::mutual_client(&format!("{d}/ca.pem"), &format!("{d}/gateway.pem"), &format!("{d}/gateway.key"))?;
        *slot = Some(c.clone());
        Ok(c)
    }
}

fn unix() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

fn host(headers: &HeaderMap) -> String {
    headers.get(header::HOST).and_then(|v| v.to_str().ok()).unwrap_or("").trim().to_lowercase()
}

fn header_is(headers: &HeaderMap, name: &str, want: &str) -> bool {
    headers.get(name).and_then(|v| v.to_str().ok()).is_some_and(|v| v.trim().eq_ignore_ascii_case(want))
}

/// `securityIsHttps()` detrás de Caddy: la cabecera que pone Caddy, o la de Railway (solo dentro de Railway).
fn scheme(headers: &HeaderMap) -> &'static str {
    let railway = !env_value("RAILWAY_ENVIRONMENT_ID").is_empty() && header_is(headers, "x-l8-railway-proto", "https");
    if header_is(headers, "x-forwarded-proto", "https") || railway {
        "https"
    } else {
        "http"
    }
}

/// `mldsaOriginAllowed()`: el Origin debe ser exactamente esta plataforma; sin Origin, Sec-Fetch-Site same-origin/same-site.
fn origin_allowed(headers: &HeaderMap) -> bool {
    let origin = headers.get(header::ORIGIN).and_then(|v| v.to_str().ok()).unwrap_or("").trim();
    if origin.is_empty() {
        let site = headers.get("sec-fetch-site").and_then(|v| v.to_str().ok()).unwrap_or("").trim().to_lowercase();
        return site == "same-origin" || site == "same-site";
    }
    let Some((s, rest)) = origin.split_once("://") else { return false };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("").to_lowercase();
    let actual = match authority.rsplit_once(':') {
        Some((h, p)) => match p.parse::<u16>() {
            Ok(port) => format!("{}://{h}:{port}", s.to_lowercase()),
            Err(_) => return false,
        },
        None => format!("{}://{authority}", s.to_lowercase()),
    };
    actual == format!("{}://{}", scheme(headers), host(headers))
}

fn deny(status: StatusCode, error: &str) -> Response<Body> {
    let mut r = crate::full(status, "application/json; charset=utf-8", json!({ "ok": false, "error": error }).to_string());
    r.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store, private"));
    r.headers_mut().insert(header::VARY, HeaderValue::from_static("Cookie"));
    r
}

/// `GET /api/notes-gate` (forward_auth de Caddy). 200 con `X-Notes-Acct`/`X-Notes-Key`, o la negativa que ve el navegador.
pub async fn gate(req: &Request<Incoming>) -> Response<Body> {
    let h = req.headers();
    let notes = Notes::global();
    if !origin_allowed(h) || !header_is(h, "x-requested-with", "XMLHttpRequest") || header_is(h, "sec-fetch-site", "cross-site") {
        return deny(StatusCode::FORBIDDEN, "Petición de otro sitio.");
    }
    if notes.secrets.is_err() {
        return deny(StatusCode::SERVICE_UNAVAILABLE, "Notas no está disponible ahora mismo.");
    }
    let Some((acct, key)) = notes.signed_in(h).await else {
        return deny(StatusCode::UNAUTHORIZED, "Inicia sesión en tu cuenta de Hashcod para usar Notas.");
    };
    if !notes.allow(&acct) {
        return deny(StatusCode::TOO_MANY_REQUESTS, "Demasiados cambios seguidos. Espera un momento.");
    }
    let mut r = crate::full(StatusCode::OK, "text/plain; charset=utf-8", Bytes::new());
    let hs = r.headers_mut();
    hs.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store, private"));
    hs.insert(header::VARY, HeaderValue::from_static("Cookie"));
    hs.insert("x-notes-acct", HeaderValue::from_str(&acct).expect("hex"));
    hs.insert("x-notes-key", HeaderValue::from_str(&key).expect("base64"));
    r
}

// ------------------------------------------------------------------ Hashcod Send → Notas › Códigos

const SEND_BODY_MAX: u64 = 64 * 1024;

/// Las peticiones JSON de Send con tamaño conocido: entre ellas va `finish`. Las subidas de trozos (multipart) no se tocan.
pub fn is_send_json(req: &Request<Incoming>) -> bool {
    let h = req.headers();
    req.method() == Method::POST
        && h.get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).is_some_and(|v| v.trim().to_lowercase().starts_with("application/json"))
        && h.get(header::CONTENT_LENGTH).and_then(|v| v.to_str().ok()).and_then(|v| v.trim().parse::<u64>().ok()).is_some_and(|n| n <= SEND_BODY_MAX)
}

fn boxed(bytes: Bytes) -> Body {
    Full::new(bytes).map_err(|never| match never {}).boxed()
}

/// Atiende Send igual que siempre (Rust o PHP); si era un `finish` correcto, guarda el código en Notas y lo dice en la respuesta.
pub async fn send(state: &State, req: Request<Incoming>) -> Response<Body> {
    let (parts, body) = req.into_parts();
    let bytes = match Limited::new(body, SEND_BODY_MAX as usize).collect().await {
        Ok(c) => c.to_bytes(),
        Err(_) => return crate::full(StatusCode::BAD_REQUEST, "text/plain; charset=utf-8", "Bad Request"),
    };
    let finish = serde_json::from_slice::<Value>(&bytes).ok().is_some_and(|v| v.get("action").and_then(Value::as_str) == Some("finish"));
    let headers = parts.headers.clone();
    // Send va por las rutas de Rust (routes/hashcod_send.rs) y, si esas lo devuelven, a PHP: la respuesta es la de siempre.
    let response = match crate::routes::dispatch(state, Request::from_parts(parts, boxed(bytes))).await {
        Ok(response) => response,
        Err(req) => crate::proxy(state, req).await,
    };
    if !finish || response.status() != StatusCode::OK {
        return response;
    }
    let (mut rparts, rbody) = response.into_parts();
    let raw = match Limited::new(rbody, 2 << 20).collect().await {
        Ok(c) => c.to_bytes(),
        Err(_) => return crate::full(StatusCode::BAD_GATEWAY, "text/plain; charset=utf-8", "Bad Gateway"),
    };
    let Some(mut data) = serde_json::from_slice::<Value>(&raw).ok().filter(|d| d.get("ok") == Some(&Value::Bool(true))) else {
        rparts.headers.insert(header::CONTENT_LENGTH, HeaderValue::from(raw.len()));
        return Response::from_parts(rparts, boxed(raw));
    };
    let (saved, reason) = save_code(Notes::global(), &headers, &data["package"]).await;
    data["savedToNotes"] = Value::Bool(saved);
    if let Some(reason) = reason {
        data["notesReason"] = Value::String(reason.to_string());
    }
    let out = Bytes::from(data.to_string());
    rparts.headers.insert(header::CONTENT_LENGTH, HeaderValue::from(out.len()));
    Response::from_parts(rparts, boxed(out))
}

/// `(guardado, motivo si no)`: «signin» sin sesión de cuenta, «unavailable» si el motor no lo confirmó.
async fn save_code(notes: &Notes, headers: &HeaderMap, pkg: &Value) -> (bool, Option<&'static str>) {
    let Some((acct, key)) = notes.signed_in(headers).await else { return (false, Some("signin")) };
    let Some(code) = pkg.get("code").and_then(Value::as_str) else { return (false, Some("unavailable")) };
    let files = pkg.get("files").and_then(Value::as_array).cloned().unwrap_or_default();
    let names: Vec<&str> = files.iter().filter_map(|f| f.get("name").and_then(Value::as_str)).take(20).collect();
    let bytes: i64 = files.iter().filter_map(|f| f.get("size").and_then(Value::as_i64)).filter(|n| *n > 0).sum();
    let expires = pkg.get("expiresAt").and_then(Value::as_i64).unwrap_or(0) * 1000;
    let at = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0);
    let event = json!({ "code": code, "names": names, "count": files.len(), "bytes": bytes, "expires": expires, "at": at });
    let client = match notes.engine_client() {
        Ok(c) => c,
        Err(error) => {
            eprintln!("[gateway] notas: certificados del motor: {error}");
            return (false, Some("unavailable"));
        }
    };
    let target = https::Target { addr: &notes.engine_addr, server_name: "hashcod-notes.internal", host: "hashcod-notes.internal" };
    let hs = [("x-notes-acct", acct.as_str()), ("x-notes-key", key.as_str()), ("x-requested-with", "XMLHttpRequest"), ("content-type", "application/json")];
    match https::request(client, target, Method::POST, "/api/notes/internal/code", &hs, Bytes::from(event.to_string()), Duration::from_secs(8), 64 * 1024).await {
        Ok((200, _)) => (true, None),
        Ok((status, body)) => {
            eprintln!("[gateway] notas: el motor respondió {status}: {}", String::from_utf8_lossy(&body).chars().take(200).collect::<String>());
            (false, Some("unavailable"))
        }
        Err(error) => {
            eprintln!("[gateway] notas: el motor no respondió ({error})");
            (false, Some("unavailable"))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // Vectores calculados con el PHP de la plataforma (notes-lib.php y mldsa-access.php) antes de pasar esta parte a Rust.
    const UID: &str = "3f2b8c1a-9d4e-4f6a-8b7c-1d2e3f4a5b6c";
    const PEPPER: &str = "pepper-de-prueba-para-notas-0123456789";
    const GATE: &str = "gate-secreto-de-prueba-para-notas-0123456789";
    const DATA_HEX: &str = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";
    const COOKIE: &str = "eyJraW5kIjoiYXV0aC12MSIsImhvc3QiOiJoYXNoY29kY29kZXNwYWNlLmRldiIsInVpZCI6IjNmMmI4YzFhLTlkNGUtNGY2YS04YjdjLTFkMmUzZjRhNWI2YyIsImVtYWlsIjoieCIsImV4cCI6NDEwMjQ0NDgwMCwiY2EiOjAsImVwIjozLCJndWVzdFVudGlsIjowfQ.oIrSvBK8Qg5J2wzRnZoZvM4LtQJ8yAoCUZnoc7K80rY";
    const VAULT: &str = "bWFzdGVyLWtleS0zMi1ieXRlcy1mb3ItdGVzdHMhISE=";
    const VAULT_COOKIE: &str = "eyJraW5kIjoiYXV0aC12MSIsImhvc3QiOiJoIiwidWlkIjoiM2YyYjhjMWEtOWQ0ZS00ZjZhLThiN2MtMWQyZTNmNGE1YjZjIiwiZXhwIjo0MTAyNDQ0ODAwfQ.yS_SR1kqTsLF9rkzL0p2QbemN0vdh1PqZp2EUrostVs";

    fn secrets(pairs: &'static [(&'static str, &'static str)]) -> Secrets {
        Secrets::load(&|n| pairs.iter().find(|(k, _)| *k == n).map(|(_, v)| v.to_string()).unwrap_or_default()).unwrap()
    }

    #[test]
    fn same_account_and_session_as_php() {
        let s = secrets(&[("L8_ACCESS_GATE_COOKIE_SECRET", GATE), ("L8_AUTH_PEPPER", PEPPER), ("L8_DATA_ENCRYPTION_KEY", DATA_HEX)]);
        assert_eq!(s.account(UID), ("1ca192c2412b266977ffb868db97aa09".to_string(), "YOgyowF27NKnj7rA1aWthp1tDLImvpWcPquh7UtmCSY=".to_string()));
        let session = session(&s, COOKIE, "hashcodcodespace.dev", 1_800_000_000).expect("la cookie de PHP abre en Rust");
        assert_eq!((session.uid.as_str(), session.ep, session.guest_until), (UID, 3, 0));
        // otro dominio, caducada o tocada: fuera
        assert!(super::session(&s, COOKIE, "otro.dev", 1_800_000_000).is_none());
        assert!(super::session(&s, COOKIE, "hashcodcodespace.dev", 4_102_444_800).is_none());
        let mut forged = COOKIE.to_string();
        forged.replace_range(10..11, "Z");
        assert!(super::session(&s, &forged, "hashcodcodespace.dev", 1_800_000_000).is_none());
    }

    #[test]
    fn vault_key_fallbacks_match_php() {
        let s = secrets(&[("L8_VAULT_MASTER_KEY", VAULT)]);
        assert_eq!(s.account(UID).0, "0dea82f0792853d475dc91f25538de0f");
        assert!(session(&s, VAULT_COOKIE, "h", 1_800_000_000).is_some());
        assert!(Secrets::load(&|_| String::new()).is_err(), "sin secretos, Notas queda cerrado");
        assert!(Secrets::load(&|n| if n == "L8_AUTH_PEPPER" { "corto".into() } else { String::new() }).is_err());
    }

    #[test]
    fn supabase_rules_match_php() {
        let s = Session { uid: UID.into(), ep: 2, guest_until: 0 };
        let user = |v: Value| v.to_string().into_bytes();
        assert!(decide(200, &user(json!({ "app_metadata": { "hashcod_epoch": 2 } })), &s, 0));
        assert!(!decide(200, &user(json!({ "app_metadata": { "hashcod_epoch": 1 } })), &s, 0), "otra época: sesión cerrada tras recuperar la cuenta");
        assert!(!decide(200, &user(json!({ "banned_until": "2999-01-01", "app_metadata": { "hashcod_epoch": 2 } })), &s, 0));
        assert!(decide(200, &user(json!({ "banned_until": null, "deleted_at": "", "app_metadata": { "hashcod_epoch": 2 } })), &s, 0));
        assert!(!decide(404, b"{}", &s, 0));
        assert!(!decide(200, &user(json!({ "app_metadata": { "hashcod_epoch": 2, "providers": ["email"] } })), &s, 0), "cuenta con contraseña sin firma de recuperación");
        assert!(decide(200, &user(json!({ "app_metadata": { "hashcod_epoch": 2, "providers": ["email"], "hashcod_recovery": { "at": 1 } } })), &s, 0));
        assert!(decide(200, &user(json!({ "email": "a@accounts.hashcod.internal", "app_metadata": { "hashcod_epoch": 2, "providers": ["email"] } })), &s, 0));
        let g = Session { uid: UID.into(), ep: 0, guest_until: 1000 + 3 * 86400 };
        let guest = json!({ "app_metadata": { "hashcod_guest": { "issuedAt": 1000, "until": 1000 + 3 * 86400 }, "providers": ["email"] } });
        assert!(decide(200, &user(guest.clone()), &g, 2000));
        assert!(!decide(200, &user(guest), &g, 1000 + 3 * 86400), "ventana de invitado vencida");
    }

    #[test]
    fn rate_limit_and_cookie_parsing() {
        let n = Notes {
            secrets: Err("x"),
            accounts: Accounts { required: false, url: String::new(), admin_key: String::new(), revalidate: 600, client: https::public_client(), cache: Mutex::new(HashMap::new()) },
            rate: Mutex::new(HashMap::new()),
            engine_addr: String::new(),
            tls_dir: String::new(),
            engine_tls: Mutex::new(None),
        };
        for _ in 0..RATE_MAX {
            assert!(n.allow("a"));
        }
        assert!(!n.allow("a"), "601.ª en un minuto: 429");
        assert!(n.allow("b"), "cada cuenta tiene su propio límite");
        let mut h = HeaderMap::new();
        h.append(header::COOKIE, HeaderValue::from_static("x=1; hashcod_auth_v1=primero"));
        h.append(header::COOKIE, HeaderValue::from_static("hashcod_auth_v1=segundo"));
        assert_eq!(cookie(&h, AUTH_COOKIE), Some("primero"));
    }

    #[test]
    fn origin_rules() {
        let mut h = HeaderMap::new();
        h.insert(header::HOST, HeaderValue::from_static("hashcodcodespace.dev"));
        h.insert("x-forwarded-proto", HeaderValue::from_static("https"));
        h.insert(header::ORIGIN, HeaderValue::from_static("https://hashcodcodespace.dev"));
        assert!(origin_allowed(&h));
        h.insert(header::ORIGIN, HeaderValue::from_static("https://evil.dev"));
        assert!(!origin_allowed(&h));
        h.insert(header::ORIGIN, HeaderValue::from_static("http://hashcodcodespace.dev"));
        assert!(!origin_allowed(&h), "otro esquema");
        h.remove(header::ORIGIN);
        assert!(!origin_allowed(&h));
        h.insert("sec-fetch-site", HeaderValue::from_static("same-origin"));
        assert!(origin_allowed(&h));
    }
}
