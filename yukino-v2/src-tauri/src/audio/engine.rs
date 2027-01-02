//! Unified rodio 0.23 audio engine:
//!  * single playback queue for prerecorded voice lines and TTS (never overlaps)
//!  * 80ms linear fade-out on interrupt (no click/pop)
//!  * 60Hz RMS envelope events for the bubble waveform / lip sync
//!
//! A dedicated manager thread owns the output device and a `Player`; commands
//! arrive over a channel. The RMS source wrapper is pure and unit-tested
//! without an audio device.

use rodio::source::{SeekError, Source};
use rodio::{ChannelCount, Decoder, DeviceSinkBuilder, MixerDeviceSink, Player, Sample, SampleRate};
use serde::Serialize;
use std::fs::File;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::broadcast;

pub const FADE_MS: u32 = 80;
const TICK_MS: u64 = 16;
const TARGET_LEVEL_HZ: u32 = 60;

#[derive(Clone, Debug, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum AudioEvent {
    Started { id: String, kind: String },
    Level { id: Option<String>, rms: f32, active: bool },
    Finished { id: String, reason: String },
    Error { message: String },
}

/// Shared fade/volume/RMS state between the manager and the audio source.
pub struct GainState {
    gain: AtomicU32,
    target: AtomicU32,
    volume: AtomicU32,
    rms: AtomicU32,
}

impl GainState {
    pub fn new(volume: f32) -> Arc<Self> {
        Arc::new(Self {
            gain: AtomicU32::new(1.0f32.to_bits()),
            target: AtomicU32::new(1.0f32.to_bits()),
            volume: AtomicU32::new(volume.clamp(0.0, 1.0).to_bits()),
            rms: AtomicU32::new(0.0f32.to_bits()),
        })
    }

    pub fn fade_out(&self) {
        self.target.store(0.0f32.to_bits(), Ordering::Relaxed);
    }

    pub fn set_volume(&self, volume: f32) {
        self.volume
            .store(volume.clamp(0.0, 1.0).to_bits(), Ordering::Relaxed);
    }

    pub fn gain(&self) -> f32 {
        f32::from_bits(self.gain.load(Ordering::Relaxed))
    }

    pub fn rms(&self) -> f32 {
        f32::from_bits(self.rms.load(Ordering::Relaxed))
    }
}

/// Wraps any Source: applies an 80ms linear fade ramp + volume, and writes the
/// 60Hz RMS envelope (post-fade, pre-volume, scaled for UI) into GainState.
pub struct RmsSource<S> {
    inner: S,
    state: Arc<GainState>,
    channels: usize,
    sample_rate: u32,
    channel_pos: usize,
    frames_in_window: u32,
    frames_per_window: u32,
    sum_sq: f64,
    gain: f32,
}

impl<S: Source> RmsSource<S> {
    pub fn new(inner: S, state: Arc<GainState>) -> Self {
        let channels = inner.channels().get().max(1) as usize;
        let sample_rate = inner.sample_rate().get().max(1);
        let frames_per_window = (sample_rate / TARGET_LEVEL_HZ).max(1);
        Self {
            inner,
            state,
            channels,
            sample_rate,
            channel_pos: 0,
            frames_in_window: 0,
            frames_per_window,
            sum_sq: 0.0,
            gain: 1.0,
        }
    }
}

impl<S: Source> Iterator for RmsSource<S> {
    type Item = Sample;

