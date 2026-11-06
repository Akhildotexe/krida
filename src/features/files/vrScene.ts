// My files' VR view: the playing <video> drawn around you with three.js, in the headset through WebXR (immersive-vr)
// or, off it, as a picture you drag to look around. Loaded only when the VR view opens (VrView.tsx imports it).
//
// - 180° and 360° are the inside of a sphere, a flat video a screen in the dark. One video texture serves both eyes:
//   each eye's mesh takes its half of the frame through its own UVs (vrLayout.eyeRegion), so an 8K frame uploads once.
// - In the headset each eye's mesh is on its own three.js layer (1 left, 2 right), which WebXR's eye cameras see; off
//   it the page's camera sees the left eye.
// - The controllers drive vrControls; the trigger (or a pinch) shows and hides the control panel, a canvas drawn as a
//   texture, or presses what its ray points at on it.
import {
  BufferGeometry, CanvasTexture, Float32BufferAttribute, Group, Line, LineBasicMaterial, LinearFilter, MathUtils, Mesh,
  MeshBasicMaterial, PerspectiveCamera, PlaneGeometry, Raycaster, Scene, SphereGeometry, SRGBColorSpace, Vector3,
  VideoTexture, WebGLRenderer, type Intersection, type Object3D, type XRTargetRaySpace,
} from "three";
import { eyeRegion, LAYOUTS, layoutLabel, sameLayout, type VrLayout } from "./vrLayout";
import { handOf, VrControls, type Hands } from "./vrControls";
import { formatTime } from "../../ui/format";

export type VrState = { presenting: boolean; yaw: number; pitch: number; size: number; panel: boolean; layout: VrLayout };

export type VrScene = {
  setLayout: (layout: VrLayout) => void;
  enterVr: () => Promise<void>;
  exitVr: () => void;
  dispose: () => void;
};

const RADIUS = 10;
const SCREEN_DISTANCE = 4;
const SCREEN_WIDTH = 4.2;

