// Shared marker texture, sizing, catalog, and GPS/stamp helpers for isolated engine evaluation.
// Mirrors the approved GeoTag AR single-quad marker (512x768) and 70deg/0.22 projection sizing.

export const MARKER_QUAD_WIDTH = 1.28;
export const MARKER_QUAD_HEIGHT = 1.92;
export const MARKER_QUAD_Y_OFFSET = 0.86;
export const ICON_QUAD_LOCAL_WIDTH = 0.96;
export const TARGET_VIEWPORT_WIDTH_FRACTION = 0.22;
export const DEFAULT_VFOV_DEG = 70;
export const MIN_HIT_M = 0.4;
export const MAX_HIT_M = 15.0;
export const FALLBACK_SCALE = 0.28;

export function computeScale(distanceMeters, viewportW, viewportH) {
  if (!Number.isFinite(distanceMeters) || distanceMeters < MIN_HIT_M || distanceMeters > MAX_HIT_M) {
    return FALLBACK_SCALE;
  }
  const aspect = viewportW > 0 && viewportH > 0 ? viewportW / viewportH : 9 / 16;
  const rawW = 2 * Math.tan((DEFAULT_VFOV_DEG * Math.PI) / 360) * aspect;
  const unitW = Math.min(1.45, Math.max(0.55, rawW));
  const raw = (distanceMeters * unitW * TARGET_VIEWPORT_WIDTH_FRACTION) / ICON_QUAD_LOCAL_WIDTH;
  return Math.min(1.6, Math.max(0.08, Math.round(raw * 1000) / 1000));
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function wrapText(ctx, text, maxWidth, maxLines) {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [''];
  const lines = [];
  let cur = words[0];
  for (let i = 1; i < words.length; i++) {
    const next = `${cur} ${words[i]}`;
    if (ctx.measureText(next).width <= maxWidth) {
      cur = next;
    } else {
      lines.push(cur);
      if (lines.length === maxLines - 1) {
        cur = words.slice(i).join(' ');
        break;
      }
      cur = words[i];
    }
  }
  lines.push(cur);
  let last = lines[lines.length - 1];
  if (ctx.measureText(last).width > maxWidth) {
    while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) {
      last = last.slice(0, -1);
    }
    lines[lines.length - 1] = `${last}…`;
  }
  return lines;
}

export async function buildMarkerCanvas(icon) {
  const img = await new Promise((resolve, reject) => {
    const im = new Image();
    im.crossOrigin = 'anonymous';
    im.onload = () => resolve(im);
    im.onerror = () => reject(new Error(`Failed to load ${icon.url}`));
    im.src = icon.url;
  });

  const CW = 512;
  const CH = 768;
  const canvas = document.createElement('canvas');
  canvas.width = CW;
  canvas.height = CH;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, CW, CH);

  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.42)';
  ctx.shadowBlur = 16;
  ctx.shadowOffsetY = 4;
  ctx.fillStyle = '#FFFFFF';
  drawRoundedRect(ctx, 32, 24, 448, 448, 42);
  ctx.fill();
  ctx.restore();

  ctx.strokeStyle = 'rgba(15,23,42,0.24)';
  ctx.lineWidth = 6;
  drawRoundedRect(ctx, 32, 24, 448, 448, 42);
  ctx.stroke();

  const maxSide = 384;
  const aspect = img.naturalHeight > 0 ? img.naturalWidth / img.naturalHeight : 1;
  const drawW = aspect >= 1 ? maxSide : maxSide * aspect;
  const drawH = aspect >= 1 ? maxSide / aspect : maxSide;
  ctx.drawImage(img, (CW - drawW) / 2, 24 + (448 - drawH) / 2, drawW, drawH);

  ctx.fillStyle = 'rgba(15,23,42,0.96)';
  drawRoundedRect(ctx, 8, 492, 496, 184, 30);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.22)';
  ctx.lineWidth = 4;
  drawRoundedRect(ctx, 8, 492, 496, 184, 30);
  ctx.stroke();

  const fontSize = icon.name.length > 26 ? 34 : icon.name.length > 16 ? 40 : 46;
  ctx.font = `700 ${fontSize}px system-ui, -apple-system, sans-serif`;
  ctx.fillStyle = '#FFFFFF';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const lines = wrapText(ctx, icon.name, 464, 3);
  const lh = fontSize * 1.18;
  const startY = 584 - ((lines.length - 1) * lh) / 2;
  lines.forEach((line, idx) => ctx.fillText(line, CW / 2, startY + idx * lh));

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(CW / 2 - 4, 676, 8, 32);
  ctx.beginPath();
  ctx.arc(CW / 2, 728, 28, 0, Math.PI * 2);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(CW / 2, 728, 21, 0, Math.PI * 2);
  ctx.fillStyle = '#22C55E';
  ctx.fill();

  return canvas;
}

