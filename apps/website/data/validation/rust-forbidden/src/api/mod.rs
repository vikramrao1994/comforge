use crate::domain::Widget;

pub fn show(widget: &Widget) -> &str {
    &widget.id
}
