//! Large files answered from disk without holding them in memory, as PHP's `readfile()` sends them: the handler puts
//! the headers PHP sends (Content-Length included) in its `Reply` and names the file with `stream`; when the reply
//! becomes the HTTP response the file is read in chunks on a blocking thread and sent as it is read.
//!
//! The file is named through an internal header that `Reply::into_response` takes off before anything is sent, so it
//! never reaches the client. Outside a Tokio runtime (unit tests) the file is read whole.

use std::convert::Infallible;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::task::{Context, Poll};

use http_body_util::BodyExt;
use hyper::body::{Body as HttpBody, Bytes, Frame, SizeHint};
use tokio::sync::mpsc;

use super::Reply;
use crate::Body;

/// The internal header naming the file to stream (never sent: `Reply::into_response` removes it).
pub const STREAM_HEADER: &str = "x-l8-rust-stream-file";
const CHUNK: usize = 64 * 1024;

/// Makes `reply`'s body the bytes of `path`, read when the response is sent (`readfile($path)`).
pub fn stream(reply: &mut Reply, path: &Path) {
    reply.body.clear();
    reply.header(STREAM_HEADER, path.to_string_lossy().into_owned());
}

/// The file a reply streams, if any (taken off the headers).
pub fn take(reply: &mut Reply) -> Option<PathBuf> {
    let path = reply.get_header(STREAM_HEADER).map(PathBuf::from);
    reply.remove_header(STREAM_HEADER);
    path
}

/// The response body that sends `path` (whatever of it can be read: a read error ends the body early, as `readfile`
/// stops).
pub fn body(path: PathBuf) -> Body {
    let Ok(handle) = tokio::runtime::Handle::try_current() else {
        let bytes = std::fs::read(&path).unwrap_or_default();
        return http_body_util::Full::new(Bytes::from(bytes)).map_err(|never| match never {}).boxed();
    };
    let (tx, rx) = mpsc::channel::<Bytes>(4);
    handle.spawn_blocking(move || {
        let Ok(mut file) = std::fs::File::open(&path) else { return };
        let mut buf = vec![0u8; CHUNK];
        loop {
            match file.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    if tx.blocking_send(Bytes::copy_from_slice(&buf[..n])).is_err() {
                        break; // the client went away
                    }
                }
            }
        }
    });
    FileBody { rx }.map_err(|never: Infallible| match never {}).boxed()
}

struct FileBody {
    rx: mpsc::Receiver<Bytes>,
}

impl HttpBody for FileBody {
    type Data = Bytes;
    type Error = Infallible;

    fn poll_frame(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Result<Frame<Bytes>, Infallible>>> {
        match self.rx.poll_recv(cx) {
            Poll::Ready(Some(bytes)) => Poll::Ready(Some(Ok(Frame::data(bytes)))),
            Poll::Ready(None) => Poll::Ready(None),
            Poll::Pending => Poll::Pending,
        }
    }

    fn size_hint(&self) -> SizeHint {
        SizeHint::default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_marker_never_leaves() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.bin");
        std::fs::write(&path, b"hello").unwrap();
        let mut r = Reply::new();
        r.header("Content-Length", "5");
        stream(&mut r, &path);
        assert_eq!(take(&mut r.clone()), Some(path.clone()));
        let response = r.into_response();
        assert!(response.headers().get(STREAM_HEADER).is_none());
        assert_eq!(response.headers().get("content-length").unwrap(), "5");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn streams_the_whole_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("big.bin");
        let data: Vec<u8> = (0..(CHUNK * 3 + 17)).map(|i| (i % 251) as u8).collect();
        std::fs::write(&path, &data).unwrap();
        let mut r = Reply::new();
        stream(&mut r, &path);
        let got = r.into_response().into_body().collect().await.unwrap().to_bytes();
        assert_eq!(got.as_ref(), data.as_slice());
        // a missing file sends nothing
        let mut r = Reply::new();
        stream(&mut r, &dir.path().join("none"));
        assert!(r.into_response().into_body().collect().await.unwrap().to_bytes().is_empty());
    }
}
