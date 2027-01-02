use crate::data::dpapi;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum SettingsError {
    #[error("settings I/O error: {0}")]
    Io(String),
    #[error("settings format error: {0}")]
    Format(String),
    #[error("settings encryption error: {0}")]
    Crypto(String),
    #[error("invalid setting: {0}")]
    Invalid(String),
}

impl From<dpapi::DpapiError> for SettingsError {
    fn from(value: dpapi::DpapiError) -> Self {
        SettingsError::Crypto(value.to_string())
    }
}

/// Settings JSON contract shared with the legacy .NET app. Field names are
/// PascalCase on disk; `extra` preserves unknown/future fields losslessly.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase", default)]
pub struct AppSettings {
    // ---- legacy fields (must stay byte-for-byte compatible) ----
    pub api_key: String,
    pub base_url: String,
    pub model: String,
    pub temperature: f64,
    pub max_tokens: i64,
    pub context_messages: i64,
    pub enable_streaming: bool,
    pub language: String,
    pub translator_mode: bool,
    pub enable_voice: bool,
    pub voice_base_url: String,
    pub voice_python_path: String,
    pub voice_server_dir: String,
    pub pet_form_id: String,
    pub auto_switch_form: bool,

    // ---- v2 extensions (all have defaults, unknown fields preserved) ----
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pet_left: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pet_top: Option<i32>,
    pub pet_scale: f64,
    pub fullscreen_policy: String,
    pub click_through: bool,
    pub bilingual_bubble: bool,
    pub show_furigana: bool,
    pub tts_provider: String,
    pub auto_start: bool,
    pub enable_ambient_context: bool,
    pub pet_docked_edge: String,
    pub renderer_mode: String,
    pub live2d_model_path: String,
    pub vrm_model_path: String,
    pub voice_volume: f64,

    #[serde(flatten)]
    pub extra: BTreeMap<String, Value>,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            api_key: String::new(),
            base_url: "https://openrouter.ai/api/v1".into(),
            model: "baidu/ernie-5.5-flash-preview:free".into(),
            temperature: 0.3,
            max_tokens: 256,
            context_messages: 20,
            enable_streaming: true,
            language: "ja".into(),
            translator_mode: true,
            enable_voice: true,
            voice_base_url: "http://127.0.0.1:9880".into(),
            voice_python_path: String::new(),
            voice_server_dir: String::new(),
            pet_form_id: "default".into(),
            auto_switch_form: true,
            pet_left: None,
            pet_top: None,
            pet_scale: 1.0,
            fullscreen_policy: "hide".into(),
            click_through: false,
            bilingual_bubble: false,
            show_furigana: true,
            tts_provider: "auto".into(),
            auto_start: false,
            enable_ambient_context: false,
            pet_docked_edge: String::new(),
            renderer_mode: "sprite".into(),
            live2d_model_path: String::new(),
            vrm_model_path: String::new(),
            voice_volume: 0.78,
            extra: BTreeMap::new(),
        }
    }
}

impl AppSettings {
    /// Legacy `AppSettings.IsApiKeyTextValid`: printable ASCII only.
    pub fn is_api_key_valid(&self) -> bool {
        is_api_key_text_valid(&self.api_key)
    }

    /// Clamp / repair out-of-range values without dropping unknown fields.
    pub fn normalized(mut self) -> Self {
        if !self.temperature.is_finite() {
            self.temperature = 0.3;
        }
        self.temperature = self.temperature.clamp(0.0, 2.0);
        self.max_tokens = self.max_tokens.clamp(1, 8192);
        self.context_messages = self.context_messages.clamp(1, 200);
        self.pet_scale = if self.pet_scale.is_finite() {
            self.pet_scale.clamp(0.75, 2.0)
        } else {
            1.0
        };
        self.voice_volume = if self.voice_volume.is_finite() {
            self.voice_volume.clamp(0.0, 1.0)
        } else {
            0.78
        };
        if self.base_url.trim().is_empty() {
            self.base_url = "https://openrouter.ai/api/v1".into();
        }
        if self.model.trim().is_empty() {
            self.model = "baidu/ernie-5.5-flash-preview:free".into();
        }
        if self.language.trim().is_empty() {
            self.language = "ja".into();
        }
        if self.pet_form_id.trim().is_empty() {
            self.pet_form_id = "default".into();
        }
        if !matches!(self.fullscreen_policy.as_str(), "hide" | "clickthrough" | "off") {
            self.fullscreen_policy = "hide".into();
        }
        if !matches!(self.tts_provider.as_str(), "auto" | "edge" | "sovits") {
            self.tts_provider = "auto".into();
        }
        if !matches!(self.renderer_mode.as_str(), "sprite" | "live2d" | "vrm") {
            self.renderer_mode = "sprite".into();
        }
        if !matches!(self.pet_docked_edge.as_str(), "" | "left" | "right") {
            self.pet_docked_edge.clear();
        }
        self
    }

