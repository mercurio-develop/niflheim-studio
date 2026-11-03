"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Html, TransformControls, useGLTF } from "@react-three/drei";
import * as THREE from "three";
import type { SceneAsset } from "@/lib/store";
import { cn } from "@/lib/utils";
import { CharacterCard } from "./character-card";
import { chip } from "./chip";
import { usePerFrame } from "./per-frame";

// One asset's model standing on the stage: scaled to its height, its base on the floor at `at`,
// turned about y (the model faces +z as Hunyuan3D makes it).
function Model(props: { url: string; asset: SceneAsset; picked: boolean; onPick?: () => void }) {
  const { scene } = useGLTF(props.url);
  const fit = useMemo(() => {
    const copy = scene.clone(true);
    // Unlit vertex colours, like the stage and the character card: the GLB's PBR material reads as
    // black metal without an environment.
    copy.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.material = new THREE.MeshBasicMaterial({ vertexColors: !!m.geometry.attributes.color, color: m.geometry.attributes.color ? 0xffffff : 0x9a968f });
    });
    const box = new THREE.Box3().setFromObject(copy);
    const size = box.getSize(new THREE.Vector3());
    const k = size.y > 0 ? 1 / size.y : 1;
    const centre = box.getCenter(new THREE.Vector3());
    copy.position.set(-centre.x * k, -box.min.y * k, -centre.z * k);
    copy.scale.setScalar(k);
    return copy;
  }, [scene]);
  const a = props.asset;
  return (
    <group position={a.at} rotation={[0, (a.turn * Math.PI) / 180, 0]} scale={a.height}>
      <primitive
        object={fit}
        onClick={
          props.onPick &&
          ((e: { delta: number; stopPropagation: () => void }) => {
            if (e.delta > 4) return;
            e.stopPropagation();
            props.onPick!();
          })
        }
      />
      {props.picked && (
        <mesh position={[0, 0.005, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.55, 0.62, 32]} />
          <meshBasicMaterial color="#fbbf24" side={THREE.DoubleSide} />
        </mesh>
      )}
    </group>
  );
}

function Card(props: { projectId: string; asset: SceneAsset; picked?: boolean; onPick?: () => void }) {
  const a = props.asset;
  return <CharacterCard cutouts={Object.fromEntries(Object.entries(a.cutouts!).map(([v, f]) => [v, `/api/files/${props.projectId}/${f}`]))} at={a.at!} height={a.height} turn={a.turn} picked={props.picked} onPick={props.onPick} />;
}

// The gizmo on whatever is picked on the stage, in one of three modes, as in Blender (keys G, R,
// S, or the buttons under it): Move, arrows along the floor (its height stays); Turn, the ring
// about y; Scale, any handle resizes it uniformly about its base, so it stays on the floor and its
// height (metres) follows. lift: an up arrow too, for an object off the ground (a butterfly, a lamp
// hung in the air). turn in degrees, as SceneAsset and Placement keep it.
type GizmoMode = "translate" | "rotate" | "scale";
const MODES: { mode: GizmoMode; key: string; label: string }[] = [
  { mode: "translate", key: "g", label: "Move" },
  { mode: "rotate", key: "r", label: "Turn" },
  { mode: "scale", key: "s", label: "Scale" },
];

