use crate::storage::find;

pub struct Widget {
    pub id: String,
}

pub fn load(id: &str) -> Widget {
    find(id)
}
