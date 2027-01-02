//! Local GPT-SoVITS lifecycle + synthesis, ported from the legacy
//! VoiceServerLauncher / VoiceSynthesisService. When no local `voice/` directory
//! is installed the service reports unavailable and the TTS layer falls back to
//! Edge-TTS.

use crate::data::paths;
use crate::data::settings::SettingsStore;
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Arc;
use std::time::Duration;
use tokio::process::{Child, Command};
use tokio::sync::Mutex;

const REF_TEXT: &str = "そ、そうね。今のうちに少しでも慣れておかないと。";

pub struct SovitsService {
    settings: Arc<SettingsStore>,
    start_lock: Mutex<()>,
    child: Mutex<Option<Child>>,
    launched_by_us: std::sync::atomic::AtomicBool,
}

impl SovitsService {
    pub fn new(settings: Arc<SettingsStore>) -> Self {
        Self {
            settings,
            start_lock: Mutex::new(()),
            child: Mutex::new(None),
            launched_by_us: std::sync::atomic::AtomicBool::new(false),
        }
    }

    fn port(&self) -> u16 {
        port_from_url(&self.settings.load().voice_base_url).unwrap_or(9880)
    }

    fn is_local(&self) -> bool {
        is_loopback_url(&self.settings.load().voice_base_url)
    }

    pub fn is_running(&self) -> bool {
        is_port_open("127.0.0.1", self.port())
    }

    pub fn has_ref_audio(&self) -> bool {
        resolve_ref_wav().is_some()
    }

    pub fn has_server_dir(&self) -> bool {
        resolve_server_dir(&self.settings.load().voice_server_dir).is_some()
    }

    /// Start the local API server if it is not already listening. Returns true
    /// once the port accepts connections. Never panics.
    pub async fn ensure_running(&self, max_wait: Duration) -> bool {
        if self.is_running() {
            return true;
        }
        if !self.is_local() {
            return false;
        }
        let Ok(_guard) = self.start_lock.try_lock() else {
            // Another caller is launching; wait for the port.
            let deadline = tokio::time::Instant::now() + max_wait;
            while tokio::time::Instant::now() < deadline {
                if self.is_running() {
                    return true;
                }
                tokio::time::sleep(Duration::from_millis(500)).await;
            }
            return self.is_running();
        };
        if self.is_running() {
            return true;
        }
        let cfg = self.settings.load();
        let port = self.port();
        let Some(server_dir) = resolve_server_dir(&cfg.voice_server_dir) else {
            return false;
        };
        if !server_dir.join("api_v2.py").is_file() {
            return false;
        }
        let python = resolve_python(&cfg.voice_python_path);
        let mut command = Command::new(&python);
        command
            .arg("api_v2.py")
            .arg("-a")
            .arg("127.0.0.1")
            .arg("-p")
            .arg(port.to_string())
            .arg("-c")
            .arg("GPT_SoVITS/configs/tts_infer.yaml")
            .current_dir(&server_dir)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        #[cfg(windows)]
        {
            command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        }
        let child = match command.spawn() {
            Ok(c) => c,
            Err(_) => return false,
        };
        *self.child.lock().await = Some(child);
        self.launched_by_us
            .store(true, std::sync::atomic::Ordering::Relaxed);

        let deadline = tokio::time::Instant::now() + max_wait;
        while tokio::time::Instant::now() < deadline {
            if self.is_running() {
                return true;
            }
            tokio::time::sleep(Duration::from_millis(500)).await;
        }
        self.is_running()
    }

    pub async fn shutdown(&self) {
        if !self
            .launched_by_us
            .swap(false, std::sync::atomic::Ordering::Relaxed)
        {
            return;
        }
        if let Some(mut child) = self.child.lock().await.take() {
            let _ = child.kill().await;
            let _ = child.wait().await;
        }
    }

