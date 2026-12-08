"use client";

import { PerformanceMonitor } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef, useState } from "react";
import { Vector2 } from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";

// The prototype's bloom shape; the theme sets only the strength.
const BLOOM_RADIUS = 0.6;
const BLOOM_THRESHOLD = 0.1;

/**
 * Renders the scene through an UnrealBloom pass at `strength`. While it is
 * mounted it takes over rendering from the Canvas (useFrame priority 1), so
 * mount it only when the theme has bloom. The composer and its passes are
 * rebuilt when the renderer, scene, camera, or strength changes, disposed
 * on unmount, and resized with the canvas and its pixel ratio.
 */
export function BloomPass({ strength }: { strength: number }): null {
  const gl = useThree((state) => state.gl);
  const scene = useThree((state) => state.scene);
  const camera = useThree((state) => state.camera);
  const get = useThree((state) => state.get);
  const width = useThree((state) => state.size.width);
  const height = useThree((state) => state.size.height);
  const dpr = useThree((state) => state.viewport.dpr);
  const composer = useRef<EffectComposer | null>(null);

  useEffect(() => {
    const { size, viewport } = get();
    const built = new EffectComposer(gl);
    const passes = [
      new RenderPass(scene, camera),
      new UnrealBloomPass(
        new Vector2(size.width, size.height),
        strength,
        BLOOM_RADIUS,
        BLOOM_THRESHOLD,
      ),
      new OutputPass(),
    ];
    for (const pass of passes) built.addPass(pass);
    built.setPixelRatio(viewport.dpr);
    built.setSize(size.width, size.height);
    composer.current = built;
    return () => {
      composer.current = null;
      for (const pass of passes) pass.dispose();
      built.dispose();
    };
  }, [gl, scene, camera, strength, get]);

  useEffect(() => {
    const current = composer.current;
    if (!current) return;
    current.setPixelRatio(dpr);
    current.setSize(width, height);
  }, [width, height, dpr]);

  useFrame((_, delta) => {
    composer.current?.render(delta);
  }, 1);

  return null;
}

// How long the scene gets to settle (node art drawn, portraits and fonts
// loaded, the layout's first flight) before its frame rate counts.
const SETTLE_MS = 2500;

/**
 * Watches the frame rate while bloom is on and calls `onDecline` when it
 * stays low. It starts watching only once the scene has settled, so a slow
 * first few seconds do not turn bloom off for the whole visit. Mount it
 * alongside BloomPass.
 */
export function BloomFrameRateCutoff({ onDecline }: { onDecline: () => void }) {
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(true), SETTLE_MS);
    return () => clearTimeout(timer);
  }, []);
  return settled ? <PerformanceMonitor onDecline={onDecline} /> : null;
}
