import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { clamp, type CameraBasis } from './presets';
import {
  WILDLIFE_SPECIES,
  WILDLIFE_SPECIES_MAP,
  computeWildlifeGroupViewPoses,
  createAltitudeWildlifeState,
  stepAltitudeWildlife,
  type AltitudeWildlifeState,
  type WildlifeGroupState,
  type WildlifeSpeciesId,
} from './altitudeWildlife';
import type { FlightState } from './types';

// Pre-allocated scratch vectors/matrices (zero GC in render loop)
const _wBasisX = new THREE.Vector3();
const _wBasisY = new THREE.Vector3();
const _wBasisZ = new THREE.Vector3();
const _wMat4 = new THREE.Matrix4();

interface LoadedSpeciesTemplate {
  scene: THREE.Object3D;
  clips: THREE.AnimationClip[];
  isSkinned: boolean;
}

interface PooledCreatureSlot {
  /** Outer transform aligned to camera-view world orientation (local -Z = forward) */
  anchor: THREE.Group;
  /** Cloned GLB model rotated +PI around Y so native +Z nose faces local -Z forward */
  model: THREE.Object3D;
  mixer: THREE.AnimationMixer;
  action: THREE.AnimationAction | null;
  phaseApplied: boolean;
}

export interface WildlifeRenderSummary {
  visible: boolean;
  /** Closest visible wildlife group (used by FS_COMPOSITE for foreground cloud occlusion!) */
  nearestVisibleGroup: WildlifeGroupState | null;
  /** Active Cloud Blue Whale if present (can carve subtle cloud wake when breaching!) */
  activeWhale: WildlifeGroupState | null;
}

/**
 * Manages real high-precision animated GLB wildlife across distinct altitude strata:
 *  - Valley Macaws (Parrot.glb)          450m – 3,000m
 *  - Cloud-Rim Storks (Stork.glb)      1,800m – 5,800m
 *  - Alpine Flamingos (Flamingo.glb)   3,200m – 7,800m
 *  - Cloud Blue Whale (blue-whale.glb) 5,800m – 14,500m
 */
export class AltitudeWildlifeRenderer {
  public readonly root: THREE.Group;
  private state: AltitudeWildlifeState;
  private loader: GLTFLoader;
  private templates = new Map<WildlifeSpeciesId, LoadedSpeciesTemplate>();
  private pools = new Map<WildlifeSpeciesId, PooledCreatureSlot[]>();
  private disposed = false;

  constructor(maxAniso: number) {
    this.root = new THREE.Group();
    this.state = createAltitudeWildlifeState();
    this.loader = new GLTFLoader();

    // Asynchronously load all 4 bundled GLB models from ./models/ (100% offline & GitHub Pages safe)
    for (const spec of WILDLIFE_SPECIES) {
      this.loadSpeciesModel(spec.id, spec.modelPath, spec.flockSize, maxAniso);
    }
  }

  private loadSpeciesModel(
    speciesId: WildlifeSpeciesId,
    url: string,
    poolSize: number,
    maxAniso: number,
  ) {
    this.loader.load(
      url,
      (gltf) => {
        if (this.disposed) {
          this.disposeObject(gltf.scene);
          return;
        }

        let isSkinned = false;
        gltf.scene.traverse((child) => {
          if ((child as THREE.SkinnedMesh).isSkinnedMesh) {
            isSkinned = true;
          }
          if ((child as THREE.Mesh).isMesh) {
            const mesh = child as THREE.Mesh;
            mesh.frustumCulled = false;
            mesh.castShadow = false;
            mesh.receiveShadow = false;
            const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
            for (const m of mats) {
              if (!m) continue;
              const std = m as THREE.MeshStandardMaterial;
              if (std.map) {
                std.map.colorSpace = THREE.SRGBColorSpace;
                std.map.anisotropy = Math.min(8, maxAniso);
              }
              if (typeof std.roughness === 'number') {
                // Keep PBR shading lively under bright alpine sunlight & twilight rim lighting
                std.roughness = speciesId === 'cloud_whale' ? clamp(std.roughness, 0.38, 0.62) : clamp(std.roughness, 0.45, 0.78);
              }
              if ('envMapIntensity' in std) {
                std.envMapIntensity = speciesId === 'cloud_whale' ? 1.15 : 1.05;
              }
              // Replace short-range aircraft fog with crisp aerial clarity matching mountain & Kun viewing scales
              std.fog = false;
              if (speciesId === 'cloud_whale') {
                std.side = THREE.FrontSide;
              }
              std.needsUpdate = true;
            }
          }
        });

        const template: LoadedSpeciesTemplate = {
          scene: gltf.scene,
          clips: gltf.animations ?? [],
          isSkinned,
        };
        this.templates.set(speciesId, template);

        // Pre-instantiate reusable flock pool (zero runtime allocation during flight!)
        const slots: PooledCreatureSlot[] = [];
        for (let i = 0; i < poolSize; i++) {
          const anchor = new THREE.Group();
          anchor.visible = false;

          // Single skinned Cloud Blue Whale uses the original rigged hierarchy directly;
          // multi-member flocks clone cleanly (SkeletonUtils for skinned, .clone(true) for morph birds)
          const model =
            poolSize === 1
              ? gltf.scene
              : isSkinned
                ? SkeletonUtils.clone(gltf.scene)
                : gltf.scene.clone(true);

          // All 4 verified GLBs (Parrot, Stork, Flamingo, blue-whale) face +Z natively -> rotate PI to align with local -Z forward!
          model.rotation.y = Math.PI;
          model.traverse((obj) => {
            if ((obj as THREE.Mesh).isMesh) {
              obj.frustumCulled = false;
            }
          });

          anchor.add(model);
          this.root.add(anchor);

          const mixer = new THREE.AnimationMixer(model);
          let action: THREE.AnimationAction | null = null;
          if (template.clips.length > 0) {
            action = mixer.clipAction(template.clips[0]);
            action.play();
          }

          slots.push({
            anchor,
            model,
            mixer,
            action,
            phaseApplied: false,
          });
        }
        this.pools.set(speciesId, slots);
      },
      undefined,
      (err) => {
        console.warn(`[Wildlife] Failed to load ${url}:`, err);
      },
    );
  }

