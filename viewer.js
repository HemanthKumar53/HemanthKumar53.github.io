"use strict";

// Sweep a tube around a trefoil. Each vertex carries its outward normal
// and its original height so the finish can show horizontal print layers.
function makeTrefoil() {
  const steps = 192;
  const sides = 32;
  const vertices = [];
  const indices = [];
  const cross = (a, b) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  const normalize = (v) => {
    const length = Math.hypot(...v);
    return v.map((n) => n / length);
  };
  const path = (t) => {
    const radius = 1.47 + .65 * Math.cos(3 * t);
    return [radius * Math.cos(2 * t), radius * Math.sin(2 * t), .66 * Math.sin(3 * t)];
  };

  for (let step = 0; step <= steps; step++) {
    const t = 2 * Math.PI * step / steps;
    const center = path(t);
    const before = path(t - .002);
    const after = path(t + .002);
    const tangent = normalize(after.map((n, i) => n - before[i]));
    const side = normalize(cross(tangent, [0, 0, 1]));
    const up = cross(side, tangent);
    for (let j = 0; j <= sides; j++) {
      const angle = 2 * Math.PI * j / sides;
      const radial = side.map((n, i) => n * Math.cos(angle) + up[i] * Math.sin(angle));
      vertices.push(...center.map((n, i) => n + radial[i] * .38), ...radial);
      if (step < steps && j < sides) {
        const a = step * (sides + 1) + j;
        const b = a + sides + 1;
        indices.push(a, b, a + 1, b, b + 1, a + 1);
      }
    }
  }
  return { vertices: new Float32Array(vertices), indices: new Uint16Array(indices) };
}

function makeProgram(gl) {
  const vertexSource = `
    attribute vec3 point, normal;
    uniform vec2 angle;
    uniform vec2 frame;
    varying vec3 n, surface;
    varying float height;
    vec3 rotate(vec3 p) {
      float sy = sin(angle.x), cy = cos(angle.x);
      float sx = sin(angle.y), cx = cos(angle.y);
      p = vec3(cy*p.x + sy*p.z, p.y, -sy*p.x + cy*p.z);
      return vec3(p.x, cx*p.y - sx*p.z, sx*p.y + cx*p.z);
    }
    void main() {
      surface = rotate(point);
      n = rotate(normal);
      height = point.y;
      gl_Position = vec4(surface.x*frame.x, surface.y*frame.y, -surface.z*.19, 1.0-surface.z*.14);
    }
  `;
  const fragmentSource = `
    precision mediump float;
    varying vec3 n, surface;
    varying float height;
    uniform vec3 tint;
    void main() {
      vec3 facing = normalize(n);
      vec3 view = normalize(vec3(0.0, 0.0, 7.15) - surface);
      vec3 key = normalize(vec3(-.65, .78, .8));
      vec3 fill = normalize(vec3(.85, -.36, .31));
      float diffuse = max(dot(facing, key), 0.0);
      float back = max(dot(facing, fill), 0.0);
      float sheen = pow(max(dot(facing, normalize(key + view)), 0.0), 27.0);
      float rim = pow(1.0 - max(dot(facing, view), 0.0), 2.4);
      float layer = .925 + .075 * cos(height * 165.0);
      vec3 paint = tint * (.23 + .72*diffuse + .28*back) * layer;
      vec3 light = vec3(1.0,.88,.74) * sheen * .36 + vec3(.79,.48,.25)*rim*(.13 + .17*back);
      gl_FragColor = vec4(paint + light, 1.0);
    }
  `;
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertexSource], [gl.FRAGMENT_SHADER, fragmentSource]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(shader));
    }
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(program));
  }
  return program;
}