export function createQuadProgram(gl) {
  const vsSrc = `
    attribute vec2 aPos;
    attribute vec2 aUv;
    uniform mat4 uViewProj;
    uniform vec3 uAnchorPos;
    uniform vec3 uCamPos;
    uniform float uScale;
    uniform vec2 uSize;
    uniform float uYOffset;
    varying vec2 vUv;
    void main() {
      vec3 toCam = vec3(uCamPos.x - uAnchorPos.x, 0.0, uCamPos.z - uAnchorPos.z);
      float len = max(length(toCam), 0.0001);
      vec3 fwd = toCam / len;
      vec3 up = vec3(0.0, 1.0, 0.0);
      vec3 right = normalize(cross(up, fwd));
      vec3 local = vec3(aPos.x * uSize.x, aPos.y * uSize.y + uYOffset, 0.01) * uScale;
      vec3 world = uAnchorPos + right * local.x + up * local.y + fwd * local.z;
      vUv = aUv;
      gl_Position = uViewProj * vec4(world, 1.0);
    }
  `;
  const fsSrc = `
    precision mediump float;
    varying vec2 vUv;
    uniform sampler2D uTex;
    void main() {
      vec4 c = texture2D(uTex, vUv);
      if (c.a < 0.02) discard;
      gl_FragColor = c;
    }
  `;

  const compile = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(s) || 'Shader compile error');
    }
    return s;
  };
  const prog = gl.createProgram();
  gl.attachShader(prog, compile(gl.VERTEX_SHADER, vsSrc));
  gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fsSrc));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(prog) || 'Program link error');
  }

  const verts = new Float32Array([
    -0.5, -0.5, 0, 1,
     0.5, -0.5, 1, 1,
    -0.5,  0.5, 0, 0,
     0.5,  0.5, 1, 0,
  ]);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);

  return {
    prog,
    buf,
    aPos: gl.getAttribLocation(prog, 'aPos'),
    aUv: gl.getAttribLocation(prog, 'aUv'),
    uViewProj: gl.getUniformLocation(prog, 'uViewProj'),
    uAnchorPos: gl.getUniformLocation(prog, 'uAnchorPos'),
    uCamPos: gl.getUniformLocation(prog, 'uCamPos'),
    uScale: gl.getUniformLocation(prog, 'uScale'),
    uSize: gl.getUniformLocation(prog, 'uSize'),
    uYOffset: gl.getUniformLocation(prog, 'uYOffset'),
    uTex: gl.getUniformLocation(prog, 'uTex'),
  };
}

