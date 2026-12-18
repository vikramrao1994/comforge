//! One error shape for every native command: a stable code, a sentence that leads with the
//! remedy, and structured detail the window may show behind "Details".
use serde::Serialize;
use serde_json::{json, Value};

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct AppError {
    pub code: String,
    pub message: String,
    pub detail: Value,
}

impl AppError {
    pub fn new(code: &str, message: impl Into<String>) -> Self {
        Self { code: code.into(), message: message.into(), detail: json!({}) }
    }
    pub fn with(mut self, detail: Value) -> Self {
        self.detail = detail;
        self
    }
}

pub type Result<T> = std::result::Result<T, AppError>;

pub fn io(context: &str, error: std::io::Error) -> AppError {
    AppError::new("io", format!("{context}: {error}"))
}
