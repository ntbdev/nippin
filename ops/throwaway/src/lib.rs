//! The throwaway program (docs/launch-checklist.md, section A.5). Every call ends with the custom error that is the
//! version: 1, or 2 when built with `--features v2`. Nothing is read, nothing is written.
#![no_std]

#[cfg(not(feature = "v2"))]
const VERSION: u64 = 1;
#[cfg(feature = "v2")]
const VERSION: u64 = 2;

/// The loader calls this with the serialized instruction; the return value is the program's result — 0 would be
/// success, any other small number is `ProgramError::Custom(n)`.
#[no_mangle]
pub extern "C" fn entrypoint(_input: *mut u8) -> u64 {
    VERSION
}

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    loop {}
}
