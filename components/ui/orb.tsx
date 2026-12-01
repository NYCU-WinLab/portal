"use client"

import * as React from "react"
import { cn } from "@/lib/utils"

export type OrbState = "idle" | "listening" | "thinking" | "speaking"

// A glowing orb for a voice assistant: a rim of primary light that bleeds
// inward, wobbles more as the assistant gets busier, and swells with the
// voice. One WebGL quad; the color comes from the canvas's own text-primary,
// so it follows the theme. The frame loop stops off screen and in a hidden
// tab, and draws one still frame when the system asks for reduced motion.
const fragment = `#version 300 es
precision highp float;
uniform vec2 uRes;
uniform float uTime, uE, uV;
uniform vec3 uA, uB, uC;
out vec4 fc;
const float TAU = 6.2831853;
float hash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float noise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}
void main() {
  vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / min(uRes.x, uRes.y) * 2.0;
  float l = length(p), a = atan(p.y, p.x);
  vec2 q = vec2(cos(a), sin(a));
  // Sampling noise on the unit circle joins the outline where the angle wraps.
  float n = noise(vec3(q * 0.9, uTime * 0.3)) * 0.75 + noise(vec3(q * 1.8 + 4.0, uTime * 0.45)) * 0.25;
  float R = 0.72 + (n - 0.5) * (0.03 + 0.12 * uE) + 0.06 * uV;
  float x = l / R;
  float inside = 1.0 - smoothstep(0.985, 1.0, x);
  vec3 hue = mix(uA, uB, 0.5 + 0.5 * sin(a + uTime * 0.8 + n * 2.0));
  float rim = exp(-max(1.0 - x, 0.0) * mix(9.0, 6.0, uE)) * inside;
  float band = pow(smoothstep(0.45, 1.0, x), 2.0) * inside;
  float fill = pow(clamp(x, 0.0, 1.0), 1.4) * inside;
  float outer = exp(-max(x - 1.0, 0.0) * 16.0) * (1.0 - inside) * (0.2 + 0.3 * uE);
  float edge = exp(-abs(x - 0.985) * 60.0);
  // A brighter spot travels along the edge.
  float d = abs(mod(a - uTime * 0.6 + 3.14159265, TAU) - 3.14159265);
  float spot = exp(-d * d * 3.0) * rim;
  vec3 col = hue * rim * 1.1 + hue * band * 0.7 + mix(hue, vec3(1.0), 0.3) * edge * 0.6
           + mix(uC, hue, fill) * fill * (0.55 + 0.6 * uE + 0.5 * uV)
           + hue * outer + hue * spot * 0.6;
  // Compress brightness without washing the hue out to white.
  float m = max(col.r, max(col.g, col.b));
  col *= (1.0 - exp(-m * 1.6)) / max(m, 1e-4);
  col = mix(col, vec3(1.0), spot * 0.35);
  fc = vec4(col, clamp(max(col.r, max(col.g, col.b)) + fill * 0.25 * inside, 0.0, 1.0));
}`

const vertex = `#version 300 es
in vec2 p;
void main() { gl_Position = vec4(p, 0.0, 1.0); }`

// Energy (how much the outline moves) and speed for each state.
const motion: Record<OrbState, { energy: number; speed: number }> = {
  idle: { energy: 0.15, speed: 0.6 },
  listening: { energy: 0.45, speed: 1 },
  thinking: { energy: 0.35, speed: 2.2 },
  speaking: { energy: 0.4, speed: 1.2 },
}

function readRgb(canvas: HTMLCanvasElement) {
  // The canvas carries text-primary; a 1x1 2D canvas turns any CSS color
  // (oklch included) into sRGB.
  const probe = document.createElement("canvas").getContext("2d", {
    willReadFrequently: true,
  })
  if (!probe) return [0, 0, 0]
  probe.fillStyle = getComputedStyle(canvas).color
  probe.fillRect(0, 0, 1, 1)
  const [r, g, b] = probe.getImageData(0, 0, 1, 1).data
  return [r / 255, g / 255, b / 255]
}