export function drawAnchors(gl, qProg, viewProj, camPos, anchors, texCache) {
  if (!anchors.length) return;
  const prevProg = gl.getParameter(gl.CURRENT_PROGRAM);
  const prevBlend = gl.isEnabled(gl.BLEND);
  const prevDepth = gl.isEnabled(gl.DEPTH_TEST);
  const prevCull = gl.isEnabled(gl.CULL_FACE);

  gl.useProgram(qProg.prog);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  gl.enable(gl.DEPTH_TEST);
  gl.depthMask(false);
  gl.disable(gl.CULL_FACE);

  gl.bindBuffer(gl.ARRAY_BUFFER, qProg.buf);
  gl.enableVertexAttribArray(qProg.aPos);
  gl.vertexAttribPointer(qProg.aPos, 2, gl.FLOAT, false, 16, 0);
  gl.enableVertexAttribArray(qProg.aUv);
  gl.vertexAttribPointer(qProg.aUv, 2, gl.FLOAT, false, 16, 8);

  gl.uniformMatrix4fv(qProg.uViewProj, false, viewProj);
  gl.uniform3f(qProg.uCamPos, camPos[0], camPos[1], camPos[2]);
  gl.uniform2f(qProg.uSize, MARKER_QUAD_WIDTH, MARKER_QUAD_HEIGHT);
  gl.uniform1f(qProg.uYOffset, MARKER_QUAD_Y_OFFSET);
  gl.activeTexture(gl.TEXTURE0);
  gl.uniform1i(qProg.uTex, 0);

  // Draw far-to-near for clean alpha overlap across multiple placed assets
  const sorted = [...anchors].sort((a, b) => {
    const da = Math.hypot(a.pos[0] - camPos[0], a.pos[1] - camPos[1], a.pos[2] - camPos[2]);
    const db = Math.hypot(b.pos[0] - camPos[0], b.pos[1] - camPos[1], b.pos[2] - camPos[2]);
    return db - da;
  });

  for (const a of sorted) {
    const tex = texCache.get(a.iconId);
    if (!tex) continue;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform3f(qProg.uAnchorPos, a.pos[0], a.pos[1], a.pos[2]);
    gl.uniform1f(qProg.uScale, a.scale);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  gl.depthMask(true);
  if (prevCull) gl.enable(gl.CULL_FACE);
  if (!prevDepth) gl.disable(gl.DEPTH_TEST);
  if (!prevBlend) gl.disable(gl.BLEND);
  if (prevProg) gl.useProgram(prevProg);
}

export function uploadCanvasTexture(gl, canvas) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
  return tex;
}

export function mat4FromPoseAndIntrinsics(pos, quat, intrinsics) {
  // Build camera-to-world matrix from pos + quat (x,y,z,w), then invert for view matrix
  const [x, y, z, w] = quat;
  const r00 = 1 - 2 * (y * y + z * z);
  const r01 = 2 * (x * y - z * w);
  const r02 = 2 * (x * z + y * w);
  const r10 = 2 * (x * y + z * w);
  const r11 = 1 - 2 * (x * x + z * z);
  const r12 = 2 * (y * z - x * w);
  const r20 = 2 * (x * z - y * w);
  const r21 = 2 * (y * z + x * w);
  const r22 = 1 - 2 * (x * x + y * y);

  // View = transpose(R) * (-pos)
  const v = new Float32Array([
    r00, r01, r02, 0,
    r10, r11, r12, 0,
    r20, r21, r22, 0,
    -(r00 * pos[0] + r10 * pos[1] + r20 * pos[2]),
    -(r01 * pos[0] + r11 * pos[1] + r21 * pos[2]),
    -(r02 * pos[0] + r12 * pos[1] + r22 * pos[2]),
    1,
  ]);

  // Column-major projection matrix from XR8 intrinsics (already NDC-ready!)
  const p = new Float32Array(intrinsics);
  const out = new Float32Array(16);
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      out[col * 4 + row] =
        p[0 * 4 + row] * v[col * 4 + 0] +
        p[1 * 4 + row] * v[col * 4 + 1] +
        p[2 * 4 + row] * v[col * 4 + 2] +
        p[3 * 4 + row] * v[col * 4 + 3];
    }
  }
  return out;
}

export function mulMat4(p, v) {
  const out = new Float32Array(16);
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      out[col * 4 + row] =
        p[0 * 4 + row] * v[col * 4 + 0] +
        p[1 * 4 + row] * v[col * 4 + 1] +
        p[2 * 4 + row] * v[col * 4 + 2] +
        p[3 * 4 + row] * v[col * 4 + 3];
    }
  }
  return out;
}

