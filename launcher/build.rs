use std::env;
use std::fs;
use std::path::{Path, PathBuf};

fn collect_files(base: &Path, dir: &Path, out: &mut Vec<(String, PathBuf)>) {
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                collect_files(base, &path, out);
            } else if path.is_file() {
                let rel = path.strip_prefix(base).unwrap();
                let url_path = format!("/{}", rel.to_string_lossy().replace('\\', "/"));
                out.push((url_path, fs::canonicalize(&path).unwrap_or(path)));
            }
        }
    }
}

fn content_type_for(url_path: &str) -> &'static str {
    if url_path.ends_with(".html") {
        "text/html; charset=utf-8"
    } else if url_path.ends_with(".js") {
        "application/javascript; charset=utf-8"
    } else if url_path.ends_with(".css") {
        "text/css; charset=utf-8"
    } else if url_path.ends_with(".svg") {
        "image/svg+xml"
    } else if url_path.ends_with(".png") {
        "image/png"
    } else if url_path.ends_with(".json") {
        "application/json"
    } else {
        "application/octet-stream"
    }
}

fn main() {
    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap());
    let dist_dir = manifest_dir.parent().unwrap().join("dist");

    println!("cargo:rerun-if-changed={}", dist_dir.display());

    let mut files = Vec::new();
    collect_files(&dist_dir, &dist_dir, &mut files);
    files.sort_by(|a, b| a.0.cmp(&b.0));

    let out_dir = PathBuf::from(env::var("OUT_DIR").unwrap());
    let mut code = String::from("pub static ASSETS: &[(&str, &str, &[u8])] = &[\n");

    for (url_path, abs_path) in &files {
        println!("cargo:rerun-if-changed={}", abs_path.display());
        let mime = content_type_for(url_path);
        let escaped_path = abs_path.to_string_lossy().replace('\\', "\\\\").replace('"', "\\\"");
        code.push_str(&format!(
            "    (\"{}\", \"{}\", include_bytes!(\"{}\")),\n",
            url_path, mime, escaped_path
        ));
    }
    code.push_str("];\n");

    fs::write(out_dir.join("embedded_assets.rs"), code).unwrap();
}
