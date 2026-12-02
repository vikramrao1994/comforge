use geometry::assets::shape_path;
use geometry::math::area;

fn main() {
    println!("{} {}", shape_path("square"), area(2.0, 3.0));
}
