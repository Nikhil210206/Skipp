"use client";

import { useEffect, useRef } from "react";
import { prefersReducedMotion } from "@/lib/motion";

/**
 * THE GLASS. One real piece of glass per screen, from Nikhil's Style 2: a soft
 * pebble that bends whatever is under it, splits colour slightly at its edge,
 * and carries a fresnel rim and two speculars. It drifts and leans as the page
 * scrolls, and it can be PICKED UP: drag it anywhere in its box and it stays
 * where you leave it (for this visit), so it is never stuck over something
 * you want to read. It used to chase the cursor and the finger instead, which
 * on a phone meant a tap anywhere dragged the glass straight onto the figure.
 *
 * **It is a lens over the real page, not a picture of it.** The canvas is
 * transparent everywhere except inside the pebble, so every word outside the
 * glass is the crisp DOM text it always was. Only what the glass refracts is
 * drawn here, from a texture painted to match the box underneath: its ground,
 * its glows, its text (character by character at the DOM's own positions) and
 * anything marked `data-glass-paint`. The refraction hides any small mismatch,
 * because nothing inside a lens lines up with the world outside it anyway.
 *
 * It is cheap by construction. No ray march: a 2D rounded box distance field
 * gives the edge, its gradient and a circular bevel give the normal, and each
 * pixel is one field lookup and three texture reads. Rendered at 0.8x device
 * pixels, only while it is on screen and the tab is visible. Reduced motion
 * draws one still frame. Without WebGL the canvas hides and the page is just
 * the page: the figure and the glow are DOM, so nothing is lost but the glass.
 */

export type Glow = {
  /** Centre, in percent of the box. */
  x: number;
  y: number;
  /** Radii, in percent of the box's width and height. */
  rx: number;
  ry: number;
  /** A CSS custom property holding the colour, such as "--glow-warm". */
  color: string;
};

/** The same glows as a CSS background, so the DOM and the texture agree. */
export function glowBackground(glows: Glow[]): string {
  return glows
    .map((g) => `radial-gradient(${g.rx}% ${g.ry}% at ${g.x}% ${g.y}%, var(${g.color}), transparent)`)
    .join(", ");
}

type Shape = {
  /** Half width and half height, as fractions of the host's width. */
  hw: number;
  hh: number;
  /** Corner radius as a fraction of the smaller half extent. */
  round: number;
  /** Resting centre, as fractions of the host's width and height. */
  x: number;
  y: number;
  /** How far it wanders while idle, as fractions of the host's width. */
  drift: number;
};

const VERT = `attribute vec2 aPos;varying vec2 vUv;void main(){vUv=aPos*0.5+0.5;gl_Position=vec4(aPos,0.,1.);}`;

const FRAG = `precision highp float;
uniform sampler2D uTex;
uniform vec2 uRes;
uniform vec2 uC;
uniform vec2 uHalf;
uniform float uR;
uniform float uAng;
uniform vec2 uTilt;
uniform float uNight;
varying vec2 vUv;
float box(vec2 p, vec2 b, float r){vec2 q=abs(p)-b+r;return length(max(q,0.))+min(max(q.x,q.y),0.)-r;}
void main(){
  vec2 frag=vec2(vUv.x,1.-vUv.y)*uRes;
  vec2 p=frag-uC;
  float c=cos(uAng),s=sin(uAng);
  vec2 q=mat2(c,-s,s,c)*p;
  float d=box(q,uHalf,uR);
  if(d>2.){gl_FragColor=vec4(0.);return;}
  float aa=1.-smoothstep(-1.,1.,d);
  float bevel=min(uHalf.x,uHalf.y)*0.5;
  float k=1.-clamp(-d/bevel,0.,1.);
  vec2 g=vec2(box(q+vec2(1.,0.),uHalf,uR)-box(q-vec2(1.,0.),uHalf,uR),box(q+vec2(0.,1.),uHalf,uR)-box(q-vec2(0.,1.),uHalf,uR));
  g=length(g)>0.?normalize(g):vec2(0.);
  g=mat2(c,s,-s,c)*g;
  float slope=k/sqrt(max(1.-k*k,0.03));
  vec3 n=normalize(vec3(g*min(slope,4.)*0.55+uTilt*0.18,1.));
  float m=min(uHalf.x,uHalf.y);
  vec2 base=uC+p*0.88+uTilt*m*0.22;
  vec2 bend=-n.xy*m*0.42;
  vec3 col;
  col.r=texture2D(uTex,(base+bend)/uRes).r;
  col.g=texture2D(uTex,(base+bend*1.04)/uRes).g;
  col.b=texture2D(uTex,(base+bend*1.08)/uRes).b;
  vec3 V=vec3(0.,0.,1.);
  vec3 L1=normalize(vec3(-.55,-.65,.55));
  vec3 L2=normalize(vec3(.6,.7,.45));
  float fres=pow(k,2.6);
  col=mix(col,vec3(1.),fres*(.32+.28*uNight));
  col+=dot(n,L1)*.05-.03;
  col+=pow(max(dot(n,normalize(L1+V)),0.),110.)*(.85+.15*uNight);
  col+=pow(max(dot(n,normalize(L2+V)),0.),36.)*.28;
  col=mix(col,vec3(1.),.035);
  gl_FragColor=vec4(clamp(col,0.,1.)*aa,aa);
}`;

