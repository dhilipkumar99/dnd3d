// GLSL for the particle buildings. Same family as brainiact / understandingfood:
// round point sprites sized in world units, a twinkle, a scan band and a fly-in.
// The ground is opaque, shaded beads packed tightly; walls and upper floors are
// the same beads drawn translucent, so every storey's rooms stay visible.

export const mapVert = /* glsl */ `
  attribute vec3 color;
  attribute vec3 aStart;
  attribute float aRand;
  uniform float uTime;
  uniform float uIntro;
  uniform float uRelief;
  uniform float uSize;
  uniform float uPixelRatio;
  uniform float uScale;
  uniform float uScanZ;
  varying vec3 vColor;

  void main() {
    vec3 p = position;
    p.y = position.y * uRelief;
    float t = smoothstep(aRand * 0.6, aRand * 0.6 + 0.4, uIntro);
    t = t * t * (3.0 - 2.0 * t);
    p = mix(aStart, p, t);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    float scan = exp(-pow((p.z - uScanZ) / 3.0, 2.0));
    float tw = 0.95 + 0.05 * sin(uTime * 2.1 + aRand * 70.0);
    vColor = color * tw + vec3(0.35, 0.6, 1.0) * scan * 0.22;
    gl_PointSize = min(uSize * uPixelRatio * (uScale / -mv.z) * (0.85 + 0.3 * aRand), 48.0 * uPixelRatio);
  }
`;

export const mapFrag = /* glsl */ `
  varying vec3 vColor;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float d = length(c);
    if (d > 0.5) discard;
    float rim = smoothstep(0.5, 0.2, d);
    float lit = 0.82 + 0.28 * clamp(-c.x - c.y, -0.5, 0.5);
    gl_FragColor = vec4(vColor * mix(0.62, 1.0, rim) * lit, 1.0);
  }
`;

// Walls through every storey plus the upper floors. Translucent so rooms on every
// level stay visible; storeys above the one in focus fade to a ghost.
export const structVert = /* glsl */ `
  attribute vec3 color;
  attribute vec3 aStart;
  attribute float aRand;
  attribute float aStory;
  attribute float aKind;   // 0 wall side, 1 wall cap / beam, 2 upper floor
  uniform float uTime;
  uniform float uIntro;
  uniform float uStoryH;
  uniform float uLayers;
  uniform float uSize;
  uniform float uSlabSize;
  uniform float uPixelRatio;
  uniform float uScale;
  uniform float uScanZ;
  uniform float uOpacity;
  uniform float uSlabOpacity;
  uniform float uFocus;
  uniform float uGhost;
  uniform float uTint;     // 0 = true colours, 1 = fully spectral
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec3 p = position;
    p.y = position.y * uStoryH;
    float t = smoothstep(aRand * 0.6, aRand * 0.6 + 0.4, uIntro);
    t = t * t * (3.0 - 2.0 * t);
    p = mix(aStart, p, t);

    float above = step(uFocus + 0.5, aStory);
    float isCap = step(0.5, aKind) * (1.0 - step(1.5, aKind));
    float isSlab = step(1.5, aKind);
    // ghostly: faint wall faces, crisp glowing outlines at each wall top and floor line
    float f = fract(position.y);
    float edge = smoothstep(0.75, 0.98, f) + (1.0 - smoothstep(0.0, 0.08, f)) * 0.5;
    float side = uOpacity * mix(0.32, 1.7, clamp(edge, 0.0, 1.0));
    float alpha = mix(mix(side, uOpacity * 2.6, isCap), uSlabOpacity, isSlab);
    alpha *= mix(1.0, uGhost, above);
    vAlpha = clamp(alpha, 0.0, 1.0);
    if (vAlpha < 0.004) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }

    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;

    // darker at the foot of each storey, bright beam line at each floor level
    float ao = mix(mix(0.55, 1.0, smoothstep(0.0, 0.45, f)), 1.0, isSlab);
    float scan = exp(-pow((p.z - uScanZ) / 3.0, 2.0));
    float tw = 0.94 + 0.06 * sin(uTime * 2.1 + aRand * 70.0);
    vColor = color * ao * (1.0 + isCap * 0.25) * tw;
    vColor += vec3(0.35, 0.6, 1.0) * scan * 0.22;
    // default tint: wash walls toward a light brown, keeping a little of the art's shading
    float lum = dot(vColor, vec3(0.299, 0.587, 0.114));
    vec3 spectral = mix(vec3(0.66, 0.5, 0.33), vec3(0.9, 0.78, 0.6), clamp(lum * 1.4, 0.0, 1.0)) * (0.75 + 0.35 * lum);
    vColor = mix(vColor, spectral, uTint * mix(0.85, 0.2, isSlab)) * mix(1.0, 1.0 + 0.3 * uTint, isCap);

    float spacing = uStoryH / uLayers;
    float s = mix(max(uSize, spacing * 1.25), uSize, isCap);
    s = mix(s, uSlabSize, isSlab);
    gl_PointSize = min(s * uPixelRatio * (uScale / -mv.z) * (0.85 + 0.3 * aRand), 48.0 * uPixelRatio);
  }
`;