    /// True when a field other than the two form fields changed. Used only for
    /// diagnostics; never logs values.
    pub fn redacted_summary(&self) -> String {
        format!(
            "settings[base_url_set={}, model_set={}, api_key_set={}, voice={}, provider={}, form={}, auto_switch={}, scale={:.2}]",
            !self.base_url.is_empty(),
            !self.model.is_empty(),
            !self.api_key.is_empty(),
            self.enable_voice,
            self.tts_provider,
            self.pet_form_id,
            self.auto_switch_form,
            self.pet_scale
        )
    }
}

pub fn is_api_key_text_valid(key: &str) -> bool {
    !key.trim().is_empty() && key.chars().all(|c| (' '..='~').contains(&c))
}

/// Load settings from `path`. Missing file -> defaults. Corrupt/unreadable ->
/// defaults plus a warning (never panic, never log file contents).
pub fn read_settings_file(path: &Path) -> Result<AppSettings, SettingsError> {
    if !path.exists() {
        return Ok(AppSettings::default());
    }
    let encrypted = fs::read(path).map_err(|e| SettingsError::Io(e.to_string()))?;
    if encrypted.is_empty() {
        return Ok(AppSettings::default());
    }
    let plain = dpapi::unprotect(&encrypted)?;
    let text = String::from_utf8(plain)
        .map_err(|_| SettingsError::Format("settings payload is not UTF-8".into()))?;
    let settings: AppSettings = serde_json::from_str(&text)
        .map_err(|e| SettingsError::Format(format!("invalid settings JSON: {e}")))?;
    Ok(settings.normalized())
}

/// Encrypt + write settings atomically (same-directory temp file + rename).
pub fn write_settings_file(path: &Path, settings: &AppSettings) -> Result<(), SettingsError> {
    let json = serde_json::to_vec_pretty(settings)
        .map_err(|e| SettingsError::Format(e.to_string()))?;
    let encrypted = dpapi::protect(&json)?;
    let dir = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."));
    fs::create_dir_all(&dir).map_err(|e| SettingsError::Io(e.to_string()))?;
    let tmp_name = format!(
        "settings-{}-{}.tmp",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0)
    );
    let tmp_path = dir.join(tmp_name);
    let result = (|| -> Result<(), SettingsError> {
        let mut file = fs::File::create(&tmp_path).map_err(|e| SettingsError::Io(e.to_string()))?;
        file.write_all(&encrypted)
            .map_err(|e| SettingsError::Io(e.to_string()))?;
        file.sync_all().map_err(|e| SettingsError::Io(e.to_string()))?;
        drop(file);
        fs::rename(&tmp_path, path).map_err(|e| SettingsError::Io(e.to_string()))?;
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&tmp_path);
    }
    result
}

/// Merge a partial PascalCase patch into settings. `None` / null patch values
/// keep the existing value; an empty ApiKey patch never clears the key.
/// Unknown keys are preserved in `extra`.
pub fn apply_settings_patch(current: &AppSettings, patch: &Value) -> Result<AppSettings, SettingsError> {
    let object = patch
        .as_object()
        .ok_or_else(|| SettingsError::Invalid("patch must be a JSON object".into()))?;
    let mut base = serde_json::to_value(current).map_err(|e| SettingsError::Format(e.to_string()))?;
    let map = base
        .as_object_mut()
        .ok_or_else(|| SettingsError::Format("settings did not serialize to object".into()))?;

    let clear_key = object
        .get("__clearApiKey")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    if clear_key {
        map.insert("ApiKey".into(), Value::String(String::new()));
    }
    for (key, value) in object {
        if key == "__clearApiKey" || value.is_null() {
            continue;
        }
        if key == "ApiKey" {
            let Some(text) = value.as_str() else {
                return Err(SettingsError::Invalid("ApiKey must be a string".into()));
            };
            // Saving an unrelated form with a blank key field must not erase
            // the stored key. Clearing is explicit via `__clearApiKey`.
            if text.is_empty() {
                continue;
            }
            if !is_api_key_text_valid(text) {
                return Err(SettingsError::Invalid(
                    "API Key 含有中文、全角字符或空白，请切换英文输入法后重新粘贴。".into(),
                ));
            }
        }
        map.insert(key.clone(), value.clone());
    }
    let merged: AppSettings = serde_json::from_value(base)
        .map_err(|e| SettingsError::Invalid(format!("invalid settings patch: {e}")))?;
    let merged = merged.normalized();
    if !merged.api_key.is_empty() && !merged.is_api_key_valid() {
        return Err(SettingsError::Invalid(
            "API Key 含有不可打印字符，请重新输入。".into(),
        ));
    }
    Ok(merged)
}

