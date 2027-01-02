//! Speech orchestration: prerecorded/form voice lines + streaming sentence TTS.
//! Only one voice source plays at a time; starting a new line fades the old one
//! out over 80ms via AudioEngine. Every TTS sentence is synthesized ahead of
//! time and played strictly in order so the first audio starts as early as
//! possible.

use crate::audio::engine::{AudioEngine, AudioEvent};
use crate::audio::sentences::SentenceSplitter;
use crate::audio::tts::TtsService;
use crate::data::paths;
use crate::data::settings::SettingsStore;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::{BTreeMap, BTreeSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tokio::sync::{broadcast, mpsc};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RubySegment {
    pub base: String,
    #[serde(default)]
    pub reading: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceLinePayload {
    #[serde(default)]
    pub id: Option<String>,
    #[serde(default)]
    pub file: String,
    #[serde(default)]
    pub action: String,
    #[serde(default)]
    pub jp: String,
    #[serde(default)]
    pub ruby: Vec<RubySegment>,
    #[serde(default)]
    pub cn: String,
    #[serde(default)]
    pub form_id: Option<String>,
    #[serde(default)]
    pub index: Option<usize>,
    #[serde(default)]
    pub duration_ms: u64,
}

impl VoiceLinePayload {
    pub fn effective_duration_ms(&self) -> u64 {
        if self.duration_ms > 0 {
            self.duration_ms
        } else {
            let len = self.jp.chars().count() as u64;
            (2600 + len * 75).clamp(1800, 9000)
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SpeechSource {
    Pet,
    Tts,
    Translate,
}

impl SpeechSource {
    pub fn as_str(self) -> &'static str {
        match self {
            SpeechSource::Pet => "pet",
            SpeechSource::Tts => "tts",
            SpeechSource::Translate => "translate",
        }
    }
}

enum SessionMsg {
    Sentence { seq: u64, text: String },
    End,
    Cancel,
}

struct ActiveSession {
    id: String,
    tx: mpsc::UnboundedSender<SessionMsg>,
}

/// Handle used by the AI chat stream to push tokens/sentences.
pub struct SpeechStreamHandle {
    service: Arc<SpeechService>,
    session_id: String,
    generation: u64,
    splitter: SentenceSplitter,
    tx: mpsc::UnboundedSender<SessionMsg>,
    seq: u64,
    finished: bool,
}

impl SpeechStreamHandle {
    pub fn session_id(&self) -> &str {
        &self.session_id
    }

    pub fn push_token(&mut self, token: &str) {
        for sentence in self.splitter.push(token) {
            self.send_sentence(sentence);
        }
    }

    pub fn push_text(&mut self, text: &str) {
        for sentence in self.splitter.push(text) {
            self.send_sentence(sentence);
        }
    }

    fn send_sentence(&mut self, sentence: String) {
        if self.finished {
            return;
        }
        let seq = self.seq;
        self.seq += 1;
        let _ = self.tx.send(SessionMsg::Sentence { seq, text: sentence });
    }

    /// Flush the remaining text and tell the coordinator no more sentences
    /// will arrive. Playback continues in the background.
    pub fn finish(&mut self) {
        if self.finished {
            return;
        }
        if let Some(rest) = self.splitter.flush() {
            let seq = self.seq;
            self.seq += 1;
            let _ = self.tx.send(SessionMsg::Sentence { seq, text: rest });
        }
        self.finished = true;
        let _ = self.tx.send(SessionMsg::End);
    }

    /// Stop this session immediately (80ms fade) and discard pending sentences.
    pub fn cancel(&mut self) {
        if self.finished {
            return;
        }
        self.finished = true;
        let _ = self.tx.send(SessionMsg::Cancel);
        if self.service.generation.load(Ordering::SeqCst) == self.generation {
            self.service.audio.stop();
        }
    }
}

impl Drop for SpeechStreamHandle {
    fn drop(&mut self) {
        if !self.finished {
            self.finish();
        }
    }
}

pub struct SpeechService {
    app: AppHandle,
    audio: AudioEngine,
    tts: Arc<TtsService>,
    settings: Arc<SettingsStore>,
    generation: Arc<AtomicU64>,
    active: std::sync::Mutex<Option<ActiveSession>>,
    seq: AtomicU64,
}

impl SpeechService {
    pub fn new(
        app: AppHandle,
        audio: AudioEngine,
        tts: Arc<TtsService>,
        settings: Arc<SettingsStore>,
    ) -> Self {
        Self {
            app,
            audio,
            tts,
            settings,
            generation: Arc::new(AtomicU64::new(0)),
            active: std::sync::Mutex::new(None),
            seq: AtomicU64::new(1),
        }
    }

    pub fn audio(&self) -> &AudioEngine {
        &self.audio
    }

    pub fn tts(&self) -> &Arc<TtsService> {
        &self.tts
    }

    fn emit<T: Serialize + Clone>(&self, event: &str, payload: T) {
        let _ = self.app.emit(event, payload);
    }

    /// Cancel any active TTS session / voice line and fade audio out (80ms).
    pub fn stop_all(&self) {
        self.generation.fetch_add(1, Ordering::SeqCst);
        let active = self
            .active
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .take();
        if let Some(active) = active {
            let _ = active.tx.send(SessionMsg::Cancel);
        }
        self.audio.stop();
    }

    /// Begin a new streaming speech session. Interrupts anything currently
    /// speaking. Sentences are synthesized concurrently and played in order.
    pub fn start_stream(self: &Arc<Self>, session_id: &str, source: SpeechSource, surface: &str) -> SpeechStreamHandle {
        self.stop_all();
        let generation = self.generation.fetch_add(1, Ordering::SeqCst) + 1;
        let (tx, rx) = mpsc::unbounded_channel::<SessionMsg>();
        let service = self.clone();
        let cleanup = self.clone();
        let id = session_id.to_string();
        let source_str = source.as_str().to_string();
        let surface_str = surface.to_string();
        let gen_for_task = generation;
        tauri::async_runtime::spawn(async move {
            service
                .run_session(id.clone(), gen_for_task, source_str, surface_str, rx)
                .await;
            let mut guard = cleanup.active.lock().unwrap_or_else(|p| p.into_inner());
            if guard.as_ref().map(|a| a.id == id).unwrap_or(false) {
                *guard = None;
            }
        });
        // Store the sender synchronously so stop_all can cancel before the task
        // starts polling.
        *self.active.lock().unwrap_or_else(|p| p.into_inner()) =
            Some(ActiveSession { id: session_id.to_string(), tx: tx.clone() });
        SpeechStreamHandle {
            service: self.clone(),
            session_id: session_id.to_string(),
            generation,
            splitter: SentenceSplitter::new(),
            tx,
            seq: 0,
            finished: false,
        }
    }

    async fn run_session(
        self: Arc<Self>,
        session_id: String,
        generation: u64,
        source: String,
        surface: String,
        mut rx: mpsc::UnboundedReceiver<SessionMsg>,
    ) {
        let (result_tx, mut result_rx) = mpsc::unbounded_channel::<(u64, String, Result<crate::audio::tts::CachedAudio, String>)>();
        let mut audio_rx: broadcast::Receiver<AudioEvent> = self.audio.subscribe();
        let mut ready: BTreeMap<u64, (crate::audio::tts::CachedAudio, String)> = BTreeMap::new();
        let mut failed: BTreeSet<u64> = BTreeSet::new();
        let mut next_play: u64 = 0;
        let mut produced: u64 = 0;
        let mut total: Option<u64> = None;
        let mut playing: Option<String> = None;
        let mut started_any = false;
        let mut errors = 0usize;
        let mut cancelled = false;

        loop {
            if self.generation.load(Ordering::SeqCst) != generation {
                cancelled = true;
                break;
            }
            // Start the next ready sentence if the device is free.
            if playing.is_none() {
                if let Some((cached, text)) = ready.remove(&next_play) {
                    let audio_id = format!("{session_id}#{next_play}");
                    let _ = self.app.emit(
                        "speech-start",
                        json!({
                            "id": session_id,
                            "text": text,
                            "source": source,
                            "provider": cached.provider.as_str(),
                            "silent": false,
                            "surface": surface,
                            "seq": next_play,
                        }),
                    );
                    self.audio.play(audio_id.clone(), cached.path.to_string_lossy().to_string(), "tts");
                    playing = Some(audio_id);
                    started_any = true;
                    next_play += 1;
                } else if failed.remove(&next_play) {
                    errors += 1;
                    next_play += 1;
                }
            }
            if let Some(t) = total {
                if next_play >= t && playing.is_none() && ready.is_empty() && failed.is_empty() {
                    break;
                }
            }
            tokio::select! {
                msg = rx.recv() => {
                    match msg {
                        Some(SessionMsg::Sentence { seq, text }) => {
                            produced += 1;
                            let tts = self.tts.clone();
                            let tx = result_tx.clone();
                            let gen_handle = self.generation.clone();
                            tauri::async_runtime::spawn(async move {
                                if gen_handle.load(Ordering::SeqCst) != generation {
                                    return;
                                }
                                let res = tts.synthesize_to_file(&text).await;
                                let _ = tx.send((seq, text, res));
                            });
                        }
                        Some(SessionMsg::End) => {
                            total = Some(produced);
                        }
                        Some(SessionMsg::Cancel) | None => {
                            cancelled = true;
                            break;
                        }
                    }
                }
                res = result_rx.recv() => {
                    if let Some((seq, text, result)) = res {
                        match result {
                            Ok(cached) => { ready.insert(seq, (cached, text)); }
                            Err(_) => { failed.insert(seq); }
                        }
                    }
                }
                ev = audio_rx.recv() => {
                    if let Ok(AudioEvent::Finished { id, .. }) = ev {
                        if playing.as_deref() == Some(id.as_str()) {
                            playing = None;
                        }
                    }
                }
                _ = tokio::time::sleep(Duration::from_millis(250)) => {
                    // Safety wake-up for completion checks when no events arrive.
                }
            }
        }

        let reason = if cancelled {
            "interrupted"
        } else if started_any {
            "finished"
        } else if errors > 0 {
            "error"
        } else {
            "finished"
        };
        let _ = self.app.emit(
            "speech-finished",
            json!({ "id": session_id, "reason": reason }),
        );
    }

    /// Speak arbitrary text (used for panel replay or ad-hoc speech). Splits
    /// into sentences and streams through the TTS queue. Returns the speech id.
    pub fn speak_text(self: &Arc<Self>, text: &str, source: &str, id: Option<String>) -> String {
        let text = text.trim();
        if text.is_empty() {
            return String::new();
        }
        let speech_id = id.unwrap_or_else(|| format!("speak-{}", self.seq.fetch_add(1, Ordering::Relaxed)));
        let len = text.chars().count() as u64;
        let line = VoiceLinePayload {
            id: Some(speech_id.clone()),
            file: String::new(),
            action: "TTS".into(),
            jp: text.to_string(),
            ruby: Vec::new(),
            cn: String::new(),
            form_id: None,
            index: None,
            duration_ms: (1800 + len * 180).clamp(1800, 60_000),
        };
        self.emit(
            "bubble-show",
            json!({
                "line": line.clone(),
                "source": "pet",
                "silent": false,
                "durationMs": line.duration_ms,
                "speechId": speech_id,
            }),
        );
        let src = match source {
            "translate" => SpeechSource::Translate,
            _ => SpeechSource::Tts,
        };
        let mut handle = self.start_stream(&speech_id, src, "bubble");
        handle.push_text(text);
        handle.finish();
        speech_id
    }

    /// Play a prerecorded or form-specific voice line, or synthesize it when
    /// the form cache does not contain it yet. Always shows the bubble first.
    pub fn play_voice_line(self: &Arc<Self>, line: VoiceLinePayload, silent: bool) {
        self.stop_all();
        let generation = self.generation.fetch_add(1, Ordering::SeqCst) + 1;
        let speech_id = line
            .id
            .clone()
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| format!("line-{}", self.seq.fetch_add(1, Ordering::Relaxed)));
        let duration_ms = line.effective_duration_ms();
        self.emit(
            "bubble-show",
            json!({
                "line": line.clone(),
                "source": "pet",
                "silent": silent,
                "durationMs": duration_ms,
                "speechId": speech_id,
            }),
        );
        let service = self.clone();
        tauri::async_runtime::spawn(async move {
            service.play_voice_line_task(line, silent, speech_id, generation, duration_ms).await;
        });
    }

    async fn play_voice_line_task(
        self: Arc<Self>,
        line: VoiceLinePayload,
        silent: bool,
        speech_id: String,
        generation: u64,
        duration_ms: u64,
    ) {
        let emit_start = |silent: bool, provider: Option<&str>| {
            let _ = self.app.emit(
                "speech-start",
                json!({
                    "id": speech_id.clone(),
                    "text": line.jp.clone(),
                    "ruby": line.ruby.clone(),
                    "cn": line.cn.clone(),
                    "source": "pet",
                    "provider": provider,
                    "silent": silent,
                    "durationMs": duration_ms,
                    "lineId": line.id.clone(),
                    "action": line.action.clone(),
                }),
            );
        };
        let emit_finished = |reason: &str| {
            let _ = self.app.emit(
                "speech-finished",
                json!({ "id": speech_id, "reason": reason }),
            );
        };

        let enabled = self.settings.load().enable_voice;
        if silent || !enabled {
            emit_start(true, None);
            tokio::time::sleep(Duration::from_millis(duration_ms + 250)).await;
            if self.generation.load(Ordering::SeqCst) == generation {
                emit_finished("finished");
            }
            return;
        }

        // 1) prerecorded built-in WAV
        let mut resolved: Result<(PathBuf, Option<&'static str>), String> = Err("not found".into());
        if !line.file.is_empty() {
            let builtin = paths::voice_dir().join(&line.file);
            if builtin.is_file() {
                resolved = Ok((builtin, None));
            }
        }
        // 2) form cache / synthesize form line as legacy WAV
        if resolved.is_err() {
            if let (Some(form_id), Some(index)) = (line.form_id.clone(), line.index) {
                if !line.jp.trim().is_empty() {
                    match self.tts.synthesize_form_line(&form_id, index, &line.jp).await {
                        Ok(path) => resolved = Ok((path, Some("form"))),
                        Err(err) => resolved = Err(err),
                    }
                }
            }
        }
        // 3) any other line: synthesize via configured TTS provider
        if resolved.is_err() && !line.jp.trim().is_empty() {
            match self.tts.synthesize_to_file(&line.jp).await {
                Ok(cached) => resolved = Ok((cached.path, Some(cached.provider.as_str()))),
                Err(err) => resolved = Err(err),
            }
        }

        if self.generation.load(Ordering::SeqCst) != generation {
            emit_finished("interrupted");
            return;
        }

        match resolved {
            Ok((path, provider)) => {
                emit_start(false, provider);
                let audio_id = format!("{speech_id}#audio");
                let mut rx = self.audio.subscribe();
                self.audio.play(audio_id.clone(), path.to_string_lossy().to_string(), "voice");
                let wait = async {
                    loop {
                        match rx.recv().await {
                            Ok(AudioEvent::Finished { id, reason }) if id == audio_id => {
                                return reason;
                            }
                            Ok(_) => {}
                            Err(broadcast::error::RecvError::Lagged(_)) => {}
                            Err(broadcast::error::RecvError::Closed) => return "error".to_string(),
                        }
                    }
                };
                let reason = match tokio::time::timeout(Duration::from_secs(180), wait).await {
                    Ok(r) => r,
                    Err(_) => {
                        self.audio.stop();
                        "error".to_string()
                    }
                };
                emit_finished(&reason);
            }
            Err(_) => {
                // Audio unavailable: keep the subtitle bubble for its normal duration.
                emit_start(true, None);
                tokio::time::sleep(Duration::from_millis(duration_ms + 250)).await;
                if self.generation.load(Ordering::SeqCst) == generation {
                    emit_finished("error");
                }
            }
        }
    }
}
