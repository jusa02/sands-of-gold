use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::process::Command;
use std::thread;

include!(concat!(env!("OUT_DIR"), "/embedded_assets.rs"));

fn find_asset(path: &str) -> Option<(&'static str, &'static [u8])> {
    let clean = path.split('?').next().unwrap_or(path);
    let target = if clean == "/" || clean.is_empty() {
        "/index.html"
    } else {
        clean
    };

    for &(url_path, mime, bytes) in ASSETS {
        if url_path == target {
            return Some((mime, bytes));
        }
    }
    None
}

fn handle_client(mut stream: TcpStream) {
    let mut buf = [0u8; 4096];
    let n = match stream.read(&mut buf) {
        Ok(n) if n > 0 => n,
        _ => return,
    };

    let req = String::from_utf8_lossy(&buf[..n]);
    let first_line = req.lines().next().unwrap_or("");
    let path = first_line.split_whitespace().nth(1).unwrap_or("/");

    if let Some((mime, body)) = find_asset(path) {
        let header = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: {}\r\nContent-Length: {}\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n",
            mime,
            body.len()
        );
        let _ = stream.write_all(header.as_bytes());
        let _ = stream.write_all(body);
    } else {
        let not_found = b"Not Found";
        let header = format!(
            "HTTP/1.1 404 Not Found\r\nContent-Type: text/plain\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            not_found.len()
        );
        let _ = stream.write_all(header.as_bytes());
        let _ = stream.write_all(not_found);
    }
    let _ = stream.flush();
}

fn open_browser(url: &str) {
    #[cfg(target_os = "windows")]
    {
        let _ = Command::new("cmd").args(["/C", "start", "", url]).spawn();
    }
    #[cfg(target_os = "linux")]
    {
        let _ = Command::new("xdg-open").arg(url).spawn();
    }
    #[cfg(target_os = "macos")]
    {
        let _ = Command::new("open").arg(url).spawn();
    }
}

fn main() {
    // Bind preferred port 41730 so localStorage saves persist across launches,
    // falling back to an OS-assigned port if busy.
    let listener = TcpListener::bind("127.0.0.1:41730")
        .or_else(|_| TcpListener::bind("127.0.0.1:0"))
        .expect("Failed to bind local HTTP server");

    let addr = listener.local_addr().expect("Failed to get local address");
    let url = format!("http://127.0.0.1:{}/", addr.port());

    println!("==========================================");
    println!("  Sands of Gold");
    println!("  Running at: {}", url);
    println!("  Close this window when finished playing.");
    println!("==========================================");

    open_browser(&url);

    for stream in listener.incoming() {
        if let Ok(stream) = stream {
            thread::spawn(|| handle_client(stream));
        }
    }
}
