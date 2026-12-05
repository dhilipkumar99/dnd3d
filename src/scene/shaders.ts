// GLSL for the particle buildings. Same family as brainiact / understandingfood:
// round point sprites sized in world units, a twinkle, a scan band and a fly-in.
// Here the sprites are opaque, shaded beads packed tightly so the building reads
// as solid, with just enough grain and shimmer to stay particle-like.

export const mapVert = /* glsl */ `
  attribute vec3 color;
  attribute vec3 aStart;
  attribute float aWall;   // -1 = floor/prop; 0..1 = height fraction up a wall; 1 = cap
  attribute float aRand;
  uniform float uTime;
  uniform float uIntro;
  uniform float uWallH;
  uniform float uWallLayers;
  uniform float uRelief;
  uniform float uSize;
  uniform float uPixelRatio;
  uniform float uScale;
  uniform float uScanZ;
  uniform float uShimmer;
  varying vec3 vColor;
  varying float vShade;

  void main() {
    vec3 p = position;
    float isWall = step(0.0, aWall);
    p.y = mix(position.y * uRelief, aWall * uWallH, isWall);
    // a faint breathing jitter keeps the surface alive
    p.y += uShimmer * 0.06 * sin(uTime * 1.3 + aRand * 40.0);

    float t = smoothstep(aRand * 0.6, aRand * 0.6 + 0.4, uIntro);
    t = t * t * (3.0 - 2.0 * t);
    p = mix(aStart, p, t);

    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;

    // walls: darker at the foot (ambient occlusion), brighter on the cap
    float ao = mix(1.0, mix(0.5, 1.0, aWall), isWall);
    float cap = step(0.999, aWall);
    float scan = exp(-pow((p.z - uScanZ) / 3.0, 2.0));
    float tw = 0.94 + 0.06 * sin(uTime * 2.1 + aRand * 70.0);
    vColor = color * ao * (1.0 + cap * 0.22) * tw;
    vColor += vec3(0.35, 0.6, 1.0) * scan * 0.22;
    vShade = isWall;

    // vertical spacing between wall layers grows with wall height: widen to stay solid
    float spacing = uWallH / uWallLayers;
    float s = mix(uSize, max(uSize, spacing * 1.25), isWall * (1.0 - cap));
    gl_PointSize = min(s * uPixelRatio * (uScale / -mv.z) * (0.85 + 0.3 * aRand), 48.0 * uPixelRatio);
  }
`;

export const mapFrag = /* glsl */ `
  varying vec3 vColor;
  varying float vShade;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float d = length(c);
    if (d > 0.5) discard;
    // bead shading: lit from the upper left, darker rim
    float rim = smoothstep(0.5, 0.2, d);
    float lit = 0.82 + 0.28 * clamp(-c.x - c.y, -0.5, 0.5);
    gl_FragColor = vec4(vColor * mix(0.62, 1.0, rim) * lit, 1.0);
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
    float a = (ring * (0.75 + 0.25 * pulse) + fill + outer) + sel;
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
    gl_FragColor = vec4(uColor, fade * (0.12 + 0.45 * vEdge) * flicker);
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