    /// Synthesize Japanese text through the local GPT-SoVITS API (WAV bytes).
    pub async fn synthesize(&self, text: &str) -> Result<Vec<u8>, String> {
        let text = text.trim();
        if text.is_empty() {
            return Err("empty text".into());
        }
        let cfg = self.settings.load();
        let Some(ref_wav) = resolve_ref_wav() else {
            return Err("GPT-SoVITS 参考音频未找到（voice/yukino_model/...）".into());
        };
        let base_url = cfg.voice_base_url.trim_end_matches('/');
        let tone = resolve_tone(text);
        let url = format!(
            "{}/tts?text={}&text_lang=ja&ref_audio_path={}&prompt_text={}&prompt_lang=ja&text_split_method=cut0&speed_factor={}&temperature={}&top_p={}",
            base_url,
            urlencoding::encode(text),
            urlencoding::encode(&ref_wav.to_string_lossy()),
            urlencoding::encode(REF_TEXT),
            fmt_f64(tone.speed),
            fmt_f64(tone.temperature),
            fmt_f64(tone.top_p),
        );
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(30))
            .build()
            .map_err(|e| format!("http client: {e}"))?;
        let response = client
            .get(&url)
            .send()
            .await
            .map_err(|e| format!("GPT-SoVITS 请求失败: {e}"))?;
        if !response.status().is_success() {
            return Err(format!("GPT-SoVITS HTTP {}", response.status().as_u16()));
        }
        let bytes = response
            .bytes()
            .await
            .map_err(|e| format!("GPT-SoVITS 读取失败: {e}"))?
            .to_vec();
        if bytes.len() < 1024 {
            return Err("GPT-SoVITS 返回内容过短".into());
        }
        Ok(bytes)
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ToneParams {
    pub temperature: f64,
    pub top_p: f64,
    pub speed: f64,
}

/// Punctuation-derived prosody parameters (same values tuned for the legacy app).
pub fn resolve_tone(japanese: &str) -> ToneParams {
    let chars: Vec<char> = japanese.trim_end().chars().collect();
    let mut i = chars.len();
    while i > 0 && is_closing_mark(chars[i - 1]) {
        i -= 1;
    }
    if i == 0 {
        return ToneParams { temperature: 1.00, top_p: 1.00, speed: 1.00 };
    }
    match chars[i - 1] {
        '？' | '?' => ToneParams { temperature: 1.15, top_p: 0.90, speed: 1.02 },
        '！' | '!' => ToneParams { temperature: 1.30, top_p: 0.85, speed: 1.06 },
        '…' | '‥' => ToneParams { temperature: 0.95, top_p: 0.95, speed: 0.94 },
        _ => ToneParams { temperature: 1.00, top_p: 1.00, speed: 1.00 },
    }
}

fn is_closing_mark(c: char) -> bool {
    matches!(c, '」' | '』' | '）' | ')' | '】' | '＞' | '”' | '’' | '"' | '\'' | ' ')
}

fn fmt_f64(v: f64) -> String {
    // Locale-independent decimal formatting (the API rejects commas).
    let s = format!("{v:.3}");
    s.trim_end_matches('0').trim_end_matches('.').to_string()
}

pub fn port_from_url(url: &str) -> Option<u16> {
    let rest = url.split("://").nth(1).unwrap_or(url);
    let authority = rest.split('/').next().unwrap_or(rest);
    let port = authority.rsplit_once(':')?.1;
    port.parse::<u16>().ok()
}

pub fn is_loopback_url(url: &str) -> bool {
    let rest = url.split("://").nth(1).unwrap_or(url);
    let host_port = rest.split('/').next().unwrap_or(rest);
    let host = host_port.split(':').next().unwrap_or(host_port).to_ascii_lowercase();
    matches!(host.as_str(), "127.0.0.1" | "localhost" | "::1" | "" | "[::1]")
}

pub fn is_port_open(host: &str, port: u16) -> bool {
    let addr: SocketAddr = match format!("{host}:{port}").parse() {
        Ok(a) => a,
        Err(_) => return false,
    };
    TcpStream::connect_timeout(&addr, Duration::from_millis(300)).is_ok()
}

fn search_upward(start: &Path, rel: &str, depth: usize) -> Option<PathBuf> {
    let mut dir = Some(start);
    for _ in 0..depth {
        let current = dir?;
        let candidate = current.join(rel);
        if candidate.exists() {
            return Some(candidate);
        }
        dir = current.parent();
    }
    None
}

pub fn resolve_ref_wav() -> Option<PathBuf> {
    let rel = Path::new("voice")
        .join("yukino_model")
        .join("yukino_v2_GPT-SoVITS")
        .join("ref")
        .join("yukino_v2_ref.wav");
    let mut roots: Vec<PathBuf> = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            roots.push(dir.to_path_buf());
        }
    }
    roots.push(PathBuf::from(env!("CARGO_MANIFEST_DIR")));
    roots.push(paths::resources_dir());
    roots.push(
        std::env::current_dir()
            .unwrap_or_else(|_| PathBuf::from(".")),
    );
    for root in roots {
        if let Some(found) = search_upward(&root, &rel.to_string_lossy(), 10) {
            return Some(found);
        }
    }
    None
}

