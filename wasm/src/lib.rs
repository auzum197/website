//! Orchard address signatures for the browser.
//!
//! The module has no JavaScript glue. The host calls [`alloc`], writes a request,
//! calls [`call`], reads the response, and calls [`free`] for each buffer.
//!
//! A request is the arguments in order, each as a 4-byte little-endian length and
//! UTF-8 bytes. A response is one status byte, a 4-byte little-endian length, and
//! UTF-8 bytes: the output for status 0, and the error for status 1.

use bip0039::{English, Mnemonic};
use ekdromos_common::{
    address_signature::{
        AddressSigner, ReceiveAuthoritySignature, SpendAuthoritySignature, orchard_receiver,
        verify_receive_authority, verify_spend_authority,
    },
    chain::ChainType,
    keys::{ReceiverSelection, UnifiedKeyStore},
};
use zip32::AccountId;

/// Length in bytes of a length field.
const LENGTH_SIZE: usize = 4;

/// Length in bytes of a response header: the status and the length.
const HEADER_SIZE: usize = 1 + LENGTH_SIZE;

/// Length in bytes of the entropy of a 24-word seed phrase.
const ENTROPY_SIZE: usize = 32;

#[link(wasm_import_module = "env")]
unsafe extern "C" {
    /// Fills `len` bytes at `ptr` with cryptographically secure random bytes.
    fn random_fill(ptr: *mut u8, len: usize);
}

fn fill(dest: &mut [u8]) {
    unsafe { random_fill(dest.as_mut_ptr(), dest.len()) }
}

/// The random source of `getrandom` 0.3 and 0.4.
#[unsafe(no_mangle)]
unsafe extern "Rust" fn __getrandom_v03_custom(
    dest: *mut u8,
    len: usize,
) -> Result<(), getrandom::Error> {
    unsafe { random_fill(dest, len) };
    Ok(())
}

fn fill_02(dest: &mut [u8]) -> Result<(), getrandom02::Error> {
    fill(dest);
    Ok(())
}

getrandom02::register_custom_getrandom!(fill_02);

type Output = Result<String, String>;

fn text(error: impl ToString) -> String {
    error.to_string()
}

fn chain_type(chain: &str) -> Result<ChainType, String> {
    ChainType::try_from(chain).map_err(|_| "unknown network".into())
}

fn keys(chain_type: ChainType, phrase: &str) -> Result<UnifiedKeyStore, String> {
    let mnemonic = Mnemonic::<English>::from_phrase(phrase.trim())
        .map_err(|error| format!("seed phrase: {error}"))?;
    UnifiedKeyStore::new_from_mnemonic(chain_type, &mnemonic, AccountId::ZERO).map_err(text)
}

fn signer(chain: &str, phrase: &str, address: &str) -> Result<AddressSigner, String> {
    let chain_type = chain_type(chain)?;
    let address = orchard_receiver(chain_type, address.trim()).map_err(text)?;
    AddressSigner::new(chain_type, &keys(chain_type, phrase)?, address).map_err(text)
}

/// A new 24-word seed phrase.
fn mnemonic() -> Output {
    let mut entropy = [0u8; ENTROPY_SIZE];
    fill(&mut entropy);
    Mnemonic::<English>::from_entropy(entropy)
        .map(Mnemonic::into_phrase)
        .map_err(text)
}

/// The first Orchard-only unified address of account zero.
fn address(chain: &str, phrase: &str) -> Output {
    let chain_type = chain_type(chain)?;
    let address = keys(chain_type, phrase)?
        .generate_unified_address(0, ReceiverSelection::orchard_only())
        .map_err(text)?;
    Ok(address.encode(&chain_type))
}

fn sign_spend(chain: &str, phrase: &str, address: &str, message: &str) -> Output {
    signer(chain, phrase, address)?
        .sign_spend_authority(message.as_bytes(), rand::rng())
        .map(|signature| signature.to_string())
        .map_err(text)
}

fn sign_receive(chain: &str, phrase: &str, address: &str, message: &str) -> Output {
    signer(chain, phrase, address)?
        .sign_receive_authority(message.as_bytes(), rand::rng())
        .map(|signature| signature.to_string())
        .map_err(text)
}

fn verify_spend(chain: &str, address: &str, message: &str, signature: &str) -> Output {
    let chain_type = chain_type(chain)?;
    let address = orchard_receiver(chain_type, address.trim()).map_err(text)?;
    let signature: SpendAuthoritySignature = signature.trim().parse().map_err(text)?;
    verify_spend_authority(chain_type, &address, message.as_bytes(), &signature)
        .map(|()| String::new())
        .map_err(text)
}

fn verify_receive(chain: &str, address: &str, message: &str, signature: &str) -> Output {
    let chain_type = chain_type(chain)?;
    let address = orchard_receiver(chain_type, address.trim()).map_err(text)?;
    let signature: ReceiveAuthoritySignature = signature.trim().parse().map_err(text)?;
    verify_receive_authority(chain_type, &address, message.as_bytes(), &signature)
        .map(|()| String::new())
        .map_err(text)
}

/// Splits a request into its arguments.
fn arguments(mut request: &[u8]) -> Option<Vec<&str>> {
    let mut arguments = Vec::new();
    while !request.is_empty() {
        let (length, rest) = request.split_first_chunk::<LENGTH_SIZE>()?;
        let (argument, rest) = rest.split_at_checked(u32::from_le_bytes(*length) as usize)?;
        arguments.push(core::str::from_utf8(argument).ok()?);
        request = rest;
    }
    Some(arguments)
}

fn dispatch(request: &[u8]) -> Output {
    let arguments = arguments(request).ok_or("malformed request")?;
    match arguments[..] {
        ["mnemonic"] => mnemonic(),
        ["address", chain, phrase] => address(chain, phrase),
        ["sign_spend", chain, phrase, address, message] => {
            sign_spend(chain, phrase, address, message)
        }
        ["sign_receive", chain, phrase, address, message] => {
            sign_receive(chain, phrase, address, message)
        }
        ["verify_spend", chain, address, message, signature] => {
            verify_spend(chain, address, message, signature)
        }
        ["verify_receive", chain, address, message, signature] => {
            verify_receive(chain, address, message, signature)
        }
        _ => Err("unknown operation".into()),
    }
}

/// Allocates `len` bytes for the host.
#[unsafe(no_mangle)]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    Box::into_raw(vec![0u8; len].into_boxed_slice()).cast()
}

/// Frees a buffer from [`alloc`] or [`call`].
///
/// # Safety
///
/// `ptr` and `len` must be those of one such buffer, and the buffer must be live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn free(ptr: *mut u8, len: usize) {
    drop(unsafe { Box::from_raw(core::ptr::slice_from_raw_parts_mut(ptr, len)) });
}

/// Runs the request at `ptr` and returns the response. The host frees both.
///
/// # Safety
///
/// `ptr` must point to `len` readable bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn call(ptr: *const u8, len: usize) -> *mut u8 {
    let request = unsafe { core::slice::from_raw_parts(ptr, len) };
    let (status, body) = match dispatch(request) {
        Ok(output) => (0, output),
        Err(error) => (1, error),
    };
    let mut response = Vec::with_capacity(HEADER_SIZE + body.len());
    response.push(status);
    response.extend_from_slice(&(body.len() as u32).to_le_bytes());
    response.extend_from_slice(body.as_bytes());
    Box::into_raw(response.into_boxed_slice()).cast()
}
