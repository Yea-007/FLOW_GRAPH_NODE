use std::{
    io,
    mem::size_of,
    ptr::{null, null_mut},
};
use windows_sys::Win32::Security::Cryptography::*;

const NONCE: usize = 12;
const TAG: usize = 16;
pub(super) const OVERHEAD: usize = NONCE + TAG;

fn status(code: i32) -> io::Result<()> {
    if code >= 0 {
        Ok(())
    } else {
        Err(io::Error::other(format!(
            "Windows 加密组件错误（{code:#x}）"
        )))
    }
}

pub(super) fn random<const N: usize>() -> io::Result<[u8; N]> {
    let mut out = [0; N];
    status(unsafe {
        BCryptGenRandom(
            null_mut(),
            out.as_mut_ptr(),
            N as u32,
            BCRYPT_USE_SYSTEM_PREFERRED_RNG,
        )
    })?;
    Ok(out)
}

struct Provider(BCRYPT_ALG_HANDLE);

impl Drop for Provider {
    fn drop(&mut self) {
        unsafe {
            BCryptCloseAlgorithmProvider(self.0, 0);
        }
    }
}

pub(super) struct Cipher {
    key: BCRYPT_KEY_HANDLE,
    _provider: Provider,
}

impl Drop for Cipher {
    fn drop(&mut self) {
        unsafe {
            BCryptDestroyKey(self.key);
        }
    }
}

impl Cipher {
    pub(super) fn new(secret: &[u8; 32]) -> io::Result<Self> {
        let mut handle = null_mut();
        status(unsafe {
            BCryptOpenAlgorithmProvider(&mut handle, BCRYPT_AES_ALGORITHM, null(), 0)
        })?;
        let provider = Provider(handle);
        status(unsafe {
            BCryptSetProperty(
                handle,
                BCRYPT_CHAINING_MODE,
                BCRYPT_CHAIN_MODE_GCM.cast(),
                (("ChainingModeGCM".len() + 1) * 2) as u32,
                0,
            )
        })?;
        let mut key = null_mut();
        status(unsafe {
            BCryptGenerateSymmetricKey(
                handle,
                &mut key,
                null_mut(),
                0,
                secret.as_ptr(),
                secret.len() as u32,
                0,
            )
        })?;
        Ok(Self {
            key,
            _provider: provider,
        })
    }

    fn run(
        &self,
        operation: unsafe extern "system" fn(
            BCRYPT_KEY_HANDLE,
            *const u8,
            u32,
            *const std::ffi::c_void,
            *mut u8,
            u32,
            *mut u8,
            u32,
            *mut u32,
            u32,
        ) -> i32,
        input: &[u8],
        nonce: &mut [u8; NONCE],
        tag: &mut [u8; TAG],
        aad: &mut [u8],
    ) -> io::Result<Vec<u8>> {
        let params = BCRYPT_AUTHENTICATED_CIPHER_MODE_INFO {
            cbSize: size_of::<BCRYPT_AUTHENTICATED_CIPHER_MODE_INFO>() as u32,
            dwInfoVersion: BCRYPT_AUTHENTICATED_CIPHER_MODE_INFO_VERSION,
            pbNonce: nonce.as_mut_ptr(),
            cbNonce: NONCE as u32,
            pbAuthData: aad.as_mut_ptr(),
            cbAuthData: aad.len() as u32,
            pbTag: tag.as_mut_ptr(),
            cbTag: TAG as u32,
            ..Default::default()
        };
        let mut output = vec![0; input.len()];
        let mut written = 0;
        status(unsafe {
            operation(
                self.key,
                input.as_ptr(),
                input.len() as u32,
                (&params as *const BCRYPT_AUTHENTICATED_CIPHER_MODE_INFO).cast(),
                null_mut(),
                0,
                output.as_mut_ptr(),
                output.len() as u32,
                &mut written,
                0,
            )
        })?;
        output.truncate(written as usize);
        Ok(output)
    }

    pub(super) fn seal(&self, data: &[u8], mut aad: [u8; 25]) -> io::Result<Vec<u8>> {
        let mut nonce = random()?;
        let mut tag = [0; TAG];
        let cipher = self.run(BCryptEncrypt, data, &mut nonce, &mut tag, &mut aad)?;
        let mut output = Vec::with_capacity(data.len() + OVERHEAD);
        output.extend_from_slice(&nonce);
        output.extend_from_slice(&cipher);
        output.extend_from_slice(&tag);
        Ok(output)
    }

    pub(super) fn open(&self, data: &[u8], mut aad: [u8; 25]) -> io::Result<Vec<u8>> {
        if data.len() <= OVERHEAD {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "同步数据为空"));
        }
        let mut nonce = [0; NONCE];
        nonce.copy_from_slice(&data[..NONCE]);
        let tag_offset = data.len() - TAG;
        let mut tag = [0; TAG];
        tag.copy_from_slice(&data[tag_offset..]);
        self.run(
            BCryptDecrypt,
            &data[NONCE..tag_offset],
            &mut nonce,
            &mut tag,
            &mut aad,
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn authenticated_frames_bind_the_challenge_and_direction() {
        let cipher = Cipher::new(&[41; 32]).unwrap();
        let data = "花笺同步".as_bytes();
        let mut aad = [9; 25];
        let sealed = cipher.seal(data, aad).unwrap();
        assert_eq!(cipher.open(&sealed, aad).unwrap(), data);
        aad[24] = 2;
        assert!(cipher.open(&sealed, aad).is_err());
        assert!(Cipher::new(&[42; 32])
            .unwrap()
            .open(&sealed, [9; 25])
            .is_err());
    }
}
