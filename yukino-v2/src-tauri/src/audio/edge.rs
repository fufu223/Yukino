//! Edge-TTS (ja-JP-NanamiNeural) fallback engine via msedge-tts 0.4
//! (Sec-MS-GEC v2 token, 24kHz 48kbps mono MP3). Works without local Python or
//! GPT-SoVITS, so every user hears Japanese voice out of the box.

use msedge_tts::tts::{client::tokio_runtime::connect_async, SpeechConfig};
use std::time::Duration;

pub const EDGE_VOICE: &str = "ja-JP-NanamiNeural";
pub const EDGE_AUDIO_FORMAT: &str = "audio-24khz-48kbitrate-mono-mp3";
const EDGE_TIMEOUT_SECS: u64 = 20;

pub fn edge_config() -> SpeechConfig {
    SpeechConfig {
        voice_name: EDGE_VOICE.to_string(),
        audio_format: EDGE_AUDIO_FORMAT.to_string(),
        pitch: 0,
        rate: 0,
        volume: 0,
    }
}

/// Synthesize Japanese text to MP3 bytes. Errors are sanitized (no request
/// bodies or headers are ever included).
pub async fn synthesize_edge(text: &str) -> Result<Vec<u8>, String> {
    let text = text.trim();
    if text.is_empty() {
        return Err("empty text".into());
    }
    let config = edge_config();
    let fut = async {
        let mut client = connect_async()
            .await
            .map_err(|e| format!("Edge-TTS 连接失败: {e}"))?;
        let audio = client
            .synthesize(text, &config)
            .await
            .map_err(|e| format!("Edge-TTS 合成失败: {e}"))?;
        if audio.audio_bytes.len() < 256 {
            return Err("Edge-TTS 返回音频为空".to_string());
        }
        Ok(audio.audio_bytes)
    };
    match tokio::time::timeout(Duration::from_secs(EDGE_TIMEOUT_SECS), fut).await {
        Ok(result) => result,
        Err(_) => Err("Edge-TTS 合成超时".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn edge_config_targets_nanami_mp3() {
        let cfg = edge_config();
        assert_eq!(cfg.voice_name, "ja-JP-NanamiNeural");
        assert_eq!(cfg.audio_format, "audio-24khz-48kbitrate-mono-mp3");
        assert_eq!(cfg.rate, 0);
    }

    #[tokio::test]
    async fn empty_text_is_rejected_locally() {
        assert!(synthesize_edge("   ").await.is_err());
    }

    /// Live network probe; run manually with `cargo test -- --ignored`.
    #[tokio::test]
    #[ignore = "requires network access to Edge Read Aloud"]
    async fn live_edge_synthesis_produces_mp3() {
        let bytes = synthesize_edge("こんにちは、雪乃です。").await.expect("edge tts");
        assert!(bytes.len() > 2000, "too small: {}", bytes.len());
        // MP3 frame sync or ID3 header.
        assert!(bytes[0] == 0xFF || &bytes[0..3] == b"ID3", "unexpected header {:?}", &bytes[0..4]);
    }
}
