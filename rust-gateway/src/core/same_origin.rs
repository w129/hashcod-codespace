//! The same-origin checks of the background JSON controllers that run before `securityBootstrap` (device-usage.php's
//! `hduSameOrigin`, hashcod-text-editor.php's `hteSameOrigin`): the Origin must be exactly the request's scheme and
//! forwarded host; without an Origin, `Sec-Fetch-Site` decides.

use super::{Ctx, Step};

/// `$_SERVER['HTTP_…']` as PHP's built-in server sees it; `Err` for a value that is not UTF-8 (PHP compares raw bytes).
pub fn server_var(ctx: &Ctx, var: &str) -> Result<Option<String>, ()> {
    let want: String = var.strip_prefix("HTTP_").unwrap_or(var).to_string();
    for name in ctx.headers.keys() {
        let key: String = name.as_str().chars().map(|c| if c == '-' { '_' } else { c.to_ascii_uppercase() }).collect();
        if key == want {
            for v in ctx.headers.get_all(name) {
                if std::str::from_utf8(v.as_bytes()).is_err() {
                    return Err(());
                }
            }
        }
    }
    Ok(super::security::php_server_var(ctx, var))
}

/// `preg_replace('/\s*,.*$/', '', $v)`: drops everything from the first comma, with the blanks before it.
pub fn strip_list_tail(v: &str) -> String {
    match v.find(',') {
        Some(c) => v[..c].trim_end_matches([' ', '\t', '\n', '\r', '\x0B', '\x0C']).to_string(),
        None => v.to_string(),
    }
}

/// The shared body of `hduSameOrigin` / `hteSameOrigin`. `sites` lists the `Sec-Fetch-Site` values accepted without
/// an Origin; `https` is the controller's own HTTPS test (used only when `X-Forwarded-Proto` is empty).
pub fn same_origin(ctx: &Ctx, sites: &[&str], https: bool) -> Step<bool> {
    let var = |name: &str| match server_var(ctx, name) {
        Ok(v) => Step::Go(v),
        Err(()) => Step::Php,
    };
    let origin = crate::step!(var("HTTP_ORIGIN")).unwrap_or_default();
    let origin = super::phpjson::trim(&origin);
    let site = super::phpjson::trim(&crate::step!(var("HTTP_SEC_FETCH_SITE")).unwrap_or_default()).to_ascii_lowercase();
    if origin.is_empty() {
        return Step::Go(sites.contains(&site.as_str()));
    }
    let Some((scheme, host, port)) = super::auth::parse_url_parts(origin.as_bytes()) else { return Step::Go(false) };
    let scheme = String::from_utf8_lossy(&scheme.unwrap_or_default()).to_ascii_lowercase();
    let host = String::from_utf8_lossy(&host.unwrap_or_default()).to_ascii_lowercase();
    let port = port.map(|p| format!(":{p}")).unwrap_or_default();
    let forwarded_host = crate::step!(var("HTTP_X_FORWARDED_HOST"));
    let request_host = match forwarded_host {
        Some(h) => h,
        None => crate::step!(var("HTTP_HOST")).unwrap_or_default(),
    };
    let request_host = strip_list_tail(&super::phpjson::trim(&request_host).to_ascii_lowercase());
    let mut request_scheme = strip_list_tail(&super::phpjson::trim(&crate::step!(var("HTTP_X_FORWARDED_PROTO")).unwrap_or_default()).to_ascii_lowercase());
    if request_scheme.is_empty() {
        request_scheme = if https { "https".into() } else { "http".into() };
    }
    Step::Go(!scheme.is_empty() && !host.is_empty() && format!("{request_scheme}://{request_host}") == format!("{scheme}://{host}{port}"))
}

/// `$_COOKIE[$name]` as PHP's built-in server sees it (only the first `Cookie` header counts).
pub fn php_cookie(ctx: &Ctx, name: &str) -> Option<String> {
    let mut headers = hyper::HeaderMap::new();
    if let Some(v) = ctx.headers.get(hyper::header::COOKIE) {
        headers.insert(hyper::header::COOKIE, v.clone());
    }
    super::parse_cookies(&headers).remove(name)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn list_tail() {
        assert_eq!(strip_list_tail("a.com , b.com"), "a.com");
        assert_eq!(strip_list_tail("a b ,c"), "a b");
        assert_eq!(strip_list_tail("plain"), "plain");
        assert_eq!(strip_list_tail(",x"), "");
    }
}