pub fn resolve_server_dir(configured: &str) -> Option<PathBuf> {
    if !configured.trim().is_empty() {
        let p = PathBuf::from(configured.trim());
        if p.join("api_v2.py").is_file() {
            return Some(p);
        }
    }
    let rel = Path::new("voice")
        .join("GPT-SoVITS-20240821v2")
        .join("api_v2.py");
    let mut roots: Vec<PathBuf> = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            roots.push(dir.to_path_buf());
        }
    }
    roots.push(PathBuf::from(env!("CARGO_MANIFEST_DIR")));
    roots.push(paths::resources_dir());
    roots.push(
        std::env::current_dir()
            .unwrap_or_else(|_| PathBuf::from(".")),
    );
    for root in roots {
        if let Some(found) = search_upward(&root, &rel.to_string_lossy(), 10) {
            return found.parent().map(|p| p.to_path_buf());
        }
    }
    None
}

pub fn resolve_python(configured: &str) -> String {
    let configured = configured.trim();
    if !configured.is_empty() && Path::new(configured).is_file() {
        return configured.to_string();
    }
    if let Ok(home) = std::env::var("USERPROFILE") {
        let candidate = PathBuf::from(home)
            .join(".workbuddy")
            .join("binaries")
            .join("python")
            .join("envs")
            .join("default")
            .join("Scripts")
            .join("python.exe");
        if candidate.is_file() {
            return candidate.to_string_lossy().to_string();
        }
    }
    for candidate in ["python", "python3"] {
        if let Ok(output) = std::process::Command::new(candidate).arg("--version").output() {
            if output.status.success() {
                return candidate.to_string();
            }
        }
    }
    "python".to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tone_follows_trailing_punctuation_and_skips_closing_quotes() {
        let q = resolve_tone("そうなの？");
        assert_eq!(q, ToneParams { temperature: 1.15, top_p: 0.90, speed: 1.02 });
        let q2 = resolve_tone("「本当に？」");
        assert_eq!(q2, q);
        let e = resolve_tone("えっ！");
        assert_eq!(e, ToneParams { temperature: 1.30, top_p: 0.85, speed: 1.06 });
        let h = resolve_tone("……そう……");
        assert_eq!(h, ToneParams { temperature: 0.95, top_p: 0.95, speed: 0.94 });
        let n = resolve_tone("そう。");
        assert_eq!(n, ToneParams { temperature: 1.00, top_p: 1.00, speed: 1.00 });
        assert_eq!(resolve_tone(""), n);
    }

    #[test]
    fn url_helpers() {
        assert_eq!(port_from_url("http://127.0.0.1:9880"), Some(9880));
        assert_eq!(port_from_url("http://127.0.0.1:9880/tts"), Some(9880));
        assert_eq!(port_from_url("http://example.com"), None);
        assert!(is_loopback_url("http://127.0.0.1:9880"));
        assert!(is_loopback_url("http://localhost:9880/"));
        assert!(!is_loopback_url("http://192.168.1.5:9880"));
        assert!(!is_loopback_url("https://tts.example.com"));
    }

    #[test]
    fn float_formatting_is_locale_independent() {
        assert_eq!(fmt_f64(1.0), "1");
        assert_eq!(fmt_f64(1.15), "1.15");
        assert_eq!(fmt_f64(0.90), "0.9");
        assert_eq!(fmt_f64(1.02), "1.02");
    }

    #[test]
    fn missing_reference_audio_reports_error_without_network() {
        // In the dev checkout there is no voice/ directory; if one exists on
        // the machine, skip the assertion about the specific message.
        if resolve_ref_wav().is_some() {
            return;
        }
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let dir = std::env::temp_dir().join(format!("yukino-sovits-test-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let store = Arc::new(SettingsStore::new(dir.join("settings.dat")));
        let svc = SovitsService::new(store);
        let err = rt.block_on(svc.synthesize("こんにちは。")).unwrap_err();
        assert!(err.contains("参考音频") || err.contains("GPT-SoVITS"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
