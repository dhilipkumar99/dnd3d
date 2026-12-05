// Simple tabletop figures: a base, a body and a head, with a glowing aura that
// says whose side they're on (enemy = red, friendly = blue, neutral = gold).

import * as THREE from 'three';
import { columnFrag, columnVert, glowFrag, motesVert, ringFrag, ringVert } from './shaders';

export type FigureKind = 'hero' | 'caster' | 'npc' | 'monster' | 'beast' | 'undead';
export type Allegiance = 'friendly' | 'enemy' | 'neutral';
export type SizeClass = 'tiny' | 'small' | 'medium' | 'large' | 'huge';

export interface TokenData {
  id: string;
  kind: FigureKind;
  allegiance: Allegiance;
  size: SizeClass;
  name: string;
  color: string;
  /** board position in cells (world x/z) */
  x: number;
  z: number;
  /** facing, radians */
  rot: number;
  /** storey the figure stands on (0 = ground) */
  level?: number;
}

export const AURA: Record<Allegiance, string> = {
  friendly: '#2f8cff',
  enemy: '#ff2b3c',
  neutral: '#f2c14e',
};

export const SIZE_SCALE: Record<SizeClass, number> = { tiny: 0.5, small: 0.8, medium: 1, large: 2, huge: 3 };

export const KIND_INFO: Record<FigureKind, { label: string; color: string; allegiance: Allegiance; size: SizeClass }> = {
  hero: { label: 'Fighter', color: '#c9d3e0', allegiance: 'friendly', size: 'medium' },
  caster: { label: 'Caster', color: '#7b6cff', allegiance: 'friendly', size: 'medium' },
  npc: { label: 'NPC', color: '#d8b48a', allegiance: 'neutral', size: 'medium' },
  monster: { label: 'Monster', color: '#7fa35a', allegiance: 'enemy', size: 'medium' },
  beast: { label: 'Beast', color: '#9a6b45', allegiance: 'enemy', size: 'large' },
  undead: { label: 'Undead', color: '#d9dccb', allegiance: 'enemy', size: 'medium' },
};

const MOTES = 36;

export class Token {
  readonly group = new THREE.Group();
  /** meshes that can be clicked */
  readonly pickables: THREE.Object3D[] = [];
  private figure = new THREE.Group();
  private ringMat: THREE.ShaderMaterial;
  private colMat: THREE.ShaderMaterial;
  private moteMat: THREE.ShaderMaterial;
  private bodyMats: THREE.MeshStandardMaterial[] = [];
  private ring: THREE.Mesh;
  private column: THREE.Mesh;
  private motes: THREE.Points;
  private bob = Math.random() * 10;
  lift = 0;
  /** world height of one storey, set by the scene */
  storyH = 0;
  liftTarget = 0;