export async function stampCapturedDataUrl(dataUrl) {
  const fix = await new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('Geolocation unavailable'));
    navigator.geolocation.getCurrentPosition(
      (p) => resolve(p),
      (e) => reject(new Error(e.message || 'GPS error')),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 },
    );
  });

  const { latitude, longitude, accuracy } = fix.coords;
  let addr = 'Address unavailable';
  try {
    const r = await fetch(`/api/reverse-geocode?lat=${latitude}&lon=${longitude}`);
    if (r.ok) {
      const j = await r.json();
      if (j.display_name) addr = j.display_name;
    }
  } catch {
    // Keep honest unavailable label
  }

  const img = await new Promise((resolve, reject) => {
    const im = new Image();
    im.onload = () => resolve(im);
    im.onerror = () => reject(new Error('Frame decode failed'));
    im.src = dataUrl;
  });

  const c = document.createElement('canvas');
  c.width = img.width;
  c.height = img.height;
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0);

  const fontSize = Math.max(14, Math.round(c.width * 0.028));
  const lh = Math.round(fontSize * 1.3);
  const pad = Math.round(fontSize * 0.8);
  const localTime = new Date().toLocaleString();
  const lines = [
    addr.length > 72 ? `${addr.slice(0, 71)}…` : addr,
    `Lat: ${latitude.toFixed(6)}, Lon: ${longitude.toFixed(6)}`,
    `Time: ${localTime} | Accuracy: ±${accuracy.toFixed(1)} m`,
  ];
  const barH = Math.min(Math.round(c.height * 0.22), lines.length * lh + pad * 2);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.80)';
  ctx.fillRect(0, c.height - barH, c.width, barH);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `600 ${fontSize}px system-ui, -apple-system, sans-serif`;
  ctx.textBaseline = 'top';
  lines.forEach((line, i) => ctx.fillText(line, pad, c.height - barH + pad + i * lh));

  return {
    dataUrl: c.toDataURL('image/png'),
    meta: { latitude, longitude, accuracy, address: addr, localTime },
  };
}

export function bindCatalogPicker(catSelect, subSelect, iconSelect, onSelect) {
  let icons = [];
  let selected = null;
  const renderIcons = () => {
    const cat = catSelect.value;
    const sub = subSelect.value;
    const list = icons.filter((ic) => ic.categoryId === cat && (sub === '__all__' || ic.subcategoryId === sub));
    iconSelect.innerHTML = '';
    for (const ic of list) {
      const opt = document.createElement('option');
      opt.value = ic.id;
      opt.textContent = ic.name;
      iconSelect.appendChild(opt);
    }
    selected = list[0] ?? null;
    if (selected) onSelect(selected);
  };
  return fetch('/api/catalog')
    .then((r) => r.json())
    .then((data) => {
      icons = data.icons;
      const cats = data.categories;
      for (const c of cats) {
        const opt = document.createElement('option');
        opt.value = c.id;
        opt.textContent = c.name;
        catSelect.appendChild(opt);
      }
      const renderSubs = () => {
        const catObj = cats.find((c) => c.id === catSelect.value);
        subSelect.innerHTML = '';
        const allOpt = document.createElement('option');
        allOpt.value = '__all__';
        allOpt.textContent = 'All Subcategories';
        subSelect.appendChild(allOpt);
        for (const s of catObj?.subcategories ?? []) {
          const opt = document.createElement('option');
          opt.value = s.id;
          opt.textContent = s.name;
          subSelect.appendChild(opt);
        }
        renderIcons();
      };
      catSelect.onchange = renderSubs;
      subSelect.onchange = renderIcons;
      iconSelect.onchange = () => {
        selected = icons.find((ic) => ic.id === iconSelect.value) ?? null;
        if (selected) onSelect(selected);
      };
      renderSubs();
      return () => selected;
    });
}