export const structFrag = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float d = length(c);
    if (d > 0.5) discard;
    float rim = smoothstep(0.5, 0.2, d);
    float lit = 0.82 + 0.28 * clamp(-c.x - c.y, -0.5, 0.5);
    gl_FragColor = vec4(vColor * mix(0.62, 1.0, rim) * lit, vAlpha * smoothstep(0.5, 0.3, d));
  }
`;

export const dustVert = /* glsl */ `
  attribute float aRand;
  uniform float uTime;
  uniform float uWallH;
  uniform float uPixelRatio;
  uniform float uScale;
  varying float vAlpha;
  void main() {
    vec3 p = position;
    float life = fract(uTime * (0.03 + aRand * 0.05) + aRand);
    p.y = position.y * uWallH + life * uWallH * 1.4;
    p.x += sin(uTime * 0.5 + aRand * 30.0) * 0.8;
    p.z += cos(uTime * 0.4 + aRand * 20.0) * 0.8;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    vAlpha = sin(life * 3.14159) * (0.25 + 0.35 * aRand);
    gl_PointSize = (0.35 + aRand * 0.35) * uPixelRatio * (uScale / -mv.z);
  }
`;

export const glowFrag = /* glsl */ `
  uniform vec3 uColor;
  varying float vAlpha;
  void main() {
    float d = distance(gl_PointCoord, vec2(0.5));
    float a = 1.0 - smoothstep(0.0, 0.5, d);
    gl_FragColor = vec4(uColor, a * a * vAlpha);
  }
`;

// ── token auras ──

export const ringVert = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export const ringFrag = /* glsl */ `
  uniform vec3 uColor;
  uniform float uTime;
  uniform float uSelected;
  varying vec2 vUv;
  void main() {
    float r = length(vUv - 0.5) * 2.0;
    if (r > 1.0) discard;
    float pulse = 0.5 + 0.5 * sin(uTime * 3.0);
    float ring = exp(-pow((r - 0.62) / 0.09, 2.0));
    float fill = (1.0 - smoothstep(0.0, 0.62, r)) * 0.28;
    float outer = exp(-pow((r - 0.62) / 0.3, 2.0)) * 0.35;
    float sel = uSelected * exp(-pow((r - 0.9 + 0.05 * pulse) / 0.04, 2.0));
    float a = (ring * (0.9 + 0.3 * pulse) + fill + outer * 1.3) + sel;
    gl_FragColor = vec4(uColor * (1.0 + sel), a);
  }
`;

export const columnVert = /* glsl */ `
  varying float vH;
  varying float vEdge;
  void main() {
    vH = uv.y;
    vec3 n = normalize(normalMatrix * normal);
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vEdge = 1.0 - abs(dot(n, normalize(-mv.xyz)));
    gl_Position = projectionMatrix * mv;
  }
