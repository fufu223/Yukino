//! Dual-engine TTS service: local GPT-SoVITS (high fidelity) with Edge-TTS
//! (ja-JP-NanamiNeural) fallback, plus disk caching that preserves the legacy
//! `%LOCALAPPDATA%\YukinoAI\FormVoiceCache\form_v2_{formId}_{i}.wav` naming.

use crate::audio::edge::synthesize_edge;
use crate::audio::sovits::SovitsService;
use crate::audio::wav::transcode_to_wav;
use crate::data::paths;
use crate::data::settings::SettingsStore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use tokio::sync::Semaphore;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Provider {
    Edge,
    Sovits,
}

impl Provider {
    pub fn as_str(self) -> &'static str {
        match self {
            Provider::Edge => "edge",
            Provider::Sovits => "sovits",
        }
    }
    pub fn extension(self) -> &'static str {
        match self {
            Provider::Edge => "mp3",
            Provider::Sovits => "wav",
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TtsStatus {
    pub provider: String,
    pub active_provider: String,
    pub sovits_running: bool,
    pub edge_ready: bool,
    pub message: Option<String>,
}

#[derive(Clone, Debug)]
pub struct CachedAudio {
    pub path: PathBuf,
    pub provider: Provider,
    pub from_cache: bool,
}

pub fn choose_provider(configured: &str, sovits_ready: bool, edge_ready: bool) -> Result<Provider, String> {
    match configured {
        "edge" => {
            if edge_ready {
                Ok(Provider::Edge)
            } else {
                Err("Edge-TTS 当前不可用".into())
            }
        }
        "sovits" => {
            if sovits_ready {
                Ok(Provider::Sovits)
            } else {
                Err("GPT-SoVITS 未就绪（需要本地 voice/ 服务与参考音频）".into())
            }
        }
        _ => {
            if sovits_ready {
                Ok(Provider::Sovits)
            } else if edge_ready {
                Ok(Provider::Edge)
            } else {
                Err("没有可用的语音引擎".into())
            }
        }
    }
}

pub fn cache_key(provider: Provider, text: &str) -> String {
    let voice = match provider {
        Provider::Edge => crate::audio::edge::EDGE_VOICE,
        Provider::Sovits => "yukino_v2",
    };
    let mut hasher = Sha256::new();
    hasher.update(provider.as_str().as_bytes());
    hasher.update(b"|");
    hasher.update(voice.as_bytes());
    hasher.update(b"|");
    hasher.update(text.as_bytes());
    hex::encode(&hasher.finalize()[..16])
}

pub fn form_cache_path(form_id: &str, index: usize) -> PathBuf {
    paths::form_voice_cache_dir().join(format!("form_v2_{form_id}_{index}.wav"))
}

fn atomic_write(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("create cache dir failed: {e}"))?;
    }
    static SEQ: AtomicU64 = AtomicU64::new(0);
    let seq = SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp = path.with_extension(format!("tmp-{}-{}", std::process::id(), seq));
    std::fs::write(&tmp, bytes).map_err(|e| format!("write cache failed: {e}"))?;
    if let Err(e) = std::fs::rename(&tmp, path) {
        let _ = std::fs::remove_file(&tmp);
        return Err(format!("rename cache failed: {e}"));
    }
    Ok(())
}

pub struct TtsService {
    settings: Arc<SettingsStore>,
    pub sovits: Arc<SovitsService>,
    edge_sem: Arc<Semaphore>,
    last_edge_error: std::sync::Mutex<Option<String>>,
}

impl TtsService {
    pub fn new(settings: Arc<SettingsStore>) -> Self {
        let sovits = Arc::new(SovitsService::new(settings.clone()));
        Self {
            settings,
            sovits,
            edge_sem: Arc::new(Semaphore::new(2)),
            last_edge_error: std::sync::Mutex::new(None),
        }
    }

    pub fn sovits_ready(&self) -> bool {
        self.sovits.is_running() && self.sovits.has_ref_audio()
    }

    pub fn edge_ready(&self) -> bool {
        // Edge-TTS has no local runtime dependency. A transient network failure
        // is surfaced in `status().message` but must not permanently disable
        // the fallback engine (the next request retries normally).
        true
    }

    pub fn status(&self) -> TtsStatus {
        let configured = self.settings.load().tts_provider;
        let sovits_running = self.sovits_ready();
        let edge_ready = self.edge_ready();
        let active = if sovits_running {
            "sovits"
        } else if edge_ready {
            "edge"
        } else {
            "none"
        };
        let message = self.last_edge_error.lock().ok().and_then(|g| g.clone());
        TtsStatus {
            provider: configured,
            active_provider: active.to_string(),
            sovits_running,
            edge_ready,
            message,
        }
    }

    fn set_edge_error(&self, message: Option<String>) {
        if let Ok(mut guard) = self.last_edge_error.lock() {
            *guard = message;
        }
    }

    async fn synth_edge_bytes(&self, text: &str) -> Result<Vec<u8>, String> {
        let _permit = self
            .edge_sem
            .acquire()
            .await
            .map_err(|_| "Edge-TTS 队列已关闭".to_string())?;
        match synthesize_edge(text).await {
            Ok(bytes) => {
                self.set_edge_error(None);
                Ok(bytes)
            }
            Err(err) => {
                self.set_edge_error(Some(err.clone()));
                Err(err)
            }
        }
    }

    async fn synth_with(&self, provider: Provider, text: &str) -> Result<Vec<u8>, String> {
        match provider {
            Provider::Edge => self.synth_edge_bytes(text).await,
            Provider::Sovits => self.sovits.synthesize(text).await,
        }
    }

