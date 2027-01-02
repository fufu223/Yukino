//! Minimal PCM16 WAV encoder + rodio-based decoder→WAV transcoder. Used to
//! store Edge-TTS MP3 output under the legacy `form_v2_{formId}_{i}.wav` cache
//! naming so the old .NET app can still reuse cached form voices.

/// Encode interleaved f32 samples (-1..1) as 16-bit PCM RIFF/WAVE.
pub fn encode_wav_pcm16(samples: &[f32], channels: u16, sample_rate: u32) -> Vec<u8> {
    let channels = channels.max(1);
    let sample_rate = sample_rate.max(1);
    let data_bytes = samples.len() * 2;
    let byte_rate = sample_rate * channels as u32 * 2;
    let block_align = channels * 2;
    let mut out = Vec::with_capacity(44 + data_bytes);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&((36 + data_bytes) as u32).to_le_bytes());
    out.extend_from_slice(b"WAVE");
    out.extend_from_slice(b"fmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes()); // PCM
    out.extend_from_slice(&channels.to_le_bytes());
    out.extend_from_slice(&sample_rate.to_le_bytes());
    out.extend_from_slice(&byte_rate.to_le_bytes());
    out.extend_from_slice(&block_align.to_le_bytes());
    out.extend_from_slice(&16u16.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&(data_bytes as u32).to_le_bytes());
    for &s in samples {
        let clamped = s.clamp(-1.0, 1.0);
        let v = (clamped * 32767.0).round() as i16;
        out.extend_from_slice(&v.to_le_bytes());
    }
    out
}

/// Decode any rodio-supported audio buffer (MP3/WAV) into f32 samples, then
/// return PCM16 WAV bytes. Uses rodio only (no playback device required).
pub fn transcode_to_wav(bytes: &[u8], hint: Option<&str>) -> Result<Vec<u8>, String> {
    use rodio::Decoder;
    use rodio::Source;
    use std::io::Cursor;
    let len = bytes.len() as u64;
    let mut builder = Decoder::builder()
        .with_data(Cursor::new(bytes.to_vec()))
        .with_byte_len(len)
        .with_seekable(true);
    if let Some(hint) = hint {
        builder = builder.with_hint(hint);
    }
    let decoder = builder.build().map_err(|e| format!("decode failed: {e}"))?;
    let channels = decoder.channels().get();
    let sample_rate = decoder.sample_rate().get();
    let samples: Vec<f32> = decoder.collect();
    if samples.is_empty() {
        return Err("decoded audio is empty".into());
    }
    Ok(encode_wav_pcm16(&samples, channels, sample_rate))
}

#[cfg(test)]
mod tests {
    use super::*;
    use rodio::source::Source;
    use rodio::Decoder;
    use std::io::Cursor;

    #[test]
    fn encodes_valid_riff_header_and_roundtrips_through_rodio() {
        let sr = 24_000u32;
        let samples: Vec<f32> = (0..sr)
            .map(|i| (2.0 * std::f32::consts::PI * 440.0 * i as f32 / sr as f32).sin() * 0.5)
            .collect();
        let wav = encode_wav_pcm16(&samples, 1, sr);
        assert_eq!(&wav[0..4], b"RIFF");
        assert_eq!(&wav[8..12], b"WAVE");
        assert_eq!(wav.len(), 44 + samples.len() * 2);
        let decoder = Decoder::builder()
            .with_data(Cursor::new(wav.clone()))
            .with_byte_len(wav.len() as u64)
            .with_seekable(true)
            .build()
            .unwrap();
        assert_eq!(decoder.channels().get(), 1);
        assert_eq!(decoder.sample_rate().get(), sr);
        let decoded: Vec<f32> = decoder.collect();
        assert_eq!(decoded.len(), samples.len());
        let peak = decoded.iter().fold(0f32, |a, &b| a.max(b.abs()));
        assert!((peak - 0.5).abs() < 0.02, "peak {peak}");
    }

    #[test]
    fn transcode_to_wav_accepts_wav_input() {
        let src = encode_wav_pcm16(&[0.0, 0.25, -0.25, 0.5], 1, 16_000);
        let out = transcode_to_wav(&src, Some("wav")).unwrap();
        assert_eq!(&out[0..4], b"RIFF");
        assert_eq!(out.len(), 44 + 4 * 2);
        let bad = transcode_to_wav(b"not audio at all", Some("mp3"));
        assert!(bad.is_err());
    }

    #[test]
    fn encoding_clamps_out_of_range_samples() {
        let wav = encode_wav_pcm16(&[2.0, -2.0], 1, 8000);
        let v0 = i16::from_le_bytes([wav[44], wav[45]]);
        let v1 = i16::from_le_bytes([wav[46], wav[47]]);
        assert_eq!(v0, 32767);
        assert_eq!(v1, -32767);
    }
}
