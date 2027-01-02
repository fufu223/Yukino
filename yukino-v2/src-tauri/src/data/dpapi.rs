//! Windows DPAPI helpers, byte-compatible with .NET
//! `ProtectedData.Protect(data, null, DataProtectionScope.CurrentUser)`.
//! No optional entropy is used, matching the legacy SettingsService.

use thiserror::Error;
use windows::Win32::Foundation::{LocalFree, HLOCAL};
use windows::Win32::Security::Cryptography::{
    CryptProtectData, CryptUnprotectData, CRYPT_INTEGER_BLOB,
};

#[derive(Debug, Error)]
pub enum DpapiError {
    #[error("DPAPI encryption failed: {0}")]
    Protect(String),
    #[error("DPAPI decryption failed: {0}")]
    Unprotect(String),
}

fn blob_from_slice(data: &[u8]) -> CRYPT_INTEGER_BLOB {
    CRYPT_INTEGER_BLOB {
        cbData: data.len() as u32,
        pbData: data.as_ptr() as *mut u8,
    }
}

unsafe fn take_blob(blob: CRYPT_INTEGER_BLOB) -> Vec<u8> {
    if blob.pbData.is_null() || blob.cbData == 0 {
        return Vec::new();
    }
    let bytes = std::slice::from_raw_parts(blob.pbData, blob.cbData as usize).to_vec();
    let _ = LocalFree(Some(HLOCAL(blob.pbData as *mut core::ffi::c_void)));
    bytes
}

/// Encrypt bytes for the current Windows user (no entropy).
pub fn protect(plain: &[u8]) -> Result<Vec<u8>, DpapiError> {
    if plain.is_empty() {
        return Ok(Vec::new());
    }
    let input = blob_from_slice(plain);
    let mut output = CRYPT_INTEGER_BLOB::default();
    unsafe {
        CryptProtectData(
            &input,
            None,
            None,
            None,
            None,
            0,
            &mut output,
        )
        .map_err(|e| DpapiError::Protect(e.message()))?;
        let out = take_blob(output);
        if out.is_empty() {
            return Err(DpapiError::Protect("empty ciphertext".into()));
        }
        Ok(out)
    }
}

/// Decrypt bytes protected for the current Windows user (no entropy).
pub fn unprotect(cipher: &[u8]) -> Result<Vec<u8>, DpapiError> {
    if cipher.is_empty() {
        return Err(DpapiError::Unprotect("empty ciphertext".into()));
    }
    let input = blob_from_slice(cipher);
    let mut output = CRYPT_INTEGER_BLOB::default();
    unsafe {
        CryptUnprotectData(
            &input,
            None,
            None,
            None,
            None,
            0,
            &mut output,
        )
        .map_err(|e| DpapiError::Unprotect(e.message()))?;
        Ok(take_blob(output))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dpapi_roundtrip_uses_current_user_and_hides_plaintext() {
        let secret = br#"{"ApiKey":"synthetic-dpapi-test-key","Note":"\xe9\x9b\xaa\xe4\xb9\x83"}"#;
        let encrypted = protect(secret).expect("CryptProtectData should succeed for current user");
        assert_ne!(encrypted, secret, "ciphertext must differ from plaintext");
        assert!(
            !encrypted.windows(10).any(|w| w == b"synthetic-"),
            "plaintext marker leaked into ciphertext"
        );
        let decrypted = unprotect(&encrypted).expect("CryptUnprotectData should succeed");
        assert_eq!(decrypted, secret);
    }

    #[test]
    fn dpapi_rejects_tampered_ciphertext() {
        let encrypted = protect(b"hello yukino").unwrap();
        let mut tampered = encrypted.clone();
        let last = tampered.len() - 1;
        tampered[last] ^= 0x5a;
        assert!(unprotect(&tampered).is_err());
        assert!(unprotect(&[]).is_err());
        assert!(unprotect(b"not a dpapi blob").is_err());
    }

    #[test]
    fn dpapi_empty_plaintext_is_empty() {
        assert_eq!(protect(&[]).unwrap(), Vec::<u8>::new());
    }
}