function setupViewer() {
  const figure = document.querySelector(".viewer");
  const canvas = figure.querySelector("canvas");
  const controls = figure.querySelector(".controls");
  const hint = figure.querySelector(".hint");

  function showFallback() {
    canvas.hidden = true;
    controls.hidden = true;
    hint.hidden = true;
    figure.querySelector(".fallback").hidden = false;
  }

  let gl;
  let program;
  try {
    gl = canvas.getContext("webgl", { alpha: true, antialias: true });
    if (!gl) return showFallback();
    program = makeProgram(gl);
  } catch (error) {
    console.warn("3D preview unavailable", error);
    return showFallback();
  }

  gl.useProgram(program);
  gl.enable(gl.DEPTH_TEST);
  gl.clearColor(0, 0, 0, 0);
  const mesh = makeTrefoil();
  for (const [target, data] of [[gl.ARRAY_BUFFER, mesh.vertices], [gl.ELEMENT_ARRAY_BUFFER, mesh.indices]]) {
    gl.bindBuffer(target, gl.createBuffer());
    gl.bufferData(target, data, gl.STATIC_DRAW);
  }
  for (const [name, offset] of [["point", 0], ["normal", 12]]) {
    const attribute = gl.getAttribLocation(program, name);
    gl.enableVertexAttribArray(attribute);
    gl.vertexAttribPointer(attribute, 3, gl.FLOAT, false, 24, offset);
  }
  const angle = gl.getUniformLocation(program, "angle");
  const frame = gl.getUniformLocation(program, "frame");
  const tint = gl.getUniformLocation(program, "tint");
  const swatches = [...controls.querySelectorAll("[data-color]")];
  const initial = { yaw: -.22, pitch: -.29, zoom: 1 };
  let view = { ...initial };
  let color = swatches[0].dataset.color;
  let pointer = null;

  function draw() {
    const density = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.round(canvas.clientWidth * density);
    const height = Math.round(canvas.clientHeight * density);
    if (!width || !height) return;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const aspect = width / height;
    const scale = .32 * view.zoom * Math.min(1, aspect / 1.12);
    const rgb = [1, 3, 5].map((i) => Number.parseInt(color.slice(i, i + 2), 16) / 255);
    gl.viewport(0, 0, width, height);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniform2f(angle, view.yaw, view.pitch);
    gl.uniform2f(frame, scale / aspect, scale);
    gl.uniform3fv(tint, rgb);
    gl.drawElements(gl.TRIANGLES, mesh.indices.length, gl.UNSIGNED_SHORT, 0);
  }

  function act(action) {
    if (action === "reset") view = { ...initial };
    if (action === "in") view.zoom = Math.min(1.36, view.zoom * 1.14);
    if (action === "out") view.zoom = Math.max(.65, view.zoom / 1.14);
    draw();
  }

  canvas.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
    canvas.setPointerCapture(pointer.id);
    canvas.classList.add("dragging");
  });
  canvas.addEventListener("pointermove", (event) => {
    if (event.pointerId !== pointer?.id) return;
    view.yaw += (event.clientX - pointer.x) * .012;
    view.pitch += (event.clientY - pointer.y) * .012;
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    draw();
  });
  canvas.addEventListener("lostpointercapture", (event) => {
    if (event.pointerId !== pointer?.id) return;
    pointer = null;
    canvas.classList.remove("dragging");
  });

  const arrows = {
    ArrowLeft: [-.15, 0], ArrowRight: [.15, 0],
    ArrowUp: [0, -.15], ArrowDown: [0, .15],
  };
  canvas.addEventListener("keydown", (event) => {
    const delta = arrows[event.key];
    if (!delta) return;
    event.preventDefault();
    view.yaw += delta[0];
    view.pitch += delta[1];
    draw();
  });

  for (const swatch of swatches) {
    swatch.addEventListener("click", () => {
      color = swatch.dataset.color;
      swatches.forEach((item) => item.setAttribute("aria-pressed", String(item === swatch)));
      draw();
    });
  }
  controls.querySelectorAll("[data-action]").forEach((button) => {
    button.addEventListener("click", () => act(button.dataset.action));
  });
  const resize = new ResizeObserver(draw);
  resize.observe(canvas);
  canvas.addEventListener("webglcontextlost", () => {
    resize.disconnect();
    showFallback();
  }, { once: true });
  controls.hidden = false;
  draw();
}

setupViewer();