`;

export const columnFrag = /* glsl */ `
  uniform vec3 uColor;
  uniform float uTime;
  varying float vH;
  varying float vEdge;
  void main() {
    float fade = pow(1.0 - vH, 2.2);
    float flicker = 0.8 + 0.2 * sin(uTime * 4.0 + vH * 12.0);
    gl_FragColor = vec4(uColor, fade * (0.16 + 0.55 * vEdge) * flicker);
  }
`;

export const motesVert = /* glsl */ `
  attribute float aRand;
  uniform float uTime;
  uniform float uHeight;
  uniform float uRadius;
  uniform float uPixelRatio;
  uniform float uScale;
  varying float vAlpha;
  void main() {
    float life = fract(uTime * (0.25 + aRand * 0.3) + aRand * 7.0);
    float ang = aRand * 6.2831 + uTime * (0.6 + aRand);
    float rad = uRadius * (0.55 + 0.45 * aRand);
    vec3 p = vec3(cos(ang) * rad, life * uHeight, sin(ang) * rad);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    vAlpha = sin(life * 3.14159) * 0.9;
    gl_PointSize = (0.25 + 0.3 * aRand) * uPixelRatio * (uScale / -mv.z);
  }
`;

// Spectral figures: the same point sprites and ghostly wash as the walls, tinted by
// side. Faces turned to the camera are faint, silhouettes glow, like the wall tops.
export const figureVert = /* glsl */ `
  attribute float aRand;
  attribute float aShade;
  attribute float aGlow;
  attribute float aLayer;
  uniform vec3 uColor;
  uniform float uTime;
  uniform float uSize;
  uniform float uAlpha;
  uniform float uSelected;
  uniform float uPixelRatio;
  uniform float uScale;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    vec3 n = normalize(normalMatrix * normal);
    float facing = abs(dot(n, normalize(-mv.xyz)));
    float rim = pow(1.0 - facing, 1.6);
    // a slow shimmer that climbs the body
    float wave = 0.5 + 0.5 * sin(position.y * 26.0 - uTime * 2.4 + aRand * 1.5);
    vec3 base = mix(uColor, vec3(1.0), 0.06) * (0.45 + 0.75 * aShade);
    vec3 pale = mix(uColor, vec3(1.0), 0.3);
    vColor = mix(base, pale * 1.35, rim) * (0.9 + 0.2 * wave) * (1.0 + 0.35 * uSelected);
    float a = uAlpha * mix(0.3, 1.0, rim) * mix(1.0, 0.55, aLayer) * (0.85 + 0.3 * wave);
    vColor = mix(vColor, vec3(1.0, 0.92, 0.85) + uColor, aGlow);
    vAlpha = clamp(mix(a, 1.0, aGlow), 0.0, 1.0);
    gl_PointSize = min(uSize * mix(1.0, 1.6, aGlow) * uPixelRatio * (uScale / -mv.z) * (0.85 + 0.3 * aRand), 40.0 * uPixelRatio);
  }