    /// Synthesize text to a cached audio file, choosing the configured engine
    /// (auto: GPT-SoVITS when ready, otherwise Edge-TTS; auto falls back to Edge
    /// if SoVITS errors mid-request).
    pub async fn synthesize_to_file(&self, text: &str) -> Result<CachedAudio, String> {
        let text = text.trim();
        if text.is_empty() {
            return Err("empty text".into());
        }
        let configured = self.settings.load().tts_provider;
        let sovits_ready = self.sovits_ready();
        let edge_ready = self.edge_ready();
        let primary = choose_provider(&configured, sovits_ready, edge_ready)?;

        let mut last_err: Option<String> = None;
        let mut providers = vec![primary];
        if configured == "auto" && primary == Provider::Sovits && edge_ready {
            providers.push(Provider::Edge);
        }
        for provider in providers {
            let cache = paths::tts_cache_dir().join(format!(
                "{}-{}.{}",
                provider.as_str(),
                cache_key(provider, text),
                provider.extension()
            ));
            if cache.is_file() {
                if let Ok(meta) = std::fs::metadata(&cache) {
                    if meta.len() > 512 {
                        return Ok(CachedAudio { path: cache, provider, from_cache: true });
                    }
                }
            }
            match self.synth_with(provider, text).await {
                Ok(bytes) => {
                    atomic_write(&cache, &bytes)?;
                    return Ok(CachedAudio { path: cache, provider, from_cache: false });
                }
                Err(err) => {
                    last_err = Some(err);
                }
            }
        }
        Err(last_err.unwrap_or_else(|| "TTS 合成失败".into()))
    }

    /// Resolve or synthesize a form-specific voice line and cache it under the
    /// legacy WAV filename so the old app can reuse it.
    pub async fn synthesize_form_line(&self, form_id: &str, index: usize, text: &str) -> Result<PathBuf, String> {
        let cache = form_cache_path(form_id, index);
        if let Ok(meta) = std::fs::metadata(&cache) {
            if meta.len() > 1024 {
                return Ok(cache);
            }
        }
        let audio = self.synthesize_to_file(text).await?;
        let bytes = std::fs::read(&audio.path).map_err(|e| format!("read synthesized audio: {e}"))?;
        let wav_bytes = match audio.provider {
            Provider::Sovits => bytes,
            Provider::Edge => transcode_to_wav(&bytes, Some("mp3"))?,
        };
        atomic_write(&cache, &wav_bytes)?;
        Ok(cache)
    }

    /// Prewarm all lines of an outfit (best effort, sequential).
    pub async fn prewarm_form(&self, form_id: &str, lines: &[(usize, String)]) -> usize {
        let mut done = 0;
        for (index, text) in lines {
            if self.synthesize_form_line(form_id, *index, text).await.is_ok() {
                done += 1;
            }
        }
        done
    }

    /// Best-effort background launch of GPT-SoVITS when configured and local
    /// files exist. Edge-TTS keeps working while the server boots.
    pub async fn warm_sovits(&self) -> bool {
        let configured = self.settings.load().tts_provider;
        if configured == "edge" {
            return false;
        }
        if !self.sovits.has_server_dir() {
            return false;
        }
        self.sovits.ensure_running(std::time::Duration::from_secs(90)).await
    }

    /// Quick diagnostics probe for the settings panel.
    pub async fn probe_edge(&self) -> Result<usize, String> {
        let bytes = self.synth_edge_bytes("こんにちは。").await?;
        Ok(bytes.len())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn provider_selection_prefers_sovits_then_edge() {
        assert_eq!(choose_provider("auto", true, true).unwrap(), Provider::Sovits);
        assert_eq!(choose_provider("auto", false, true).unwrap(), Provider::Edge);
        assert_eq!(choose_provider("edge", true, true).unwrap(), Provider::Edge);
        assert_eq!(choose_provider("sovits", true, true).unwrap(), Provider::Sovits);
        assert!(choose_provider("sovits", false, true).is_err());
        assert!(choose_provider("edge", true, false).is_err());
        assert!(choose_provider("auto", false, false).is_err());
        assert_eq!(choose_provider("weird", false, true).unwrap(), Provider::Edge);
    }

    #[test]
    fn cache_keys_are_deterministic_and_provider_scoped() {
        let a = cache_key(Provider::Edge, "こんにちは。");
        let b = cache_key(Provider::Edge, "こんにちは。");
        let c = cache_key(Provider::Edge, "こんばんは。");
        let d = cache_key(Provider::Sovits, "こんにちは。");
        assert_eq!(a, b);
        assert_ne!(a, c);
        assert_ne!(a, d);
        assert_eq!(a.len(), 32);
    }

    #[test]
    fn form_cache_preserves_legacy_wav_filename() {
        let p = form_cache_path("beret_date", 2);
        assert_eq!(p.file_name().unwrap().to_string_lossy(), "form_v2_beret_date_2.wav");
        assert!(p.to_string_lossy().contains("YukinoAI"));
    }

    #[test]
    fn atomic_write_replaces_existing_file_without_leftover_tmp() {
        let dir = std::env::temp_dir().join(format!("yukino-tts-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let path = dir.join("a.bin");
        atomic_write(&path, b"first").unwrap();
        atomic_write(&path, b"second-longer").unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"second-longer");
        let leftovers = std::fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().contains("tmp"))
            .count();
        assert_eq!(leftovers, 0);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