/** Parses "24px" or "50%" against a box, for the texture's clip. */
function radiusOf(style: CSSStyleDeclaration, w: number, h: number): number {
  const v = style.borderTopLeftRadius.split(" ")[0] ?? "0";
  if (v.endsWith("%")) return (parseFloat(v) / 100) * Math.min(w, h);
  return Math.min(parseFloat(v) || 0, Math.min(w, h) / 2);
}

/** The opacity an element is really drawn at, up to (not including) the host. */
function opacityOf(el: Element, host: Element): number {
  let o = 1;
  for (let n: Element | null = el; n && n !== host; n = n.parentElement) {
    o *= Number(getComputedStyle(n).opacity) || 0;
    if (o === 0) return 0;
  }
  return o;
}

/** A colour with its alpha at zero, for a gradient that fades to nothing. */
function clear(ctx: CanvasRenderingContext2D, color: string): string {
  ctx.fillStyle = color;
  const solid = ctx.fillStyle;
  if (solid.startsWith("#")) {
    const n = parseInt(solid.slice(1), 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},0)`;
  }
  return solid.replace(/rgba?\(([^,]+),([^,]+),([^,)]+)(,[^)]+)?\)/, "rgba($1,$2,$3,0)");
}

/**
 * Paints the box under the glass into a 2D canvas: the page's ground, the
 * host's own ground clipped to its corners, its glows, every marked fill, and
 * its text a character at a time.
 */
function paint(
  ctx: CanvasRenderingContext2D,
  host: HTMLElement,
  scale: number,
  glows: Glow[],
  ground: string,
) {
  const r = host.getBoundingClientRect();
  const W = r.width;
  const H = r.height;
  const hs = getComputedStyle(host);
  const root = getComputedStyle(document.documentElement);
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = root.getPropertyValue("--color-ink-0").trim() || "#000";
  ctx.fillRect(0, 0, W, H);

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(0, 0, W, H, radiusOf(hs, W, H));
  ctx.clip();
  ctx.fillStyle = root.getPropertyValue(ground).trim() || ctx.fillStyle;
  ctx.fillRect(0, 0, W, H);
  for (const g of glows) {
    const c = root.getPropertyValue(g.color).trim();
    if (!c) continue;
    ctx.save();
    ctx.translate((g.x / 100) * W, (g.y / 100) * H);
    ctx.scale((g.rx / 100) * W, (g.ry / 100) * H);
    const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    grad.addColorStop(0, c);
    grad.addColorStop(1, clear(ctx, c));
    ctx.fillStyle = grad;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  }
  ctx.restore();

  for (const el of host.querySelectorAll<HTMLElement>("[data-glass-paint]")) {
    const a = opacityOf(el, host);
    if (a === 0) continue;
    const b = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    ctx.globalAlpha = a;
    ctx.fillStyle = s.backgroundColor;
    ctx.beginPath();
    ctx.roundRect(b.left - r.left, b.top - r.top, b.width, b.height, radiusOf(s, b.width, b.height));
    ctx.fill();
  }

  const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.nodeValue ?? "";
    const el = node.parentElement;
    if (!el || !text.trim()) continue;
    const a = opacityOf(el, host);
    if (a === 0) continue;
    const s = getComputedStyle(el);
    ctx.globalAlpha = a;
    ctx.fillStyle = s.color;
    ctx.font = `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
    const asc = ctx.measureText("0").fontBoundingBoxAscent;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (ch === " " || ch === "\n") continue;
      range.setStart(node, i);
      range.setEnd(node, i + 1);
      const b = range.getBoundingClientRect();
      if (b.width === 0) continue;
      ctx.fillText(ch, b.left - r.left, b.top - r.top + asc);
    }
  }
  ctx.globalAlpha = 1;
}

/** Where each lens was left this visit, as fractions of its box. */
const parked = new Map<string, { fx: number; fy: number }>();