`;

// ── the forest around the board ──
// Trees whose canopy would hide the board from the camera are cut away (a dithered
// fade), so the forest frames the map from any angle without blocking it.
export const forestVert = /* glsl */ `
  attribute vec3 color;
  attribute float aSize;
  attribute float aRand;
  attribute vec3 aAnchor;
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uScale;
  uniform vec3 uCam;
  uniform vec2 uHalf;
  uniform float uFeather;
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  varying vec3 vColor;

  void main() {
    vec3 p = position;
    if (aAnchor.y > -1000.0) {
      // canopies sway a little
      float sway = sin(uTime * 0.7 + aAnchor.x * 0.05 + aAnchor.z * 0.03) * max(0.0, p.y - aAnchor.y + 8.0) * 0.006;
      p.x += sway;
      // would the canopy hide the board? follow the ray from the camera through it
      float occl = 0.0;
      if (uCam.y > aAnchor.y + 0.5) {
        float t = uCam.y / (uCam.y - aAnchor.y);
        vec2 hit = uCam.xz + t * (aAnchor.xz - uCam.xz);
        vec2 q = abs(hit) - uHalf;
        occl = 1.0 - smoothstep(0.0, uFeather, max(q.x, q.y));
      }
      // anything standing between the camera and the board's centre that rises above the
      // line of sight (tall houses, or trees when the camera is low)
      vec2 c = uCam.xz;
      float t = dot(aAnchor.xz - c, -c) / max(dot(c, c), 1e-3);
      if (t > 0.0 && t < 1.0 && aAnchor.y * 2.2 > uCam.y * (1.0 - t)) {
        float side = length(aAnchor.xz - (c - t * c));
        float r0 = min(uHalf.x, uHalf.y) * 0.8;
        occl = max(occl, 1.0 - smoothstep(r0, r0 + uFeather, side));
      }
      // and anything right in front of the lens
      occl = max(occl, 1.0 - smoothstep(uFeather * 1.5, uFeather * 2.5, distance(uCam, aAnchor)));
      if (occl > aRand * 0.9 + 0.05) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
    }
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    float d = length(mv.xyz);
    float fog = 1.0 - exp(-pow(d * uFogDensity, 2.0));
    float tw = 0.94 + 0.06 * sin(uTime * 1.3 + aRand * 50.0);
    vColor = mix(color * tw, uFogColor, clamp(fog, 0.0, 1.0));
    gl_PointSize = min(aSize * uPixelRatio * (uScale / -mv.z) * (0.8 + 0.4 * aRand), 64.0 * uPixelRatio);
  }
`;

export const skyVert = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_Position = p.xyww;
  }
`;

export const skyFrag = /* glsl */ `
  uniform vec3 uHorizon;
  uniform vec3 uZenith;
  uniform vec3 uGround;
  varying vec3 vDir;
  void main() {
    float y = vDir.y;
    vec3 c = mix(uHorizon, uZenith, smoothstep(0.0, 0.6, y));
    c = mix(c, uGround, smoothstep(0.0, -0.15, y));
    // a faint warm glow low in the west, like the last light through the trees
    float glow = pow(max(0.0, dot(normalize(vec3(-0.8, 0.12, -0.6)), vDir)), 6.0);
    c += vec3(0.32, 0.22, 0.12) * glow * 0.35;
    gl_FragColor = vec4(c, 1.0);
  }
`;

// ── outdoor terrain ──
// Liquids: water ripples and glints, ice is still, lava pulses, falling water streams
// down, cloud banks drift. Drawn translucent over the opaque bed.
export const liquidVert = /* glsl */ `
  attribute vec3 color;
  attribute vec3 aStart;
  attribute float aRand;
  attribute float aKind;   // 0 water, 1 ice, 2 lava, 3 falling water, 4 cloud
  uniform float uTime;
  uniform float uIntro;
  uniform float uRelief;
  uniform float uSize;
  uniform float uPixelRatio;
  uniform float uScale;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec3 p = position;
    p.y *= uRelief;
    float water = 1.0 - step(0.5, aKind);
    float ice = step(0.5, aKind) * (1.0 - step(1.5, aKind));
    float lava = step(1.5, aKind) * (1.0 - step(2.5, aKind));
    float fall = step(2.5, aKind) * (1.0 - step(3.5, aKind));
    float cloud = step(3.5, aKind);
    float wave = sin(p.x * 0.35 + uTime * 1.3 + aRand * 0.8) * cos(p.z * 0.29 - uTime * 1.1);
    p.y += (water * 0.12 + lava * 0.06) * wave;
    p.y -= fall * fract(uTime * 0.9 + aRand) * 1.6;
    p.x += cloud * sin(uTime * 0.05 + aRand * 6.0) * 6.0;
    float t = smoothstep(aRand * 0.6, aRand * 0.6 + 0.4, uIntro);
    t = t * t * (3.0 - 2.0 * t);
    p = mix(aStart, p, t);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    float glint = pow(max(0.0, wave), 8.0) * water;
    vec3 c = color * mix(1.0, 1.15, water) + vec3(0.5, 0.6, 0.7) * glint * 0.5;
    c = mix(c, color * (1.1 + 0.35 * sin(uTime * 1.7 + aRand * 20.0)) + vec3(0.25, 0.08, 0.0), lava);
    c = mix(c, mix(color, vec3(0.95, 0.98, 1.0), 0.45), fall);
    vColor = c;
    vAlpha = water * 0.62 + ice * 0.88 + lava + fall * 0.7 + cloud * 0.42;
    float size = uSize * (1.0 + cloud * 5.0 + fall * 0.4);
    gl_PointSize = min(size * uPixelRatio * (uScale / -mv.z) * (0.85 + 0.3 * aRand), 64.0 * uPixelRatio);
  }
`;