function Orb({
  state = "idle",
  volume,
  className,
}: {
  state?: OrbState
  /** The voice level, 0 to 1, read every frame; pass the assistant's output
   * while it speaks and the microphone while it listens. */
  volume?: () => number
  className?: string
}) {
  const ref = React.useRef<HTMLCanvasElement>(null)
  const live = React.useRef({ state, volume })
  const wake = React.useRef<() => void>(undefined)

  React.useEffect(() => {
    const canvas = ref.current
    const gl = canvas?.getContext("webgl2", { premultipliedAlpha: true })
    if (!canvas || !gl) return

    const compile = (type: number, source: string) => {
      const shader = gl.createShader(type)!
      gl.shaderSource(shader, source)
      gl.compileShader(shader)
      return shader
    }
    const program = gl.createProgram()
    gl.attachShader(program, compile(gl.VERTEX_SHADER, vertex))
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, fragment))
    gl.bindAttribLocation(program, 0, "p")
    gl.linkProgram(program)
    gl.useProgram(program)
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 3, -1, -1, 3]),
      gl.STATIC_DRAW
    )
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    const at = (name: string) => gl.getUniformLocation(program, name)

    const setColors = () => {
      const a = readRgb(canvas)
      gl.uniform3fv(at("uA"), a)
      gl.uniform3fv(
        at("uB"),
        a.map((c) => c + (1 - c) * 0.45)
      )
      gl.uniform3fv(
        at("uC"),
        a.map((c) => c * 0.3)
      )
    }
    setColors()
    // next-themes switches the class on <html>; read the color again.
    const themes = new MutationObserver(setColors)
    themes.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    })

    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)")
    const v = { time: 0, energy: 0.15, volume: 0, speed: 0.6 }
    let raf = 0
    let last = 0
    let onScreen = true

    const draw = () => {
      const ratio = Math.min(window.devicePixelRatio, 2)
      const width = Math.round(canvas.clientWidth * ratio)
      const height = Math.round(canvas.clientHeight * ratio)
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width
        canvas.height = height
      }
      gl.viewport(0, 0, width, height)
      gl.uniform2f(at("uRes"), width, height)
      gl.uniform1f(at("uTime"), v.time)
      gl.uniform1f(at("uE"), v.energy)
      gl.uniform1f(at("uV"), v.volume)
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    }

    const frame = (now: number) => {
      raf = 0
      const dt = last ? Math.min((now - last) / 1000, 0.05) : 1 / 60
      last = now
      const { state, volume } = live.current
      const target = motion[state]
      const level =
        state === "speaking" || state === "listening"
          ? Math.min(Math.max(volume?.() ?? 0, 0), 1)
          : 0
      const k = 1 - Math.exp(-dt / 0.2)
      v.energy += (target.energy + level * 0.4 - v.energy) * k
      v.volume += (level - v.volume) * 0.35
      v.speed += (target.speed - v.speed) * k
      v.time += dt * v.speed
      draw()
      if (onScreen && !document.hidden && !reduce.matches)
        raf = requestAnimationFrame(frame)
    }

    const schedule = () => {
      if (raf || !onScreen || document.hidden) return
      if (reduce.matches) {
        // One still frame at the state's resting shape.
        v.energy = motion[live.current.state].energy
        draw()
        return
      }
      last = 0
      raf = requestAnimationFrame(frame)
    }

    const visibility = new IntersectionObserver(([entry]) => {
      onScreen = entry.isIntersecting
      if (onScreen) schedule()
    })
    visibility.observe(canvas)
    document.addEventListener("visibilitychange", schedule)
    reduce.addEventListener("change", schedule)
    schedule()
    wake.current = schedule

    return () => {
      wake.current = undefined
      cancelAnimationFrame(raf)
      visibility.disconnect()
      themes.disconnect()
      document.removeEventListener("visibilitychange", schedule)
      reduce.removeEventListener("change", schedule)
    }
  }, [])

  // The loop reads the latest props from here. With reduced motion there is
  // no loop, so a new state also draws a new still.
  React.useEffect(() => {
    live.current = { state, volume }
    wake.current?.()
  }, [state, volume])

  return (
    <canvas
      ref={ref}
      data-slot="orb"
      data-state={state}
      role="img"
      aria-label={labels[state]}
      className={cn(
        "aspect-square w-full text-primary will-change-transform",
        className
      )}
    />
  )
}

const labels: Record<OrbState, string> = {
  idle: "待機",
  listening: "聆聽中",
  thinking: "思考中",
  speaking: "說話中",
}

export { Orb }
