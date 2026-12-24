//! The time of day. Kept in one place because a browser has no system clock of its own:
//! the WebAssembly build asks the page for it.

#[cfg(not(target_arch = "wasm32"))]
mod imp {
    use std::time::{SystemTime, UNIX_EPOCH};

    pub fn now_us() -> u64 {
        SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_micros() as u64).unwrap_or(0)
    }

    /// Today's local date as a day number (falls back to UTC).
    pub fn local_today() -> i64 {
        #[cfg(windows)]
        {
            #[repr(C)]
            struct SystemTime {
                year: u16,
                month: u16,
                dow: u16,
                day: u16,
                hour: u16,
                minute: u16,
                second: u16,
                ms: u16,
            }
            #[link(name = "kernel32")]
            extern "system" {
                fn GetLocalTime(t: *mut SystemTime);
            }
            let mut t = SystemTime { year: 0, month: 0, dow: 0, day: 0, hour: 0, minute: 0, second: 0, ms: 0 };
            unsafe { GetLocalTime(&mut t) };
            if t.year > 0 {
                return crate::calendar::days_from_civil(t.year as i64, t.month as i64, t.day as i64);
            }
        }
        #[cfg(unix)]
        {
            #[repr(C)]
            struct Tm {
                sec: i32,
                min: i32,
                hour: i32,
                mday: i32,
                mon: i32,
                year: i32,
                wday: i32,
                yday: i32,
                isdst: i32,
                gmtoff: std::ffi::c_long,
                zone: *const std::ffi::c_char,
            }
            extern "C" {
                fn time(t: *mut i64) -> i64;
                fn localtime_r(t: *const i64, out: *mut Tm) -> *mut Tm;
            }
            let mut tm = Tm { sec: 0, min: 0, hour: 0, mday: 0, mon: 0, year: 0, wday: 0, yday: 0, isdst: 0, gmtoff: 0, zone: std::ptr::null() };
            let now = unsafe { time(std::ptr::null_mut()) };
            if !unsafe { localtime_r(&now, &mut tm) }.is_null() {
                return crate::calendar::days_from_civil(tm.year as i64 + 1900, tm.mon as i64 + 1, tm.mday as i64);
            }
        }
        (now_us() / 86_400_000_000) as i64
    }
}

#[cfg(target_arch = "wasm32")]
mod imp {
    #[link(wasm_import_module = "env")]
    extern "C" {
        /// `Date.now()`
        fn js_now_ms() -> f64;
        /// `new Date().getTimezoneOffset()`: minutes to add to local time to get UTC.
        fn js_utc_offset_min() -> f64;
    }

    pub fn now_us() -> u64 {
        (unsafe { js_now_ms() } * 1000.0) as u64
    }

    pub fn local_today() -> i64 {
        let ms = unsafe { js_now_ms() - js_utc_offset_min() * 60_000.0 };
        (ms / 86_400_000.0).floor() as i64
    }
}

pub use imp::{local_today, now_us};

pub fn now_ms() -> u64 {
    now_us() / 1000
}

/// Stops long searches after a while.
pub struct Deadline(u64);

impl Deadline {
    pub fn after_secs(s: u64) -> Deadline {
        Deadline(now_us() + s * 1_000_000)
    }
    pub fn passed(&self) -> bool {
        now_us() > self.0
    }
}

/// Tests that measure time take turns, or they'd be measuring each other.
#[cfg(test)]
pub(crate) fn one_at_a_time() -> std::sync::MutexGuard<'static, ()> {
    static TURN: std::sync::Mutex<()> = std::sync::Mutex::new(());
    TURN.lock().unwrap_or_else(|e| e.into_inner())
}
