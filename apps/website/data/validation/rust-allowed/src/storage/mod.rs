use crate::domain::Widget;

pub fn find(id: &str) -> Widget {
    Widget { id: id.to_string() }
}