/// Thread-safe settings store with a write-through cache.
pub struct SettingsStore {
    path: PathBuf,
    inner: Mutex<AppSettings>,
}

impl SettingsStore {
    /// Load from disk; on decrypt/parse failure fall back to defaults so the
    /// pet always starts. The error is returned via `try_new` for diagnostics.
    pub fn new(path: PathBuf) -> Self {
        match read_settings_file(&path) {
            Ok(settings) => Self {
                path,
                inner: Mutex::new(settings),
            },
            Err(err) => {
                eprintln!("[settings] falling back to defaults: {err}");
                Self {
                    path,
                    inner: Mutex::new(AppSettings::default()),
                }
            }
        }
    }

    pub fn try_new(path: PathBuf) -> Result<Self, SettingsError> {
        let settings = read_settings_file(&path)?;
        Ok(Self {
            path,
            inner: Mutex::new(settings),
        })
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn load(&self) -> AppSettings {
        self.inner.lock().unwrap_or_else(|p| p.into_inner()).clone()
    }

    /// Re-read the file from disk (e.g. after the legacy app wrote it).
    pub fn reload(&self) -> Result<AppSettings, SettingsError> {
        let mut guard = self.inner.lock().unwrap_or_else(|p| p.into_inner());
        let fresh = read_settings_file(&self.path)?;
        *guard = fresh.clone();
        Ok(fresh)
    }

    pub fn save(&self, settings: AppSettings) -> Result<AppSettings, SettingsError> {
        let settings = settings.normalized();
        if !settings.api_key.is_empty() && !settings.is_api_key_valid() {
            return Err(SettingsError::Invalid(
                "API Key 含有不可打印字符，请重新输入。".into(),
            ));
        }
        let mut guard = self.inner.lock().unwrap_or_else(|p| p.into_inner());
        write_settings_file(&self.path, &settings)?;
        *guard = settings.clone();
        Ok(settings)
    }

    /// Atomically apply a partial patch. Fields not present in the patch —
    /// notably `PetFormId` and `AutoSwitchForm` — are guaranteed to survive.
    pub fn patch(&self, patch: &Value) -> Result<AppSettings, SettingsError> {
        let mut guard = self.inner.lock().unwrap_or_else(|p| p.into_inner());
        let merged = apply_settings_patch(&guard, patch)?;
        write_settings_file(&self.path, &merged)?;
        *guard = merged.clone();
        Ok(merged)
    }

    pub fn update<F>(&self, mutate: F) -> Result<AppSettings, SettingsError>
    where
        F: FnOnce(&mut AppSettings),
    {
        let mut guard = self.inner.lock().unwrap_or_else(|p| p.into_inner());
        let mut next = guard.clone();
        mutate(&mut next);
        let next = next.normalized();
        if !next.api_key.is_empty() && !next.is_api_key_valid() {
            return Err(SettingsError::Invalid(
                "API Key 含有不可打印字符，请重新输入。".into(),
            ));
        }
        write_settings_file(&self.path, &next)?;
        *guard = next.clone();
        Ok(next)
    }

    /// Persist only the form selection without touching any other field.
    pub fn set_form_selection(&self, form_id: &str, auto_switch: Option<bool>) -> Result<AppSettings, SettingsError> {
        self.update(|s| {
            if !form_id.trim().is_empty() {
                s.pet_form_id = form_id.trim().to_string();
            }
            if let Some(auto) = auto_switch {
                s.auto_switch_form = auto;
            }
        })
    }

    pub fn set_pet_position(&self, left: i32, top: i32) -> Result<AppSettings, SettingsError> {
        self.update(|s| {
            s.pet_left = Some(left);
            s.pet_top = Some(top);
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::atomic::{AtomicU64, Ordering};

    static COUNTER: AtomicU64 = AtomicU64::new(0);

    fn temp_dir(tag: &str) -> PathBuf {
        let n = COUNTER.fetch_add(1, Ordering::SeqCst);
        let dir = std::env::temp_dir().join(format!(
            "yukino-v2-settings-{}-{}-{}",
            tag,
            std::process::id(),
            n
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn defaults_match_legacy_contract() {
        let s = AppSettings::default();
        assert_eq!(s.base_url, "https://openrouter.ai/api/v1");
        assert_eq!(s.model, "baidu/ernie-5.5-flash-preview:free");
        assert!((s.temperature - 0.3).abs() < 1e-9);
        assert_eq!(s.max_tokens, 256);
        assert_eq!(s.context_messages, 20);
        assert!(s.enable_streaming);
        assert_eq!(s.language, "ja");
        assert!(s.translator_mode);
        assert!(s.enable_voice);
        assert_eq!(s.voice_base_url, "http://127.0.0.1:9880");
        assert_eq!(s.pet_form_id, "default");
        assert!(s.auto_switch_form);
        assert_eq!(s.pet_scale, 1.0);
        assert_eq!(s.tts_provider, "auto");
        assert_eq!(s.fullscreen_policy, "hide");
    }

    #[test]
    fn legacy_json_roundtrips_and_keeps_unknown_fields() {
        let legacy = r#"{
            "ApiKey": "sk-or-v1-legacy",
            "BaseUrl": "https://openrouter.ai/api/v1",
            "Model": "baidu/ernie-5.5-flash-preview:free",
            "Temperature": 0.3,
            "MaxTokens": 256,
            "ContextMessages": 20,
            "EnableStreaming": true,
            "Language": "ja",
            "TranslatorMode": true,
            "EnableVoice": true,
            "VoiceBaseUrl": "http://127.0.0.1:9880",
            "VoicePythonPath": "",
            "VoiceServerDir": "",
            "PetFormId": "beret_date",
            "AutoSwitchForm": false,
            "FutureFieldFromNewerLegacy": { "nested": [1, 2, 3] }
        }"#;
        let s: AppSettings = serde_json::from_str(legacy).unwrap();
        assert_eq!(s.api_key, "sk-or-v1-legacy");
        assert_eq!(s.pet_form_id, "beret_date");
        assert!(!s.auto_switch_form);
        assert_eq!(s.pet_scale, 1.0, "new fields get defaults when absent");
        let value = serde_json::to_value(&s).unwrap();
        assert_eq!(value["FutureFieldFromNewerLegacy"]["nested"][2], 3);
        assert_eq!(value["PetFormId"], "beret_date");
        assert_eq!(value["AutoSwitchForm"], false);
        assert_eq!(value["ApiKey"], "sk-or-v1-legacy");
    }

    #[test]
    fn patch_preserves_pet_form_and_auto_switch() {
        let dir = temp_dir("patch");
        let path = dir.join("settings.dat");
        let store = SettingsStore::new(path.clone());
        store
            .save(AppSettings {
                api_key: "sk-or-v1-keep-me".into(),
                pet_form_id: "twintail_dress".into(),
                auto_switch_form: false,
                ..AppSettings::default()
            })
            .unwrap();

        // Simulates the old SettingsViewModel bug scenario: saving unrelated
        // fields without touching form fields.
        let patched = store
            .patch(&json!({ "Model": "changed-model", "Temperature": 0.7, "MaxTokens": 512 }))
            .unwrap();
        assert_eq!(patched.model, "changed-model");
        assert_eq!(patched.pet_form_id, "twintail_dress");
        assert!(!patched.auto_switch_form);
        assert_eq!(patched.api_key, "sk-or-v1-keep-me");
        let reloaded = read_settings_file(&path).unwrap();
        assert_eq!(reloaded.pet_form_id, "twintail_dress");
        assert!(!reloaded.auto_switch_form);
        assert_eq!(reloaded.api_key, "sk-or-v1-keep-me");
        assert_eq!(reloaded.model, "changed-model");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn blank_api_key_patch_never_clears_and_clear_is_explicit() {
        let dir = temp_dir("apikey");
        let store = SettingsStore::new(dir.join("settings.dat"));
        store
            .save(AppSettings {
                api_key: "sk-or-v1-secret".into(),
                ..AppSettings::default()
            })
            .unwrap();
        let kept = store.patch(&json!({ "ApiKey": "", "Model": "m2" })).unwrap();
        assert_eq!(kept.api_key, "sk-or-v1-secret");
        let cleared = store.patch(&json!({ "__clearApiKey": true })).unwrap();
        assert_eq!(cleared.api_key, "");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn non_ascii_api_key_is_rejected_without_writing() {
        let dir = temp_dir("badkey");
        let path = dir.join("settings.dat");
        let store = SettingsStore::new(path.clone());
        store
            .save(AppSettings {
                api_key: "sk-or-v1-good".into(),
                model: "before".into(),
                ..AppSettings::default()
            })
            .unwrap();
        let err = store
            .patch(&json!({ "ApiKey": "保存设置", "Model": "after" }))
            .unwrap_err();
        assert!(matches!(err, SettingsError::Invalid(_)));
        let on_disk = read_settings_file(&path).unwrap();
        assert_eq!(on_disk.api_key, "sk-or-v1-good");
        assert_eq!(on_disk.model, "before");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn disk_file_is_dpapi_encrypted_and_atomic_no_tmp_left() {
        let dir = temp_dir("atomic");
        let path = dir.join("settings.dat");
        let store = SettingsStore::new(path.clone());
        store
            .save(AppSettings {
                api_key: "sk-or-v1-plaintext-marker".into(),
                ..AppSettings::default()
            })
            .unwrap();
        let raw = fs::read(&path).unwrap();
        assert!(!raw.windows(12).any(|w| w == b"plaintext-ma"));
        let leftovers: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().ends_with(".tmp"))
            .collect();
        assert!(leftovers.is_empty(), "temp files must be renamed/deleted");
        assert_eq!(read_settings_file(&path).unwrap().api_key, "sk-or-v1-plaintext-marker");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn form_selection_and_position_updates_keep_other_fields() {
        let dir = temp_dir("form");
        let path = dir.join("settings.dat");
        let store = SettingsStore::new(path.clone());
        store
            .save(AppSettings {
                api_key: "sk-or-v1-abc".into(),
                model: "m".into(),
                ..AppSettings::default()
            })
            .unwrap();
        let s = store.set_form_selection("apron", Some(false)).unwrap();
        assert_eq!(s.pet_form_id, "apron");
        assert!(!s.auto_switch_form);
        assert_eq!(s.api_key, "sk-or-v1-abc");
        let s = store.set_pet_position(1200, 640).unwrap();
        assert_eq!(s.pet_left, Some(1200));
        assert_eq!(s.pet_top, Some(640));
        assert_eq!(s.pet_form_id, "apron");
        assert!(!s.auto_switch_form);
        let s = store.patch(&json!({ "PetScale": 5.0 })).unwrap();
        assert_eq!(s.pet_scale, 2.0, "out-of-range scale is clamped");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn missing_or_corrupt_file_falls_back_to_defaults() {
        let dir = temp_dir("corrupt");
        let missing = dir.join("missing.dat");
        assert_eq!(read_settings_file(&missing).unwrap().pet_form_id, "default");
        let corrupt = dir.join("corrupt.dat");
        fs::write(&corrupt, b"definitely not dpapi").unwrap();
        let store = SettingsStore::new(corrupt);
        assert_eq!(store.load().model, "baidu/ernie-5.5-flash-preview:free");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn reads_real_legacy_settings_if_present() {
        // Read-only smoke test against the machine's actual legacy file. Skipped
        // on machines without one; never writes or prints secrets.
        let real = crate::data::paths::settings_path();
        if !real.is_file() {
            return;
        }
        let store = SettingsStore::try_new(real).expect("legacy DPAPI settings must decrypt");
        let s = store.load();
        assert!(!s.pet_form_id.is_empty());
        assert!(s.base_url.starts_with("http"));
        assert!(s.api_key.is_empty() || s.is_api_key_valid());
        assert!(s.max_tokens > 0);
    }

    #[test]
    fn writes_copy_of_real_legacy_settings_without_losing_fields() {
        // Copies the real DPAPI file into a temp dir, writes through our
        // encryptor and verifies legacy fields survive; the original is never
        // modified and no secret is printed.
        let real = crate::data::paths::settings_path();
        if !real.is_file() {
            return;
        }
        let dir = temp_dir("realcopy");
        let copy = dir.join("settings.dat");
        fs::copy(&real, &copy).unwrap();
        let store = SettingsStore::try_new(copy.clone()).expect("legacy copy decrypts");
        let before = store.load();
        let after = store
            .patch(&json!({ "Model": before.model, "Temperature": before.temperature }))
            .expect("atomic DPAPI save on legacy copy");
        assert_eq!(after.pet_form_id, before.pet_form_id);
        assert_eq!(after.auto_switch_form, before.auto_switch_form);
        assert_eq!(after.api_key, before.api_key);
        assert_eq!(after.base_url, before.base_url);
        let reread = read_settings_file(&copy).unwrap();
        assert_eq!(reread.pet_form_id, before.pet_form_id);
        assert_eq!(reread.auto_switch_form, before.auto_switch_form);
        assert_eq!(reread.api_key, before.api_key);
        // Original file remains readable and unchanged in its form fields.
        let real_now = read_settings_file(&real).unwrap();
        assert_eq!(real_now.pet_form_id, before.pet_form_id);
        let _ = fs::remove_dir_all(&dir);
    }
}
