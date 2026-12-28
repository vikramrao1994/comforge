// The handoff's figures (issue #227, R4 to R6): the same rounded boxes the SVG draws (utils/handoffMotion.ts),
// with what the SVG has not: volume, a rim of light and a soft shadow. One pass, no texture, no clock.
//
// One packed array, because a described layout costs bytes that the page would send:
// 0: pixels for each unit, the box's top, how many shapes; 1: the box's size; 2 to 16: the inks;
// from 17, two for each shape: centre and half size, then cosine, sine, corner and ink. A width below 0 is one that
// melts into the next shape: an arm and its hand are one skin, with no seam at an elbow or a knuckle;
// from 145, the box around every eight shapes, centre and half size: most pixels are in none of them.
@group(0) @binding(0) var<uniform> params: array<vec4f, 153>;

fn sdBox(p: vec2f, b: vec2f, r: f32) -> f32 {
  let q = abs(p) - b + r;
  return min(max(q.x, q.y), 0.0) + length(max(q, vec2f(0.0))) - r;
}

/** How far two shapes of one skin reach for each other, in units of the box. */
const MELT = 1.7;

@fragment fn fs_main(@location(0) uv: vec2f) -> @location(0) vec4f {
  let p = uv * params[1].xy + vec2f(0.0, params[0].y);
  var out = vec4f(0.0);
  let count = u32(params[0].z);
  // The skin so far: how far it is, which way it faces, how round it is, and its ink.
  var skin = 1e3;
  var face = vec2f(0.0);
  var depth = 1.0;
  var c = vec4f(0.0);
  var ink = 0u;
  for (var i = 0u; i < count; i++) {
    if ((i & 7u) == 0u && skin > 99.0) {
      let box = params[145u + i / 8u];
      if (any(abs(p - box.xy) > box.zw)) {
        i += 7u;
        continue;
      }
    }
    let a = params[17u + 2u * i];
    let half = abs(a.zw);
    let d = p - a.xy;
    // Most shapes are nowhere near a pixel: one read, one comparison.
    let reach = half.x + half.y + 4.0;
    if (dot(d, d) <= reach * reach) {
      let b = params[18u + 2u * i];
      ink = u32(b.w);
      let q = vec2f(d.x * b.x + d.y * b.y, d.y * b.x - d.x * b.y);
      let dist = sdBox(q, half, min(b.z, min(half.x, half.y)));
      let h = select(clamp(0.5 + 0.5 * (skin - dist) / MELT, 0.0, 1.0), 1.0, skin > 99.0);
      skin = select(mix(skin, dist, h) - MELT * h * (1.0 - h), dist, skin > 99.0);
      face = mix(face, d / max(half, vec2f(1.0)), h);
      depth = mix(depth, min(min(half.x, half.y), 10.0), h);
      c = mix(c, params[2u + ink], h);
    }
    if (skin > 99.0 || a.z < 0.0) { continue; }
    var cover = clamp(0.5 - skin * params[0].x, 0.0, 1.0);
    if (ink == 0u) {
      cover = smoothstep(3.0, -4.0, skin);
    } else if (ink == 4u) {
      // The visor: dark curved glass, with the sky in its upper edge and lower at its sides.
      let sky = smoothstep(0.1, -1.0, face.y + 0.45 * face.x * face.x) * smoothstep(0.0, 5.0, -skin);
      c = vec4f(c.rgb + 0.17 * sky, c.a);
    } else if (ink < 4u || (ink > 9u && ink < 13u)) {
      // A body: matt and round, lit from above and to the left, whichever way the shape turns.
      let slope = 1.0 - smoothstep(0.0, depth, -skin);
      let light = dot(normalize(face + vec2f(1e-4)), normalize(vec2f(-0.45, -0.9))) * slope;
      // No lighter than the ink has room for: a pale hand keeps its edge on a pale page.
      let room = 1.0 - max(c.r, max(c.g, c.b));
      c = vec4f(c.rgb * (1.0 + 0.20 * min(light, 0.0)) + 0.26 * room * max(light, 0.0), c.a);
    }
    let alpha = c.a * cover;
    out = vec4f(c.rgb * alpha + out.rgb * (1.0 - alpha), alpha + out.a * (1.0 - alpha));
    skin = 1e3;
  }
  return out;
}