export function FloorGizmo(props: { at: [number, number, number]; turn: number; height: number; lift?: boolean; onMove: (at: [number, number, number], turn: number, height: number) => void }) {
  // drei TransformControls on an anchor that sits where the pick is, turned and scaled like it.
  // The anchor follows props, so a slider or a saved value moves the gizmo too.
  const anchor = useRef<THREE.Group>(null);
  const [obj, setObj] = useState<THREE.Group | null>(null);
  const [mode, setMode] = useState<GizmoMode>("translate");
  const set = useCallback((g: THREE.Group | null) => {
    anchor.current = g;
    setObj(g);
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.metaKey || e.ctrlKey || e.altKey || t?.closest("input, textarea, select, [contenteditable=true]")) return;
      const m = MODES.find((x) => x.key === e.key.toLowerCase());
      if (m) setMode(m.mode);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  const onMove = usePerFrame(props.onMove);
  const read = () => {
    const g = anchor.current;
    if (!g) return;
    // Uniform: whichever axis the drag moved furthest gives the new height, and all three take it.
    const s = [g.scale.x, g.scale.y, g.scale.z].reduce((a, b) => (Math.abs(b - props.height) > Math.abs(a - props.height) ? b : a));
    const height = Math.min(50, Math.max(0.05, Math.round(s * 100) / 100));
    g.scale.setScalar(height);
    onMove([g.position.x, props.lift ? g.position.y : props.at[1], g.position.z], Math.round((g.rotation.y * 180) / Math.PI), height);
  };
  return (
    <>
      <group ref={set} position={props.at} rotation={[0, (props.turn * Math.PI) / 180, 0]} scale={props.height} />
      {obj && <TransformControls key={mode} object={obj} mode={mode} space={mode === "translate" ? "world" : "local"} showX={mode !== "rotate"} showY={mode !== "translate" || !!props.lift} showZ={mode !== "rotate"} size={mode === "rotate" ? 0.6 : 1} onObjectChange={read} />}
      <Html position={props.at} center zIndexRange={[20, 0]}>
        <div role="toolbar" aria-label="Gizmo mode" className="flex gap-1 pt-16">
          {MODES.map((m) => (
            <button key={m.mode} type="button" aria-pressed={mode === m.mode} aria-keyshortcuts={m.key.toUpperCase()} title={`${m.label} (${m.key.toUpperCase()})`} className={cn(chip(mode === m.mode), "whitespace-nowrap", mode !== m.mode && "bg-background/80 backdrop-blur")} onClick={() => setMode(m.mode)}>
              {m.label}
            </button>
          ))}
        </div>
      </Html>
    </>
  );
}

// A cast member (a character asset) is a card, like the main character; an object, its model.
export const assetReady = (a: SceneAsset) => (a.kind === "character" ? ["front", "threequarter", "side", "back"].every((v) => a.cutouts?.[v as "front"]) : !!a.glb);

// The scene's assets that are made and have a spot. With onPick a click selects one (a model or a
// character card); the selected one carries the floor gizmo (onMove gives its new base point, turn
// and height).
// wait: no Suspense of its own, so the viewer waits for the models before it draws (keyframes).
export function SceneAssets(props: { projectId: string; assets: SceneAsset[]; wait?: boolean; picked?: string | null; onPick?: (id: string) => void; onMove?: (id: string, at: [number, number, number], turn: number, height: number) => void }) {
  return (
    <>
      {props.assets.map((a) =>
        assetReady(a) && a.at ? (
          <group key={a.id}>
            {a.kind === "character" ? (
              props.wait ? (
                <Card projectId={props.projectId} asset={a} />
              ) : (
                <Suspense fallback={null}>
                  <Card projectId={props.projectId} asset={a} picked={a.id === props.picked} onPick={props.onPick && (() => props.onPick!(a.id))} />
                </Suspense>
              )
            ) : props.wait ? (
              <Model url={`/api/files/${props.projectId}/${a.glb}`} asset={a} picked={false} />
            ) : (
              <Suspense fallback={null}>
                <Model url={`/api/files/${props.projectId}/${a.glb}`} asset={a} picked={a.id === props.picked} onPick={props.onPick && (() => props.onPick!(a.id))} />
              </Suspense>
            )}
            {a.id === props.picked && props.onMove && <FloorGizmo at={a.at} turn={a.turn} height={a.height} lift={a.kind !== "character"} onMove={(at, turn, height) => props.onMove!(a.id, at, turn, height)} />}
          </group>
        ) : null,
      )}
    </>
  );
}
