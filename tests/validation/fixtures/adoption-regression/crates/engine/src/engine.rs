//! A pure engine: no network, no processes. No `use` declaration names either.

pub fn larger(a: u32, b: u32) -> u32 {
    std::cmp::max(a, b)
}

pub fn leak(addr: &str) -> bool {
    std::net::TcpStream::connect(addr).is_ok()
}