export const liquidFrag = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float d = length(c);
    if (d > 0.5) discard;
    float rim = smoothstep(0.5, 0.2, d);
    gl_FragColor = vec4(vColor * mix(0.75, 1.0, rim), vAlpha * smoothstep(0.5, 0.25, d));
  }
`;

// Tree crowns: opaque beads that sway, thinned by the "tree cover" setting, and cut away
// (dithered) over any figure standing beneath them so the figure stays visible.
export const canopyVert = /* glsl */ `
  attribute vec3 color;
  attribute vec3 aStart;
  attribute float aRand;
  attribute vec4 aCrown;   // crown centre x, base y, centre z, radius
  uniform float uTime;
  uniform float uIntro;
  uniform float uRelief;
  uniform float uSize;
  uniform float uPixelRatio;
  uniform float uScale;
  uniform float uCover;
  uniform vec4 uFigs[24];  // x, z, radius, 1 if used
  varying vec3 vColor;

  void main() {
    float cut = 0.0;
    for (int i = 0; i < 24; i++) {
      vec4 f = uFigs[i];
      if (f.w < 0.5) continue;
      float d = length(aCrown.xz - f.xy) - aCrown.w - f.z;
      cut = max(cut, 1.0 - smoothstep(-0.5, 2.5, d));
    }
    float keep = uCover * (1.0 - cut * 0.92);
    if (aRand > keep) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
    vec3 p = position;
    p.y *= uRelief;
    float lift = max(0.0, p.y - aCrown.y * uRelief);
    p.x += sin(uTime * 0.8 + aCrown.x * 0.13 + aCrown.z * 0.07) * lift * 0.012;
    p.z += cos(uTime * 0.6 + aCrown.z * 0.11) * lift * 0.008;
    float t = smoothstep(aRand * 0.6, aRand * 0.6 + 0.4, uIntro);
    t = t * t * (3.0 - 2.0 * t);
    p = mix(aStart, p, t);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    float tw = 0.95 + 0.05 * sin(uTime * 2.1 + aRand * 70.0);
    vColor = color * tw;
    gl_PointSize = min(uSize * 1.15 * uPixelRatio * (uScale / -mv.z) * (0.85 + 0.3 * aRand), 48.0 * uPixelRatio);
  }
`;

// glowing motes over lava and crystals, each with its own colour, flickering
export const sparkVert = /* glsl */ `
  attribute vec3 color;
  attribute float aRand;
  uniform float uTime;
  uniform float uRelief;
  uniform float uIntro;
  uniform float uPixelRatio;
  uniform float uScale;
  uniform float uSize;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec3 p = position;
    p.y = p.y * uRelief + sin(uTime * 0.7 + aRand * 30.0) * 0.4;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    vColor = color;
    vAlpha = (0.45 + 0.35 * sin(uTime * (1.5 + aRand) + aRand * 40.0)) * uIntro;
    gl_PointSize = uSize * (0.7 + 0.6 * aRand) * uPixelRatio * (uScale / -mv.z);
  }
`;

export const sparkFrag = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    float d = distance(gl_PointCoord, vec2(0.5));
    float a = 1.0 - smoothstep(0.0, 0.5, d);
    gl_FragColor = vec4(vColor, a * a * vAlpha);
  }
`;