    fn next(&mut self) -> Option<Self::Item> {
        let sample = self.inner.next()?;
        if self.channel_pos == 0 {
            let target = f32::from_bits(self.state.target.load(Ordering::Relaxed));
            let step = 1.0 / (FADE_MS as f32 / 1000.0 * self.sample_rate as f32);
            if self.gain < target {
                self.gain = (self.gain + step).min(target);
            } else if self.gain > target {
                self.gain = (self.gain - step).max(target);
            }
            self.state.gain.store(self.gain.to_bits(), Ordering::Relaxed);
        }
        let volume = f32::from_bits(self.state.volume.load(Ordering::Relaxed));
        let faded = sample * self.gain;
        self.sum_sq += (faded as f64) * (faded as f64);
        self.channel_pos += 1;
        if self.channel_pos >= self.channels {
            self.channel_pos = 0;
            self.frames_in_window += 1;
            if self.frames_in_window >= self.frames_per_window {
                let mean = self.sum_sq / (self.frames_per_window as f64 * self.channels as f64);
                // Gentle perceptual scaling so normal speech fills the waveform.
                let rms = ((mean.sqrt() as f32) * 2.6).clamp(0.0, 1.0);
                self.state.rms.store(rms.to_bits(), Ordering::Relaxed);
                self.sum_sq = 0.0;
                self.frames_in_window = 0;
            }
        }
        Some(faded * volume)
    }

    fn size_hint(&self) -> (usize, Option<usize>) {
        self.inner.size_hint()
    }
}

impl<S: Source> Source for RmsSource<S> {
    fn current_span_len(&self) -> Option<usize> {
        self.inner.current_span_len()
    }
    fn channels(&self) -> ChannelCount {
        self.inner.channels()
    }
    fn sample_rate(&self) -> SampleRate {
        self.inner.sample_rate()
    }
    fn total_duration(&self) -> Option<Duration> {
        self.inner.total_duration()
    }
    fn try_seek(&mut self, pos: Duration) -> Result<(), SeekError> {
        self.inner.try_seek(pos)
    }
}

enum Cmd {
    Play { id: String, path: String, kind: String },
    Stop,
    SetVolume(f32),
    Shutdown,
}

struct Active {
    id: String,
    player: Player,
    state: Arc<GainState>,
}

#[derive(Clone)]
pub struct AudioEngine {
    tx: std::sync::mpsc::Sender<Cmd>,
    events: broadcast::Sender<AudioEvent>,
    available: Arc<AtomicBool>,
    playing: Arc<AtomicBool>,
}

impl AudioEngine {
    pub fn new(initial_volume: f32) -> Self {
        let (tx, rx) = std::sync::mpsc::channel::<Cmd>();
        let (events, _) = broadcast::channel::<AudioEvent>(256);
        let available = Arc::new(AtomicBool::new(false));
        let playing = Arc::new(AtomicBool::new(false));
        let thread_events = events.clone();
        let thread_available = available.clone();
        let thread_playing = playing.clone();
        std::thread::Builder::new()
            .name("yukino-audio".into())
            .spawn(move || {
                audio_thread(rx, thread_events, thread_available, thread_playing, initial_volume);
            })
            .ok();
        Self { tx, events, available, playing }
    }

    pub fn subscribe(&self) -> broadcast::Receiver<AudioEvent> {
        self.events.subscribe()
    }

    pub fn play(&self, id: impl Into<String>, path: impl Into<String>, kind: impl Into<String>) {
        let _ = self.tx.send(Cmd::Play { id: id.into(), path: path.into(), kind: kind.into() });
    }

    pub fn stop(&self) {
        let _ = self.tx.send(Cmd::Stop);
    }

    pub fn set_volume(&self, volume: f32) {
        let _ = self.tx.send(Cmd::SetVolume(volume));
    }

    pub fn shutdown(&self) {
        let _ = self.tx.send(Cmd::Shutdown);
    }

    pub fn is_available(&self) -> bool {
        self.available.load(Ordering::Relaxed)
    }

    pub fn is_playing(&self) -> bool {
        self.playing.load(Ordering::Relaxed)
    }
}

fn emit(events: &broadcast::Sender<AudioEvent>, event: AudioEvent) {
    let _ = events.send(event);
}

fn open_decoder(path: &str) -> Result<Decoder<std::io::BufReader<File>>, String> {
    let file = File::open(path).map_err(|e| format!("open audio failed: {e}"))?;
    Decoder::try_from(file).map_err(|e| format!("decode audio failed: {e}"))
}

