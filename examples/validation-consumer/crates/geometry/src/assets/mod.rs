/// The one owner of the asset layout: every path under `shapes/` is built here.
pub fn shape_path(id: &str) -> String {
    format!("{}{}", "shapes/", id)
}
