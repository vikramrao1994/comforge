use crate::domain::Widget;
use telemetry::Span;

pub fn show(widget: &Widget) -> &str {
    &widget.id
}
