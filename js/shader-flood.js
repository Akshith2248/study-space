/**
 * SemesterVerse – Planes-Inspired Interactive Liquid Shader Flood Engine
 * Renders a smooth marbled 3-color WebGL liquid flood expanding from the cursor entry edge
 * and draining toward the cursor exit edge, with crisp dual-layer white/dark text inversion.
 * Pauses animation automatically when cards are idle (0% idle GPU/CPU overhead) and includes
 * a seamless HTML5 Canvas 2D fallback if WebGL is unavailable.
 */

window.StudySpace = window.StudySpace || {};

window.StudySpace.ShaderFlood = (() => {
  const VERT_SRC = `
    attribute vec2 a_pos;
    varying vec2 v_uv;
    void main() {
      v_uv = a_pos * 0.5 + 0.5;
      gl_Position = vec4(a_pos, 0.0, 1.0);
    }
  `;

  const FRAG_SRC = `
    precision mediump float;
    varying vec2 v_uv;
    uniform float u_time;
    uniform vec3 u_c1;
    uniform vec3 u_c2;
    uniform vec3 u_c3;
    uniform float u_seed;

    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
    }

    float noise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      return mix(
        mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
        mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
        u.y
      );
    }

    float fbm(vec2 p) {
      float v = 0.0;
      float a = 0.52;
      mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
      for (int i = 0; i < 4; i++) {
        v += a * noise(p);
        p = rot * p * 2.02 + vec2(1.7, 9.2);
        a *= 0.5;
      }
      return v;
    }

    void main() {
      vec2 p = v_uv * 2.6 + vec2(u_seed * 4.3, u_seed * 2.1);
      float t = u_time * 0.24;

      vec2 q = vec2(
        fbm(p + vec2(0.0, 0.0) + t),
        fbm(p + vec2(5.2, 1.3) - t * 0.7)
      );
      vec2 r = vec2(
        fbm(p + 3.4 * q + vec2(1.7, 9.2) + 0.35 * t),
        fbm(p + 3.4 * q + vec2(8.3, 2.8) - 0.30 * t)
      );
      float f = fbm(p + 3.2 * r);

      vec3 col = mix(u_c1, u_c2, clamp(f * 1.45, 0.0, 1.0));
      col = mix(col, u_c3, clamp(length(q) * 0.92, 0.0, 1.0));
      col *= 0.86 + 0.24 * smoothstep(0.25, 0.85, f);

      gl_FragColor = vec4(col, 1.0);
    }
  `;

  function hexToRgbNorm(hex) {
    const clean = String(hex || "#000000").replace("#", "");
    const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean;
    const n = parseInt(full, 16) || 0;
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }

  function createGlRenderer(canvas, colors, seed) {
    let gl = null;
    try {
      gl = canvas.getContext("webgl", { alpha: true, antialias: true, powerPreference: "low-power" });
    } catch {
      gl = null;
    }
    if (!gl) return null;

    const compile = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) return null;
      return s;
    };

    const vs = compile(gl.VERTEX_SHADER, VERT_SRC);
    const fs = compile(gl.FRAGMENT_SHADER, FRAG_SRC);
    if (!vs || !fs) return null;

    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW
    );

    const aPos = gl.getAttribLocation(prog, "a_pos");
    const uTime = gl.getUniformLocation(prog, "u_time");
    const uC1 = gl.getUniformLocation(prog, "u_c1");
    const uC2 = gl.getUniformLocation(prog, "u_c2");
    const uC3 = gl.getUniformLocation(prog, "u_c3");
    const uSeed = gl.getUniformLocation(prog, "u_seed");

    const c1 = hexToRgbNorm(colors[0]);
    const c2 = hexToRgbNorm(colors[1]);
    const c3 = hexToRgbNorm(colors[2]);

    return {
      draw(timeSec) {
        const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
        const w = Math.max(2, Math.floor(canvas.clientWidth * dpr));
        const h = Math.max(2, Math.floor(canvas.clientHeight * dpr));
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
        gl.viewport(0, 0, w, h);
        gl.useProgram(prog);
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.enableVertexAttribArray(aPos);
        gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
        gl.uniform1f(uTime, timeSec);
        gl.uniform3fv(uC1, c1);
        gl.uniform3fv(uC2, c2);
        gl.uniform3fv(uC3, c3);
        gl.uniform1f(uSeed, seed);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
      }
    };
  }

  function create2DRenderer(canvas, colors) {
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    return {
      draw(timeSec) {
        const w = Math.max(10, canvas.clientWidth);
        const h = Math.max(10, canvas.clientHeight);
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
        const grad = ctx.createLinearGradient(0, 0, w, h);
        grad.addColorStop(0, colors[0]);
        grad.addColorStop(0.55, colors[1]);
        grad.addColorStop(1, colors[2]);
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);

        const ox = Math.sin(timeSec * 0.8) * (w * 0.12);
        const oy = Math.cos(timeSec * 0.65) * (h * 0.12);
        const rad = ctx.createRadialGradient(w * 0.6 + ox, h * 0.4 + oy, w * 0.05, w * 0.6 + ox, h * 0.4 + oy, w * 0.75);
        rad.addColorStop(0, "rgba(255,255,255,0.22)");
        rad.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = rad;
        ctx.fillRect(0, 0, w, h);
      }
    };
  }

  function attachCard(el, opts = {}) {
    if (!el || el.dataset.sfBound === "1") return;
    el.dataset.sfBound = "1";

    let colors = ["#072628", "#0D9488", "#5EEAD4"];
    if (el.dataset.sfColors) {
      colors = el.dataset.sfColors.split(",").map((c) => c.trim());
    } else if (Array.isArray(opts.colors)) {
      colors = opts.colors;
    }

    const seed = Number(el.dataset.sfSeed || opts.seed || Math.random() * 5);

    // Ensure inverted layer exists cleanly by cloning base content once
    const baseLayer = el.querySelector(".sf-layer-base");
    let floodWrap = el.querySelector(".sf-flood-wrap");
    if (baseLayer && !floodWrap) {
      floodWrap = document.createElement("div");
      floodWrap.className = "sf-flood-wrap";
      floodWrap.setAttribute("aria-hidden", "true");

      const canvas = document.createElement("canvas");
      canvas.className = "sf-canvas";

      const invLayer = baseLayer.cloneNode(true);
      invLayer.classList.remove("sf-layer-base");
      invLayer.classList.add("sf-layer-inverted");

      floodWrap.appendChild(canvas);
      floodWrap.appendChild(invLayer);
      el.appendChild(floodWrap);
    }

    const canvas = el.querySelector(".sf-canvas");
    if (!canvas || !floodWrap) return;

    const renderer = createGlRenderer(canvas, colors, seed) || create2DRenderer(canvas, colors);
    let progress = 0;
    let target = 0;
    let originX = 50;
    let originY = 50;
    let rafId = null;
    let startTime = performance.now();

    function applyClip() {
      // Slightly overshoot 148% so diagonal cursor corners completely fill the card
      const radiusPct = progress * 150;
      el.style.setProperty("--sf-x", `${originX.toFixed(1)}%`);
      el.style.setProperty("--sf-y", `${originY.toFixed(1)}%`);
      el.style.setProperty("--sf-r", `${radiusPct.toFixed(2)}%`);
      el.classList.toggle("sf-active", progress > 0.02);
    }

    function step(now) {
      const speed = target > progress ? 0.095 : 0.115;
      progress += (target - progress) * speed;
      if (Math.abs(target - progress) < 0.004) {
        progress = target;
      }

      applyClip();
      if (progress > 0.003 && renderer) {
        renderer.draw((now - startTime) * 0.001);
      }

      if (progress !== target || target > 0.003) {
        rafId = requestAnimationFrame(step);
      } else {
        rafId = null;
      }
    }

    function wake() {
      if (!rafId) {
        rafId = requestAnimationFrame(step);
      }
    }

    function updateOriginFromEvent(e) {
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const clientX = e.touches ? e.touches[0].clientX : e.clientX;
      const clientY = e.touches ? e.touches[0].clientY : e.clientY;
      originX = Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100));
      originY = Math.max(0, Math.min(100, ((clientY - rect.top) / rect.height) * 100));
    }

    el.addEventListener("pointerenter", (e) => {
      updateOriginFromEvent(e);
      target = 1;
      wake();
    });

    el.addEventListener("pointerleave", (e) => {
      updateOriginFromEvent(e);
      target = 0;
      wake();
    });

    el.addEventListener("focus", () => {
      originX = 18;
      originY = 22;
      target = 1;
      wake();
    });

    el.addEventListener("blur", () => {
      target = 0;
      wake();
    });
  }

  function initAll(container = document) {
    container.querySelectorAll("[data-shader-flood]").forEach((el) => attachCard(el));
  }

  return {
    attachCard,
    initAll
  };
})();