  public getState(): AltitudeWildlifeState {
    return this.state;
  }

  public update(
    dt: number,
    flight: FlightState,
    basis: CameraBasis,
    tan: [number, number],
    enabled: boolean,
    paused: boolean,
    localTerrainM = 0,
    terrainHeightAt?: (x: number, z: number) => number,
  ): WildlifeRenderSummary {
    if (!enabled) {
      this.root.visible = false;
      this.hideAllSlots();
      this.state = stepAltitudeWildlife(
        this.state,
        flight,
        basis,
        dt,
        false,
        paused,
        Math.random,
        localTerrainM,
        terrainHeightAt,
      );
      return { visible: false, nearestVisibleGroup: null, activeWhale: null };
    }

    this.root.visible = true;
    this.state = stepAltitudeWildlife(
      this.state,
      flight,
      basis,
      dt,
      true,
      paused,
      Math.random,
      localTerrainM,
      terrainHeightAt,
    );

    this.hideAllSlots();

    let anyVisible = false;
    let nearestVisibleGroup: WildlifeGroupState | null = null;
    let nearestDist = Infinity;
    let activeWhale: WildlifeGroupState | null = null;

    const animDt = paused ? 0 : clamp(dt, 0, 0.1);

    for (const group of this.state.groups) {
      if (group.species === 'cloud_whale' && group.active && group.visibilityAlpha > 0.02) {
        activeWhale = group;
      }

      const slots = this.pools.get(group.species);
      if (!slots || slots.length === 0) continue;

      const spec = WILDLIFE_SPECIES_MAP[group.species];
      const poses = computeWildlifeGroupViewPoses(group, flight, basis, tan);

      let groupHasVisible = false;
      let groupMinDist = Infinity;

      const minLensDist = group.species === 'cloud_whale' ? 105 : 32;
      for (let i = 0; i < Math.min(slots.length, poses.length); i++) {
        const slot = slots[i];
        const pose = poses[i];
        if (!pose.inView || pose.distanceM < minLensDist) continue;

        anyVisible = true;
        groupHasVisible = true;
        if (pose.distanceM < groupMinDist) groupMinDist = pose.distanceM;

        slot.anchor.visible = true;
        slot.anchor.position.set(pose.viewPos[0], pose.viewPos[1], pose.viewPos[2]);

        _wBasisZ.set(-pose.viewFwd[0], -pose.viewFwd[1], -pose.viewFwd[2]).normalize();
        _wBasisY.set(pose.viewUp[0], pose.viewUp[1], pose.viewUp[2]).normalize();
        _wBasisX.crossVectors(_wBasisY, _wBasisZ);
        if (_wBasisX.lengthSq() < 1e-6) {
          _wBasisX.set(1, 0, 0);
        } else {
          _wBasisX.normalize();
        }
        _wBasisY.crossVectors(_wBasisZ, _wBasisX).normalize();
        _wMat4.makeBasis(_wBasisX, _wBasisY, _wBasisZ);
        slot.anchor.quaternion.setFromRotationMatrix(_wMat4);
        slot.anchor.scale.setScalar(pose.scale);

        if (slot.action) {
          if (!slot.phaseApplied) {
            slot.action.time = pose.phaseOffsetS;
            slot.phaseApplied = true;
          }
          slot.action.timeScale = spec.animTimeScale;
        }
        slot.mixer.update(animDt);
      }

      if (groupHasVisible && groupMinDist < nearestDist) {
        nearestDist = groupMinDist;
        nearestVisibleGroup = group;
      }
    }

    return {
      visible: anyVisible,
      nearestVisibleGroup,
      activeWhale,
    };
  }

  private hideAllSlots() {
    for (const slots of this.pools.values()) {
      for (const s of slots) {
        s.anchor.visible = false;
      }
    }
  }

  private disposeObject(obj: THREE.Object3D) {
    obj.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const mesh = child as THREE.Mesh;
        mesh.geometry?.dispose();
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          if (!m) continue;
          const std = m as THREE.MeshStandardMaterial;
          std.map?.dispose();
          std.normalMap?.dispose();
          std.roughnessMap?.dispose();
          std.metalnessMap?.dispose();
          m.dispose();
        }
      }
    });
  }

  public dispose() {
    this.disposed = true;
    for (const slots of this.pools.values()) {
      for (const s of slots) {
        s.mixer.stopAllAction();
      }
    }
    this.pools.clear();
    for (const tpl of this.templates.values()) {
      this.disposeObject(tpl.scene);
    }
    this.templates.clear();
  }
}