fn audio_thread(
    rx: std::sync::mpsc::Receiver<Cmd>,
    events: broadcast::Sender<AudioEvent>,
    available: Arc<AtomicBool>,
    playing: Arc<AtomicBool>,
    initial_volume: f32,
) {
    let device: Option<MixerDeviceSink> = match DeviceSinkBuilder::open_default_sink() {
        Ok(mut handle) => {
            handle.log_on_drop(false);
            available.store(true, Ordering::Relaxed);
            Some(handle)
        }
        Err(err) => {
            emit(&events, AudioEvent::Error { message: format!("音频输出设备不可用：{err}") });
            None
        }
    };
    let mut volume = initial_volume.clamp(0.0, 1.0);
    let mut current: Option<Active> = None;
    let mut last_emit = Instant::now();
    let mut zero_emitted = true;

    loop {
        let timeout = TICK_MS.saturating_sub(last_emit.elapsed().as_millis() as u64).max(1);
        let cmd = rx.recv_timeout(Duration::from_millis(timeout));
        let mut shutdown = false;
        match cmd {
            Ok(Cmd::Play { id, path, kind }) => {
                // 80ms fade-out of the previous track before starting the new one.
                if let Some(active) = current.take() {
                    active.state.fade_out();
                    std::thread::sleep(Duration::from_millis(FADE_MS as u64));
                    active.player.stop();
                    emit(&events, AudioEvent::Finished { id: active.id, reason: "interrupted".into() });
                }
                playing.store(false, Ordering::Relaxed);
                if device.is_none() {
                    emit(
                        &events,
                        AudioEvent::Finished { id, reason: "error".into() },
                    );
                    continue;
                }
                match open_decoder(&path) {
                    Ok(decoder) => {
                        let state = GainState::new(volume);
                        let player = Player::connect_new(device.as_ref().unwrap().mixer());
                        player.set_volume(1.0);
                        player.append(RmsSource::new(decoder, state.clone()));
                        emit(&events, AudioEvent::Started { id: id.clone(), kind });
                        current = Some(Active { id, player, state });
                        playing.store(true, Ordering::Relaxed);
                        zero_emitted = false;
                        last_emit = Instant::now();
                    }
                    Err(err) => {
                        emit(&events, AudioEvent::Error { message: err });
                        emit(&events, AudioEvent::Finished { id, reason: "error".into() });
                    }
                }
            }
            Ok(Cmd::Stop) => {
                if let Some(active) = current.take() {
                    active.state.fade_out();
                    std::thread::sleep(Duration::from_millis(FADE_MS as u64));
                    active.player.stop();
                    emit(&events, AudioEvent::Finished { id: active.id, reason: "interrupted".into() });
                }
                playing.store(false, Ordering::Relaxed);
            }
            Ok(Cmd::SetVolume(v)) => {
                volume = v.clamp(0.0, 1.0);
                if let Some(active) = current.as_ref() {
                    active.state.set_volume(volume);
                }
            }
            Ok(Cmd::Shutdown) => {
                shutdown = true;
            }
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {}
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
                shutdown = true;
            }
        }

        if shutdown {
            if let Some(active) = current.take() {
                active.state.fade_out();
                std::thread::sleep(Duration::from_millis(FADE_MS as u64));
                active.player.stop();
            }
            playing.store(false, Ordering::Relaxed);
            break;
        }

        // Natural end detection.
        if let Some(active) = current.as_ref() {
            if active.player.empty() {
                let active = current.take().unwrap();
                playing.store(false, Ordering::Relaxed);
                emit(&events, AudioEvent::Finished { id: active.id, reason: "finished".into() });
            }
        }

        // 60Hz RMS envelope emission.
        if last_emit.elapsed() >= Duration::from_millis(TICK_MS) {
            last_emit = Instant::now();
            match current.as_ref() {
                Some(active) => {
                    let rms = active.state.rms();
                    emit(
                        &events,
                        AudioEvent::Level { id: Some(active.id.clone()), rms, active: true },
                    );
                    zero_emitted = false;
                }
                None => {
                    if !zero_emitted {
                        emit(&events, AudioEvent::Level { id: None, rms: 0.0, active: false });
                        zero_emitted = true;
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::audio::wav::encode_wav_pcm16;
    use rodio::source::{SineWave, Source};

    #[test]
    fn fade_out_reaches_zero_within_80ms_and_rms_tracks_level() {
        let sr = 48_000u32;
        let state = GainState::new(1.0);
        let sine = SineWave::new(440.0).take_duration(Duration::from_millis(400));
        let mut src = RmsSource::new(sine, state.clone());
        // Read 100ms at full gain first.
        let first: Vec<f32> = (&mut src).take(sr as usize / 10).collect();
        assert!(first.iter().all(|s| s.is_finite()));
        let rms_full = state.rms();
        assert!(rms_full > 0.3, "rms should reflect tone: {rms_full}");
        // Trigger fade-out and read 100ms; after 80ms the samples must be silent.
        state.fade_out();
        let after: Vec<f32> = (&mut src).take(sr as usize / 10).collect();
        let tail = &after[after.len() - 100..];
        assert!(tail.iter().all(|s| s.abs() < 1e-4), "tail not silent: {:?}", &tail[..5]);
        assert!(state.gain() <= 1e-3, "gain {}", state.gain());
        // RMS after fade window should drop to ~0.
        let _: Vec<f32> = (&mut src).take(sr as usize / 20).collect();
        assert!(state.rms() < 0.01, "rms after fade {}", state.rms());
    }

    #[test]
    fn fade_is_monotonic_and_linear() {
        let state = GainState::new(1.0);
        let sine = SineWave::new(220.0).take_duration(Duration::from_millis(300));
        let mut src = RmsSource::new(sine, state.clone());
        let _: Vec<f32> = (&mut src).take(100).collect();
        state.fade_out();
        let mut gains = Vec::new();
        for _ in 0..(48_000 * 100 / 1000) {
            src.next();
            if gains.last().copied() != Some(state.gain()) {
                gains.push(state.gain());
            }
        }
        assert!(gains.windows(2).all(|w| w[0] >= w[1]), "fade must be monotonic");
        assert!((gains[0] - 1.0).abs() < 0.01);
        assert!(gains.last().unwrap() < &0.001);
    }

    #[test]
    fn volume_scales_output_without_breaking_rms() {
        let state = GainState::new(0.25);
        let sine = SineWave::new(440.0).take_duration(Duration::from_millis(200));
        let mut src = RmsSource::new(sine, state.clone());
        let samples: Vec<f32> = (&mut src).take(48_000 / 10).collect();
        let peak = samples.iter().fold(0f32, |a, &b| a.max(b.abs()));
        assert!(peak <= 0.26, "volume not applied: {peak}");
        assert!(state.rms() > 0.3, "rms should be measured pre-volume: {}", state.rms());
    }

    #[test]
    fn engine_without_playback_still_reports_finished_on_missing_file() {
        // Validates graceful behavior: a nonexistent path never panics and
        // produces an error/finished pair (on machines without an audio device
        // the error path is exercised too).
        let engine = AudioEngine::new(0.5);
        let mut rx = engine.subscribe();
        engine.play("test-1", "Z:/definitely/not/here.wav", "voice");
        let deadline = Instant::now() + Duration::from_secs(2);
        let mut finished = false;
        while Instant::now() < deadline && !finished {
            if let Ok(ev) = rx.try_recv() {
                if let AudioEvent::Finished { id, .. } = ev {
                    if id == "test-1" {
                        finished = true;
                    }
                }
            } else {
                std::thread::sleep(Duration::from_millis(10));
            }
        }
        assert!(finished, "missing audio should still finish with error");
        engine.shutdown();
    }

    #[test]
    fn wav_helper_matches_engine_input() {
        let wav = encode_wav_pcm16(&[0.0; 240], 1, 24_000);
        let path = std::env::temp_dir().join(format!("yukino-audio-test-{}.wav", std::process::id()));
        std::fs::write(&path, &wav).unwrap();
        let decoder = open_decoder(path.to_str().unwrap()).unwrap();
        assert_eq!(decoder.sample_rate().get(), 24_000);
        drop(decoder);
        let _ = std::fs::remove_file(&path);
    }
}
