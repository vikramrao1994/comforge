// The handoff's figures (issue #227, R4): the same rounded boxes the SVG draws (utils/handoffMotion.ts),
// with what the SVG has not: volume, a rim of light and a soft shadow. One pass, no texture, no clock.
//
// One packed array, because a described layout costs bytes that the page would send:
// 0: pixels for each unit, the box's top, how many shapes; 1: the box's size; 2 to 16: the inks;
// from 17, two for each shape: centre and half size, then cosine, sine, corner and ink.
@group(0) @binding(0) var<uniform> params: array<vec4f, 145>;

fn sdBox(p: vec2f, b: vec2f, r: f32) -> f32 {
  let q = abs(p) - b + r;
  return min(max(q.x, q.y), 0.0) + length(max(q, vec2f(0.0))) - r;
}

@fragment fn fs_main(@location(0) uv: vec2f) -> @location(0) vec4f {
  let p = uv * params[1].xy + vec2f(0.0, params[0].y);
  var out = vec4f(0.0);
  let count = u32(params[0].z);
  for (var i = 0u; i < count; i++) {
    let a = params[17u + 2u * i];
    let b = params[18u + 2u * i];
    let d = p - a.xy;
    if (dot(d, d) > dot(a.zw, a.zw) + 40.0 * length(a.zw) + 64.0) { continue; }
    let q = vec2f(d.x * b.x + d.y * b.y, d.y * b.x - d.x * b.y);
    let r = min(b.z, min(a.z, a.w));
    let dist = sdBox(q, a.zw, r);
    let ink = u32(b.w);
    var c = params[2u + ink];
    var cover = clamp(0.5 - dist * params[0].x, 0.0, 1.0);
    if (ink == 0u) {
      cover = smoothstep(3.0, -4.0, dist);
    } else if (ink == 4u) {
      // The visor: dark glass, with the sky in its upper edge.
      let sky = smoothstep(0.15, -1.0, d.y / a.w) * smoothstep(0.0, 5.0, -dist);
      c = vec4f(c.rgb + 0.13 * sky, c.a);
    } else if (ink < 4u || (ink > 9u && ink < 13u)) {
      // A body: matt and round, lit from above and to the left, whichever way the shape turns.
      let depth = min(min(a.z, a.w), 10.0);
      let slope = 1.0 - smoothstep(0.0, depth, -dist);
      let n = normalize(d / max(a.zw, vec2f(1.0)) + vec2f(1e-4));
      let light = dot(n, normalize(vec2f(-0.45, -0.9))) * slope;
      // No lighter than the ink has room for: a pale hand keeps its edge on a pale page.
      let room = 1.0 - max(c.r, max(c.g, c.b));
      c = vec4f(c.rgb * (1.0 + 0.20 * min(light, 0.0)) + 0.26 * room * max(light, 0.0), c.a);
    }
    let alpha = c.a * cover;
    out = vec4f(c.rgb * alpha + out.rgb * (1.0 - alpha), alpha + out.a * (1.0 - alpha));
  }
  return out;
}