  constructor(public data: TokenData, private square: number, uniforms: { uTime: { value: number }; uPixelRatio: { value: number }; uScale: { value: number } }) {
    const c = new THREE.Color(AURA[data.allegiance]);
    this.ringMat = new THREE.ShaderMaterial({
      vertexShader: ringVert, fragmentShader: ringFrag, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uColor: { value: c.clone() }, uTime: uniforms.uTime, uSelected: { value: 0 } },
    });
    this.colMat = new THREE.ShaderMaterial({
      vertexShader: columnVert, fragmentShader: columnFrag, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      uniforms: { uColor: { value: c.clone() }, uTime: uniforms.uTime },
    });
    this.moteMat = new THREE.ShaderMaterial({
      vertexShader: motesVert, fragmentShader: glowFrag, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uColor: { value: c.clone() }, uTime: uniforms.uTime, uHeight: { value: 1 }, uRadius: { value: 1 },
        uPixelRatio: uniforms.uPixelRatio, uScale: uniforms.uScale,
      },
    });

    this.ring = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.ringMat);
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.position.y = 0.15;
    this.ring.renderOrder = 2;
    this.column = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 32, 1, true), this.colMat);
    this.column.renderOrder = 3;
    const mg = new THREE.BufferGeometry();
    const mr = new Float32Array(MOTES);
    for (let i = 0; i < MOTES; i++) mr[i] = Math.random();
    mg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MOTES * 3), 3));
    mg.setAttribute('aRand', new THREE.BufferAttribute(mr, 1));
    this.motes = new THREE.Points(mg, this.moteMat);
    this.motes.frustumCulled = false;
    this.motes.renderOrder = 4;

    this.group.add(this.ring, this.column, this.motes, this.figure);
    this.group.userData.token = this;
    this.rebuild();
  }

  /** rebuild the figure after kind/size/colour/allegiance changes */
  rebuild() {
    const d = this.data;
    this.figure.traverse((o) => { const m = o as THREE.Mesh; if (m.geometry) m.geometry.dispose(); });
    this.figure.clear();
    this.bodyMats.forEach((m) => m.dispose());
    this.bodyMats = [];
    this.pickables.length = 0;

    const sc = SIZE_SCALE[d.size] * this.square;
    const aura = new THREE.Color(AURA[d.allegiance]);
    const body = this.mat(d.color, aura, 0.08);
    const dark = this.mat(new THREE.Color(d.color).multiplyScalar(0.45).getStyle(), aura, 0.04);
    const base = this.mat('#1a1d24', aura, 0.35);
    const accent = this.mat(new THREE.Color(AURA[d.allegiance]).lerp(new THREE.Color('#ffffff'), 0.35).getStyle(), aura, 0.6);

    const add = (g: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, rx = 0, rz = 0) => {
      const mesh = new THREE.Mesh(g, m);
      mesh.position.set(x, y, z);
      mesh.rotation.set(rx, 0, rz);
      mesh.castShadow = true;
      this.figure.add(mesh);
      this.pickables.push(mesh);
      return mesh;
    };

    // shared: a beveled base disc, like a printed mini
    add(new THREE.CylinderGeometry(0.42, 0.46, 0.08, 28), base, 0, 0.04, 0);
    add(new THREE.TorusGeometry(0.43, 0.025, 6, 32), accent, 0, 0.085, 0, Math.PI / 2);

    switch (d.kind) {
      case 'hero': {
        add(new THREE.CylinderGeometry(0.13, 0.17, 0.5, 10), body, 0, 0.35, 0);                 // legs/torso
        add(new THREE.CylinderGeometry(0.2, 0.15, 0.32, 10), body, 0, 0.72, 0);                 // chest
        add(new THREE.SphereGeometry(0.13, 14, 10), body, 0, 0.98, 0);                          // head
        add(new THREE.ConeGeometry(0.15, 0.12, 10), dark, 0, 1.1, 0);                           // helm
        add(new THREE.BoxGeometry(0.04, 0.62, 0.05), accent, 0.27, 0.66, 0.08, 0, -0.15);       // sword
        add(new THREE.CylinderGeometry(0.16, 0.16, 0.04, 16), dark, -0.24, 0.66, 0.05, 0, Math.PI / 2); // shield
        break;
      }
      case 'caster': {
        add(new THREE.ConeGeometry(0.26, 0.85, 14), body, 0, 0.5, 0);                           // robe
        add(new THREE.SphereGeometry(0.12, 14, 10), body, 0, 0.98, 0);
        add(new THREE.ConeGeometry(0.17, 0.38, 14), dark, 0, 1.22, 0, -0.15);                   // pointed hat
        add(new THREE.CylinderGeometry(0.2, 0.2, 0.02, 16), dark, 0, 1.06, 0);                  // brim
        add(new THREE.CylinderGeometry(0.02, 0.02, 1.05, 6), dark, 0.25, 0.6, 0.05);            // staff
        add(new THREE.SphereGeometry(0.06, 10, 8), accent, 0.25, 1.15, 0.05);                   // orb
        break;
      }
      case 'npc': {
        add(new THREE.CylinderGeometry(0.16, 0.24, 0.7, 12), body, 0, 0.43, 0);
        add(new THREE.SphereGeometry(0.13, 14, 10), body, 0, 0.9, 0);
        add(new THREE.CylinderGeometry(0.2, 0.2, 0.03, 16), dark, 0, 1.0, 0);                   // wide hat
        add(new THREE.CylinderGeometry(0.1, 0.12, 0.12, 12), dark, 0, 1.07, 0);
        break;
      }
      case 'monster': {
        add(new THREE.CylinderGeometry(0.2, 0.22, 0.45, 10), body, 0, 0.32, 0);                 // legs
        add(new THREE.SphereGeometry(0.27, 14, 10), body, 0, 0.7, 0.05);                        // hunched torso
        add(new THREE.SphereGeometry(0.14, 12, 10), body, 0, 0.92, 0.2);                        // head
        add(new THREE.ConeGeometry(0.04, 0.2, 8), accent, -0.09, 1.08, 0.2, 0, 0.4);            // horns
        add(new THREE.ConeGeometry(0.04, 0.2, 8), accent, 0.09, 1.08, 0.2, 0, -0.4);
        add(new THREE.CylinderGeometry(0.05, 0.07, 0.5, 8), body, -0.3, 0.55, 0.1, 0.3, 0.5);  // arms
        add(new THREE.CylinderGeometry(0.05, 0.07, 0.5, 8), body, 0.3, 0.55, 0.1, 0.3, -0.5);
        break;
      }
      case 'beast': {
        add(new THREE.CapsuleGeometry(0.18, 0.45, 6, 12), body, 0, 0.42, 0, Math.PI / 2);       // body
        add(new THREE.SphereGeometry(0.14, 12, 10), body, 0, 0.55, 0.4);                        // head
        add(new THREE.ConeGeometry(0.07, 0.16, 8), dark, 0, 0.53, 0.56, Math.PI / 2);           // snout
        for (const [lx, lz] of [[-0.12, 0.22], [0.12, 0.22], [-0.12, -0.22], [0.12, -0.22]]) {
          add(new THREE.CylinderGeometry(0.045, 0.04, 0.32, 8), dark, lx, 0.2, lz);
        }
        add(new THREE.ConeGeometry(0.04, 0.3, 8), dark, 0, 0.5, -0.42, -Math.PI / 2.6);         // tail
        break;
      }
      case 'undead': {
        add(new THREE.CylinderGeometry(0.1, 0.13, 0.55, 8), body, 0, 0.37, 0);
        add(new THREE.CylinderGeometry(0.17, 0.11, 0.3, 8), body, 0, 0.75, 0);                  // ribcage
        add(new THREE.SphereGeometry(0.12, 12, 10), body, 0, 0.99, 0);                          // skull
        add(new THREE.SphereGeometry(0.03, 6, 6), accent, -0.045, 1.0, 0.1);                    // eyes
        add(new THREE.SphereGeometry(0.03, 6, 6), accent, 0.045, 1.0, 0.1);
        add(new THREE.CylinderGeometry(0.03, 0.03, 0.55, 6), body, -0.22, 0.65, 0.05, 0, 0.25);
        add(new THREE.CylinderGeometry(0.03, 0.03, 0.55, 6), body, 0.22, 0.65, 0.05, 0, -0.25);
        break;
      }
    }

    this.figure.scale.setScalar(sc);
    const fr = 0.5 * sc;
    this.ring.scale.set(fr * 3.0, fr * 3.0, 1);
    const ch = 1.6 * sc;
    this.column.scale.set(fr * 0.95, ch, fr * 0.95);
    this.column.position.y = ch / 2;
    this.moteMat.uniforms.uHeight.value = ch * 1.1;
    this.moteMat.uniforms.uRadius.value = fr * 0.95;
    this.ringMat.uniforms.uColor.value.copy(aura);
    this.colMat.uniforms.uColor.value.copy(aura);
    this.moteMat.uniforms.uColor.value.copy(aura);
    this.pickables.push(this.ring);
    this.sync();
  }

  private mat(color: string, aura: THREE.Color, emissive: number) {
    const m = new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.15, emissive: aura, emissiveIntensity: emissive });
    this.bodyMats.push(m);
    return m;
  }

  setSelected(on: boolean) { this.ringMat.uniforms.uSelected.value = on ? 1 : 0; }

  sync() {
    this.group.position.set(this.data.x, (this.data.level ?? 0) * this.storyH + ((this.data.level ?? 0) > 0 ? 0.6 : 0), this.data.z);
    this.figure.rotation.y = this.data.rot;
  }

  tick(dt: number, t: number) {
    this.lift += (this.liftTarget - this.lift) * Math.min(1, dt * 14);
    this.figure.position.y = this.lift * this.square * 0.6 + Math.sin(t * 2 + this.bob) * 0.02 * this.square * this.lift;
  }

  dispose() {
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
    });
    this.bodyMats.forEach((m) => m.dispose());
    this.ringMat.dispose(); this.colMat.dispose(); this.moteMat.dispose();
  }
}