export default function GlassLens({
  shape,
  glows,
  ground = "--color-ink-0",
  id,
}: {
  shape: Shape;
  glows: Glow[];
  /** The custom property holding the host's own ground. */
  ground?: string;
  /** Names the lens, so where it was dragged to survives a tab change. */
  id?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const handleRef = useRef<HTMLDivElement>(null);
  // Read inside the effect without making it rebuild the context.
  const config = useRef({ shape, glows, ground });
  useEffect(() => {
    config.current = { shape, glows, ground };
  });

  useEffect(() => {
    const cv = ref.current;
    const handle = handleRef.current;
    const host = cv?.parentElement;
    if (!cv || !host || !handle) return;
    const gl = cv.getContext("webgl", { premultipliedAlpha: true, antialias: false, alpha: true });
    const tex2d = document.createElement("canvas").getContext("2d");
    if (!gl || !tex2d) {
      cv.style.display = "none";
      return;
    }

    const compile = (type: number, src: string) => {
      const sh = gl.createShader(type)!;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (process.env.NODE_ENV !== "production" && !gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        console.warn("GlassLens: shader did not compile", gl.getShaderInfoLog(sh));
      }
      return sh;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      if (process.env.NODE_ENV !== "production") {
        console.warn("GlassLens: shader did not link", gl.getProgramInfoLog(prog));
      }
      cv.style.display = "none";
      return;
    }
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(prog, "aPos");
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
    const u = (n: string) => gl.getUniformLocation(prog, n);
    const U = {
      res: u("uRes"),
      c: u("uC"),
      half: u("uHalf"),
      r: u("uR"),
      ang: u("uAng"),
      tilt: u("uTilt"),
      night: u("uNight"),
    };
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    const reduced = prefersReducedMotion();
    let W = 0;
    let H = 0;
    let glScale = 1;
    let dirty = true;
    let lost = false;
    let visible = true;
    let raf = 0;
    const born = performance.now();

    const fit = () => {
      const b = host.getBoundingClientRect();
      W = b.width;
      H = b.height;
      const dpr = window.devicePixelRatio || 1;
      glScale = Math.max(1, dpr * 0.8);
      cv.width = Math.max(1, Math.round(W * glScale));
      cv.height = Math.max(1, Math.round(H * glScale));
      const ts = Math.min(2, dpr);
      tex2d.canvas.width = Math.max(1, Math.round(W * ts));
      tex2d.canvas.height = Math.max(1, Math.round(H * ts));
      gl.viewport(0, 0, cv.width, cv.height);
      dirty = true;
    };

    const upload = () => {
      const { glows: gs, ground: gr } = config.current;
      paint(tex2d, host, tex2d.canvas.width / Math.max(1, W), gs, gr);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, tex2d.canvas);
      dirty = false;
    };

    // Where the glass is, in CSS px, and how it leans.
    const pos = { x: 0, y: 0 };
    const vel = { x: 0, y: 0 };
    let placed = false;
    // Being carried: the finger's point, less where on the glass it took hold.
    let drag: { x: number; y: number; ox: number; oy: number; id: number } | null = null;
    const park = id ? parked.get(id) : undefined;
    let rest = park ? { ...park } : null;

    const draw = (t: number) => {
      const { shape: sh } = config.current;
      const hw = sh.hw * W;
      const hh = sh.hh * W;
      const restX = (rest?.fx ?? sh.x) * W;
      const restY = (rest?.fy ?? sh.y) * H;
      const amp = sh.drift * W;
      let tx = restX + (reduced ? 0 : Math.sin(t * 0.00031) * amp);
      let ty = restY + (reduced ? 0 : Math.cos(t * 0.00023) * amp * 0.7);
      if (drag) {
        tx = drag.x - drag.ox;
        ty = drag.y - drag.oy;
      }
      // Kept inside the host, so the texture always has something to bend.
      tx = Math.min(W - hw * 0.92, Math.max(hw * 0.92, tx));
      ty = Math.min(H - hh * 0.92, Math.max(hh * 0.92, ty));
      if (!placed || reduced) {
        pos.x = tx;
        pos.y = ty;
        placed = true;
      }
      // Carried, it keeps up with the finger; left alone, it drifts lazily.
      const k = drag ? 0.35 : 0.06;
      const nx = pos.x + (tx - pos.x) * k;
      const ny = pos.y + (ty - pos.y) * k;
      vel.x = vel.x * 0.85 + (nx - pos.x) * 0.15;
      vel.y = vel.y * 0.85 + (ny - pos.y) * 0.15;
      pos.x = nx;
      pos.y = ny;
      const lean = reduced ? 0 : Math.min(1, Math.max(-1, window.scrollY / 400));
      const tiltX = Math.max(-1, Math.min(1, vel.x * 0.35));
      const tiltY = Math.max(-1, Math.min(1, vel.y * 0.35 + lean * 0.6));
      const ang = reduced ? -0.08 : Math.sin(t * 0.00019) * 0.14 + tiltX * 0.18 - 0.06;
      const night = document.documentElement.dataset.glass === "night" ? 1 : 0;

      gl.uniform2f(U.res, cv.width, cv.height);
      gl.uniform2f(U.c, pos.x * glScale, pos.y * glScale);
      gl.uniform2f(U.half, hw * glScale, hh * glScale);
      gl.uniform1f(U.r, Math.min(hw, hh) * sh.round * glScale);
      gl.uniform1f(U.ang, ang);
      gl.uniform2f(U.tilt, tiltX, tiltY);
      gl.uniform1f(U.night, night);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      // The handle you take hold of rides on the glass.
      handle.style.transform = `translate3d(${pos.x - hw}px,${pos.y - hh}px,0)`;
      handle.style.width = `${hw * 2}px`;
      handle.style.height = `${hh * 2}px`;
    };

    const frame = (t: number) => {
      raf = 0;
      if (lost) return;
      // While the screen is still arriving (its entrance, the figure counting
      // up) the texture follows every frame; after that, only when told to.
      if (dirty || t - born < 1600) upload();
      draw(t);
      if ((!reduced || drag) && visible && !document.hidden) raf = requestAnimationFrame(frame);
    };
    const kick = () => {
      if (!raf && !lost) raf = requestAnimationFrame(frame);
    };

    fit();
    kick();

    const ro = new ResizeObserver(() => {
      fit();
      kick();
    });
    ro.observe(host);
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      if (visible) kick();
    });
    io.observe(host);
    const onVis = () => {
      if (!document.hidden) kick();
    };
    document.addEventListener("visibilitychange", onVis);
    // Text changing under the glass (the figure counting, a refresh), or the
    // mood changing the colours, repaints the texture.
    const markDirty = () => {
      dirty = true;
      kick();
    };
    const mo = new MutationObserver(markDirty);
    mo.observe(host, { subtree: true, childList: true, characterData: true });
    const mood = new MutationObserver(markDirty);
    mood.observe(document.documentElement, { attributes: true, attributeFilter: ["data-glass", "data-theme"] });
    void document.fonts?.ready.then(markDirty);
    const onScroll = () => kick();
    window.addEventListener("scroll", onScroll, { passive: true });

    // Pick it up, carry it, put it down. Only a touch that starts ON the
    // glass takes it, so the rest of the box still scrolls the page.
    const local = (e: PointerEvent) => {
      const b = host.getBoundingClientRect();
      return { x: e.clientX - b.left, y: e.clientY - b.top };
    };
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const p = local(e);
      drag = { x: p.x, y: p.y, ox: p.x - pos.x, oy: p.y - pos.y, id: e.pointerId };
      try {
        handle.setPointerCapture(e.pointerId);
      } catch {
        /* a synthetic pointer cannot be captured; the drag still works */
      }
      handle.dataset.grabbing = "";
      e.preventDefault();
      kick();
    };
    const onMove = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      const p = local(e);
      drag.x = p.x;
      drag.y = p.y;
      kick();
    };
    const onUp = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      const { shape: sh } = config.current;
      const hw = sh.hw * W;
      const hh = sh.hh * W;
      const x = Math.min(W - hw * 0.92, Math.max(hw * 0.92, drag.x - drag.ox));
      const y = Math.min(H - hh * 0.92, Math.max(hh * 0.92, drag.y - drag.oy));
      rest = { fx: x / Math.max(1, W), fy: y / Math.max(1, H) };
      if (id) parked.set(id, rest);
      drag = null;
      delete handle.dataset.grabbing;
      kick();
    };
    handle.addEventListener("pointerdown", onDown);
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onUp);
    handle.addEventListener("pointercancel", onUp);

    const onLost = (e: Event) => {
      e.preventDefault();
      lost = true;
      cv.style.display = "none";
    };
    cv.addEventListener("webglcontextlost", onLost);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      mo.disconnect();
      mood.disconnect();
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("scroll", onScroll);
      handle.removeEventListener("pointerdown", onDown);
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onUp);
      handle.removeEventListener("pointercancel", onUp);
      cv.removeEventListener("webglcontextlost", onLost);
      // Free what was made, but NEVER lose the context here. A canvas hands
      // back the same context on every getContext call, so a remount (React
      // runs effects twice in development) got a dead one and the glass
      // quietly hid itself. The context goes when the canvas does.
      gl.deleteTexture(texture);
      gl.deleteBuffer(buf);
      gl.deleteProgram(prog);
    };
  }, [id]);

  return (
    <>
      <canvas
        ref={ref}
        aria-hidden
        data-glass-lens
        className="pointer-events-none absolute inset-0 z-10 size-full"
      />
      {/* What you take hold of: invisible, the glass's own size, riding on
          it. `touch-action: none` so a drag that starts here moves the glass
          and not the page. */}
      <div
        ref={handleRef}
        aria-hidden
        data-lens-handle
        className="absolute left-0 top-0 z-20 cursor-grab rounded-full [touch-action:none] data-[grabbing]:cursor-grabbing"
      />
    </>
  );
}
