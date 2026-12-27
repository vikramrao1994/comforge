// The handoff's figures (issue #227, R4): the same rounded boxes the SVG draws (utils/handoffMotion.ts),
// with what the SVG has not: volume, a rim of light and a soft shadow. One pass, no texture, no clock.
struct Params {
  // Pixels for each unit, the box's top, how many shapes, unused.
  view: vec4f,
  size: vec4f,
  inks: array<vec4f, 10>,
  // Two for each shape: centre and half size; cosine, sine, corner, ink.
  shapes: array<vec4f, 96>,
}
@group(0) @binding(0) var<uniform> params: Params;

fn sdBox(p: vec2f, b: vec2f, r: f32) -> f32 {
  let q = abs(p) - b + r;
  return min(max(q.x, q.y), 0.0) + length(max(q, vec2f(0.0))) - r;
}

@fragment fn fs_main(@location(0) uv: vec2f) -> @location(0) vec4f {
  let p = uv * params.size.xy + vec2f(0.0, params.view.y);
  var out = vec4f(0.0);
  let count = u32(params.view.z);
  for (var i = 0u; i < count; i++) {
    let a = params.shapes[2u * i];
    let b = params.shapes[2u * i + 1u];
    let d = p - a.xy;
    if (dot(d, d) > dot(a.zw, a.zw) + 40.0 * length(a.zw) + 64.0) { continue; }
    let q = vec2f(d.x * b.x + d.y * b.y, d.y * b.x - d.x * b.y);
    let r = min(b.z, min(a.z, a.w));
    let dist = sdBox(q, a.zw, r);
    let ink = u32(b.w);
    var c = params.inks[ink];
    var cover = clamp(0.5 - dist * params.view.x, 0.0, 1.0);
    if (ink == 0u) {
      cover = smoothstep(3.0, -4.0, dist);
    } else if (ink != 4u && ink != 5u) {
      // A slope at the edge, flat inside: light from above and to the left, whichever way the shape turns.
      let depth = min(min(a.z, a.w), 9.0);
      let slope = 1.0 - smoothstep(0.0, depth, -dist);
      let n = normalize(d / max(a.zw, vec2f(1.0)) + vec2f(1e-4));
      let light = dot(n, normalize(vec2f(-0.45, -0.9))) * slope;
      c = vec4f(clamp(c.rgb * (1.0 + 0.26 * light) + 0.10 * max(light, 0.0), vec3f(0.0), vec3f(1.0)), c.a);
    }
    let alpha = c.a * cover;
    out = vec4f(c.rgb * alpha + out.rgb * (1.0 - alpha), alpha + out.a * (1.0 - alpha));
  }
  return out;
}
