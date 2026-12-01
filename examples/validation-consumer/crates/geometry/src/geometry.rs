//! Pure geometry, compiled to WebAssembly for the web app (declared as an FFI relationship).
pub mod assets;
pub mod math;

pub use math::area;

#[cfg(test)]
mod tests {
    use super::math::area;

    #[test]
    fn unit_square() {
        assert_eq!(area(1.0, 1.0), 1.0);
    }
}
