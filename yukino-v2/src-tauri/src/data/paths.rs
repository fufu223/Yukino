use std::path::PathBuf;

/// Root data directory shared with the legacy WPF app:
/// `%LOCALAPPDATA%\YukinoAI`. Tests / portable runs may override it with
/// `YUKINO_V2_DATA_DIR`.
pub fn data_dir() -> PathBuf {
    if let Some(dir) = std::env::var_os("YUKINO_V2_DATA_DIR") {
        if !dir.is_empty() {
            return PathBuf::from(dir);
        }
    }
    let base = std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    base.join("YukinoAI")
}

pub fn db_path() -> PathBuf {
    data_dir().join("yukino.db")
}

pub fn settings_path() -> PathBuf {
    data_dir().join("settings.dat")
}

pub fn form_voice_cache_dir() -> PathBuf {
    data_dir().join("FormVoiceCache")
}

pub fn tts_cache_dir() -> PathBuf {
    data_dir().join("TtsCache")
}

/// Locate the bundled resources directory (voice WAVs, prompts). Works in
/// `tauri dev` (CARGO_MANIFEST_DIR/resources), in an installed bundle
/// (next to the exe or in Tauri's resource dir) and via explicit override.
pub fn resources_dir() -> PathBuf {
    if let Some(dir) = std::env::var_os("YUKINO_V2_RESOURCES") {
        if !dir.is_empty() {
            return PathBuf::from(dir);
        }
    }
    let mut candidates = Vec::new();
    if cfg!(debug_assertions) {
        candidates.push(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources"));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(exe_dir) = exe.parent() {
            candidates.push(exe_dir.join("resources"));
            candidates.push(exe_dir.to_path_buf());
            if let Some(parent) = exe_dir.parent() {
                candidates.push(parent.join("resources"));
                candidates.push(parent.join("Resources"));
            }
        }
    }
    candidates.push(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources"));
    for dir in &candidates {
        if dir.join("prompts").join("character_profile.md").is_file()
            || dir.join("voice").is_dir()
        {
            return dir.clone();
        }
    }
    candidates
        .into_iter()
        .next()
        .unwrap_or_else(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources"))
}

pub fn prompts_dir() -> PathBuf {
    resources_dir().join("prompts")
}

pub fn voice_dir() -> PathBuf {
    resources_dir().join("voice")
}