export function createVrScene({ container, video, title, layout: initial, onLayout, onState, onExit }: {
  container: HTMLElement;
  video: HTMLVideoElement;
  title: string;
  layout: VrLayout;
  onLayout: (layout: VrLayout) => void;
  /** Called whenever what the view shows changes: for the page, and for tests, which read it off the container. */
  onState?: (state: VrState) => void;
  /** The headset session ended (B, the Meta button, or taking it off). */
  onExit: () => void;
}): VrScene {
  const renderer = new WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.xr.enabled = true;
  renderer.xr.setReferenceSpaceType("local");
  container.appendChild(renderer.domElement);
  renderer.domElement.style.touchAction = "none";

  const scene = new Scene();
  const camera = new PerspectiveCamera(80, 1, 0.05, 200);
  // Off the headset the page's camera sees the left eye's layer as well as the shared one.
  camera.layers.enable(1);

  const texture = new VideoTexture(video);
  texture.colorSpace = SRGBColorSpace;
  texture.minFilter = LinearFilter;
  texture.generateMipmaps = false;
  // three.js takes a new frame only as one plays, so a paused video (or one seeked while paused) would stay black.
  const showFrame = () => {
    if (video.readyState >= video.HAVE_CURRENT_DATA) texture.needsUpdate = true;
  };
  showFrame();

  /** What turns, tilts and grows: the sphere or the screen. */
  const picture = new Group();
  scene.add(picture);
  let layout = initial;
  let yaw = 0;
  let pitch = 0;
  let size = 1;
  // Off the headset, where the page's camera looks (dragging moves the camera, not the picture).
  let lookYaw = 0;
  let lookPitch = 0;

  function eyeMesh(eye: "left" | "right" | "both") {
    const [u0, v0, us, vs] = eyeRegion(layout.stereo, eye === "right" ? "right" : "left");
    let geometry: BufferGeometry;
    if (layout.projection === "flat") {
      const frameAspect = video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : 16 / 9;
      const aspect = (frameAspect * us) / vs;
      geometry = new PlaneGeometry(SCREEN_WIDTH, SCREEN_WIDTH / aspect);
      geometry.translate(0, 0, -SCREEN_DISTANCE);
    } else {
      const half = layout.projection === "180";
      // A sphere seen from inside: mirrored, and turned so the middle of the frame is straight ahead (-z).
      geometry = new SphereGeometry(RADIUS, 96, 64, half ? Math.PI / 2 : 0, half ? Math.PI : Math.PI * 2);
      geometry.scale(-1, 1, 1);
      geometry.rotateY(-Math.PI / 2);
    }
    const uv = geometry.getAttribute("uv");
    const remapped = new Float32Array(uv.count * 2);
    for (let i = 0; i < uv.count; i++) {
      remapped[i * 2] = u0 + uv.getX(i) * us;
      remapped[i * 2 + 1] = v0 + uv.getY(i) * vs;
    }
    geometry.setAttribute("uv", new Float32BufferAttribute(remapped, 2));
    const mesh = new Mesh(geometry, new MeshBasicMaterial({ map: texture }));
    if (eye !== "both") mesh.layers.set(eye === "left" ? 1 : 2);
    return mesh;
  }

  function build() {
    for (const child of [...picture.children]) {
      picture.remove(child);
      (child as Mesh).geometry.dispose();
      ((child as Mesh).material as MeshBasicMaterial).dispose();
    }
    if (layout.stereo === "mono") picture.add(eyeMesh("both"));
    else picture.add(eyeMesh("left"), eyeMesh("right"));
    place();
  }

  function place() {
    picture.rotation.set(MathUtils.degToRad(pitch), MathUtils.degToRad(yaw), 0, "YXZ");
    // A flat screen grows; a sphere comes closer (its centre moves towards you), which reads as zooming in.
    if (layout.projection === "flat") {
      picture.scale.setScalar(size);
      picture.position.set(0, 0, 0);
    } else {
      picture.scale.setScalar(1);
      const forward = new Vector3(0, 0, -1).applyEuler(picture.rotation);
      picture.position.copy(forward.multiplyScalar(-(size - 1) * RADIUS * 0.45));
    }
    report();
  }

  // ----- the control panel: a canvas texture on a plane, shown in front of you with A or X

  const PANEL_W = 1200;
  const PANEL_H = 360;
  const canvas = document.createElement("canvas");
  canvas.width = PANEL_W;
  canvas.height = PANEL_H;
  const panelTexture = new CanvasTexture(canvas);
  panelTexture.colorSpace = SRGBColorSpace;
  const panel = new Mesh(new PlaneGeometry(1.2, 0.36), new MeshBasicMaterial({ map: panelTexture, transparent: true }));
  panel.visible = false;
  scene.add(panel);

  // A canvas can't use CSS variables, so it reads Krida's tokens off the page.
  const token = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const ink = { fg: token("--color-fg"), muted: token("--color-fg-muted"), faint: token("--color-fg-faint"), onAccent: token("--color-on-accent") };

  type Hit = { id: string; x: number; y: number; w: number; h: number };
  let hits: Hit[] = [];

  function drawPanel() {
    const g = canvas.getContext("2d")!;
    g.clearRect(0, 0, PANEL_W, PANEL_H);
    g.fillStyle = "oklch(0.17 0.008 60 / 0.92)";
    g.beginPath();
    g.roundRect(0, 0, PANEL_W, PANEL_H, 48);
    g.fill();
    g.fillStyle = ink.fg;
    g.font = "600 34px system-ui, sans-serif";
    g.textBaseline = "middle";
    g.fillText(title.length > 48 ? `${title.slice(0, 47)}…` : title, 48, 52);
    const time = `${formatTime(video.currentTime)} / ${formatTime(video.duration || 0)}`;
    g.font = "500 28px system-ui, sans-serif";
    g.fillStyle = ink.muted;
    g.textAlign = "right";
    g.fillText(time, PANEL_W - 48, 52);
    g.textAlign = "left";
    // The timeline: press anywhere on it to go there.
    const bar = { x: 48, y: 96, w: PANEL_W - 96, h: 36 };
    g.fillStyle = "oklch(1 0 0 / 0.18)";
    g.fillRect(bar.x, bar.y + 14, bar.w, 8);
    g.fillStyle = ink.fg;
    g.fillRect(bar.x, bar.y + 14, bar.w * (video.duration ? video.currentTime / video.duration : 0), 8);
    hits = [{ id: "timeline", ...bar }];
    const button = (id: string, label: string, x: number, y: number, h: number) => {
      const w = Math.max(96, g.measureText(label).width + 44);
      g.fillStyle = id === "play" ? ink.fg : "oklch(1 0 0 / 0.12)";
      g.beginPath();
      g.roundRect(x, y, w, h, h / 2);
      g.fill();
      g.fillStyle = id === "play" ? ink.onAccent : ink.fg;
      g.textAlign = "center";
      g.fillText(label, x + w / 2, y + h / 2 + 1);
      g.textAlign = "left";
      hits.push({ id, x, y, w, h });
      return x + w + 14;
    };
    g.font = "500 26px system-ui, sans-serif";
    let x = 48;
    for (const [id, label] of [["back", "−10 s"], ["play", video.paused ? "Play" : "Pause"], ["forward", "+10 s"]]) x = button(id, label, x, 160, 64);
    x += 40;
    for (const [id, label] of [["smaller", "Zoom out"], ["bigger", "Zoom in"], ["recenter", "Recentre"], ["exit", "Leave VR"]]) x = button(id, label, x, 160, 64);
    g.font = "500 24px system-ui, sans-serif";
    button("layout", `Picture: ${layoutLabel(layout)}`, 48, 250, 56);
    g.font = "400 21px system-ui, sans-serif";
    g.fillStyle = ink.faint;
    g.fillText("Stick: seek and zoom · Grip + stick: move · A: play · Stick click: recentre · B: leave", 48, 334);
    panelTexture.needsUpdate = true;
  }

  function showPanel(show: boolean) {
    panel.visible = show;
    if (show) {
      // In front of where you're looking, a little below eye level, facing you.
      const head = renderer.xr.isPresenting ? renderer.xr.getCamera() : camera;
      const forward = new Vector3(0, 0, -1).applyQuaternion(head.quaternion);
      forward.y = 0;
      forward.normalize();
      const at = new Vector3().setFromMatrixPosition(head.matrixWorld);
      panel.position.copy(at).addScaledVector(forward, 1.4).add(new Vector3(0, -0.45, 0));
      panel.lookAt(at.x, panel.position.y, at.z);
      drawPanel();
    }
    for (const c of controllers) c.ray.visible = show;
    report();
  }

  function press(id: string, u: number) {
    if (id === "timeline" && video.duration) video.currentTime = MathUtils.clamp(((u * PANEL_W - 48) / (PANEL_W - 96)) * video.duration, 0, video.duration - 1);
    else if (id === "back") seekBy(-10);
    else if (id === "forward") seekBy(10);
    else if (id === "play") togglePlay();
    else if (id === "layout") {
      const at = LAYOUTS.findIndex((l) => sameLayout(l.layout, layout));
      setLayout(LAYOUTS[(at + 1) % LAYOUTS.length].layout);
      onLayout(layout);
    } else if (id === "smaller") grow(-0.15);
    else if (id === "bigger") grow(0.15);
    else if (id === "recenter") recenter();
    else if (id === "exit") void renderer.xr.getSession()?.end();
    drawPanel();
  }

  // ----- controllers: a ray each, and select (trigger or pinch) to press or to play and pause

  const raycaster = new Raycaster();
  const controllers = [0, 1].map((i) => {
    const target = renderer.xr.getController(i) as XRTargetRaySpace;
    const ray = new Line(new BufferGeometry().setFromPoints([new Vector3(0, 0, 0), new Vector3(0, 0, -3)]), new LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6 }));
    ray.visible = false;
    target.add(ray);
    target.addEventListener("select", () => select(target));
    scene.add(target);
    return { target, ray };
  });

  function select(from: Object3D) {
    if (panel.visible) {
      raycaster.setFromXRController(from as XRTargetRaySpace);
      const [hit]: Intersection[] = raycaster.intersectObject(panel);
      if (hit?.uv) {
        const px = hit.uv.x * PANEL_W;
        const py = (1 - hit.uv.y) * PANEL_H;
        const button = hits.find((b) => px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h);
        if (button) press(button.id, hit.uv.x);
        return;
      }
    }
    showPanel(!panel.visible);
  }

  // ----- what the controls do

  const controls = new VrControls();
  const seekBy = (s: number) => {
    if (!video.duration) return;
    video.currentTime = MathUtils.clamp(video.currentTime + s, 0, Math.max(0, video.duration - 1));
  };
  const togglePlay = () => void (video.paused ? video.play().catch(() => {}) : video.pause());
  // Zoom: a flat screen grows or shrinks; a sphere's middle comes closer or goes further.
  const grow = (by: number) => {
    size = MathUtils.clamp(size * (1 + by), layout.projection === "flat" ? 0.35 : 0.6, layout.projection === "flat" ? 4 : 2);
    place();
  };
  function recenter() {
    const head = renderer.xr.isPresenting ? renderer.xr.getCamera() : camera;
    const forward = new Vector3(0, 0, -1).applyQuaternion(head.quaternion);
    yaw = MathUtils.radToDeg(Math.atan2(-forward.x, -forward.z));
    pitch = 0;
    place();
  }

  function readHands(): Hands {
    const hands: Hands = {};
    for (const source of renderer.xr.getSession()?.inputSources ?? []) {
      if (source.gamepad && (source.handedness === "left" || source.handedness === "right")) hands[source.handedness] = handOf(source.gamepad);
    }
    return hands;
  }

  let last = performance.now();
  let lastPanelDraw = 0;
  renderer.setAnimationLoop((now) => {
    const dt = Math.min(100, now - last);
    last = now;
    if (renderer.xr.isPresenting) {
      const act = controls.update(readHands(), now, dt);
      if (act.seek) seekBy(act.seek);
      if (act.turn) yaw += act.turn;
      if (act.tilt) pitch = MathUtils.clamp(pitch + act.tilt, -80, 80);
      if (act.zoom) grow(act.zoom);
      if (act.turn || act.tilt) place();
      if (act.recenter) recenter();
      if (act.playPause) togglePlay();
      if (act.exit) void renderer.xr.getSession()?.end();
    } else {
      camera.rotation.set(MathUtils.degToRad(lookPitch), MathUtils.degToRad(lookYaw), 0, "YXZ");
    }
    if (panel.visible && now - lastPanelDraw > 250) {
      lastPanelDraw = now;
      drawPanel();
    }
    renderer.render(scene, camera);
  });

  // ----- off the headset: drag to look around, wheel to resize

  let drag: { x: number; y: number } | null = null;
  const el = renderer.domElement;
  const down = (e: PointerEvent) => {
    drag = { x: e.clientX, y: e.clientY };
    el.setPointerCapture(e.pointerId);
  };
  const move = (e: PointerEvent) => {
    if (!drag) return;
    lookYaw += (e.clientX - drag.x) * 0.15;
    lookPitch = MathUtils.clamp(lookPitch + (e.clientY - drag.y) * 0.15, -85, 85);
    drag = { x: e.clientX, y: e.clientY };
  };
  const up = () => (drag = null);
  const wheel = (e: WheelEvent) => {
    e.preventDefault();
    grow(-e.deltaY / 1000);
  };
  el.addEventListener("pointerdown", down);
  el.addEventListener("pointermove", move);
  el.addEventListener("pointerup", up);
  el.addEventListener("wheel", wheel, { passive: false });

  const resize = () => {
    const { clientWidth: w, clientHeight: h } = container;
    if (!w || !h || renderer.xr.isPresenting) return;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(container);
  resize();

  // A flat screen's shape comes from the frame, which isn't known until the video has loaded.
  const loaded = () => layout.projection === "flat" && build();
  video.addEventListener("loadedmetadata", loaded);
  video.addEventListener("loadeddata", showFrame);
  video.addEventListener("seeked", showFrame);

  function report() {
    onState?.({ presenting: renderer.xr.isPresenting, yaw, pitch, size, panel: panel.visible, layout });
  }
  renderer.xr.addEventListener("sessionstart", report);
  renderer.xr.addEventListener("sessionend", () => {
    showPanel(false);
    report();
    onExit();
  });

  function setLayout(next: VrLayout) {
    layout = next;
    size = 1;
    build();
  }

  build();

  return {
    setLayout,
    async enterVr() {
      const session = await navigator.xr!.requestSession("immersive-vr", { optionalFeatures: ["local-floor", "hand-tracking"] });
      await renderer.xr.setSession(session);
      yaw = lookYaw = 0;
      pitch = lookPitch = 0;
      place();
      if (video.paused) void video.play().catch(() => {});
    },
    exitVr: () => void renderer.xr.getSession()?.end(),
    dispose() {
      renderer.setAnimationLoop(null);
      void renderer.xr.getSession()?.end();
      observer.disconnect();
      video.removeEventListener("loadedmetadata", loaded);
      video.removeEventListener("loadeddata", showFrame);
      video.removeEventListener("seeked", showFrame);
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("wheel", wheel);
      texture.dispose();
      panelTexture.dispose();
      renderer.dispose();
      el.remove();
    },
  };
}

