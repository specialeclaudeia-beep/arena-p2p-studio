// Arena Game Engine — module Canvas 2D v0.1
// Rendu lecture seule : lit context.view.world.list() à chaque image,
// ne modifie jamais la simulation. Aucune boucle RAF propre : seul
// le hook frame() du noyau dessine. Aucune dépendance externe.

export const CANVAS2D_TOP_INSET = 56;
export const CANVAS2D_SERVICE = "render2d";
export const CANVAS2D_MODULE_ID = "canvas2d";

const DEFAULT_BACKGROUND = "#0c1730";
const DEFAULT_MAX_PIXEL_RATIO = 2;
const MAX_PIXEL_RATIO_HARD_CAP = 4;
const SHAPES = new Set(["circle", "rect", "rectangle", "line", "polygon", "text", "sprite", "image"]);

function finite(value, fallback) {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function isPlainObject(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/**
 * Fabrique du module de rendu Canvas 2D.
 * @param {object} [options]
 * @param {string} [options.background] Couleur de fond (défaut "#0c1730").
 * @param {number} [options.maxPixelRatio] Densité plafonnée (défaut 2, max 4).
 * @param {number} [options.topInset] Pixels réservés en haut (défaut 56).
 * @param {object} [options.document] Injection pour tests (défaut globalThis.document).
 * @param {object} [options.window] Injection pour tests (défaut globalThis.window).
 * @param {Function} [options.ResizeObserver] Injection pour tests.
 */
export function createCanvas2D(options = {}) {
  if (options === null || options === undefined) options = {};
  if (typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError("createCanvas2D options must be an object");
  }

  const background = typeof options.background === "string" && options.background ? options.background : DEFAULT_BACKGROUND;
  const rawMaxRatio = finite(options.maxPixelRatio, DEFAULT_MAX_PIXEL_RATIO);
  const maxPixelRatio = rawMaxRatio > 0 ? clamp(rawMaxRatio, 1, MAX_PIXEL_RATIO_HARD_CAP) : DEFAULT_MAX_PIXEL_RATIO;
  const topInset = finite(options.topInset, CANVAS2D_TOP_INSET) >= 0 ? finite(options.topInset, CANVAS2D_TOP_INSET) : CANVAS2D_TOP_INSET;

  const doc = options.document ?? (typeof globalThis !== "undefined" ? globalThis.document ?? null : null);
  const win = options.window ?? (typeof window !== "undefined" ? window : null);
  const RO = options.ResizeObserver ?? (typeof globalThis !== "undefined" ? globalThis.ResizeObserver ?? null : null);

  // État strictement par instance : deux sessions ne partagent rien.
  let destroyed = false;
  let initialized = false;
  let container = null;
  let canvas = null;
  let ctx = null;
  let viewport = { width: 0, height: 0, pixelRatio: 1, topInset };
  const camera = { x: 0, y: 0, zoom: 1, followId: null };
  let animTime = 0;
  let resizeObserver = null;
  let resizeHandler = null;
  let abortHandler = null;
  let signalRef = null;
  const imageCache = new Map();

  function getViewport() {
    return { width: viewport.width, height: viewport.height, pixelRatio: viewport.pixelRatio, topInset: viewport.topInset };
  }

  function measureContainer() {
    let w = 0;
    let h = 0;
    if (container && typeof container === "object") {
      w = finite(container.clientWidth, 0) || finite(container.offsetWidth, 0);
      h = finite(container.clientHeight, 0) || finite(container.offsetHeight, 0);
      if ((!w || !h) && typeof container.getBoundingClientRect === "function") {
        try {
          const rect = container.getBoundingClientRect();
          if (rect) {
            w = w || finite(rect.width, 0);
            h = h || finite(rect.height, 0);
          }
        } catch {
          /* conteneur factice : on ignore */
        }
      }
    }
    if ((!w || !h) && win && typeof win === "object") {
      w = w || finite(win.innerWidth, 0);
      h = h || finite(win.innerHeight, 0);
    }
    return { w: Math.max(0, w), h: Math.max(0, h) };
  }

  function resize(width, height) {
    if (destroyed) return getViewport();
    let cssW;
    let cssH;
    if (typeof width === "number" && typeof height === "number" && Number.isFinite(width) && Number.isFinite(height)) {
      // Appel manuel : width/height = taille de la zone de dessin (CSS px).
      cssW = Math.max(0, width);
      cssH = Math.max(0, height);
    } else {
      const measured = measureContainer();
      cssW = measured.w;
      cssH = Math.max(0, measured.h - topInset);
    }
    const dpr = win && typeof win === "object" ? finite(win.devicePixelRatio, 1) : 1;
    const pixelRatio = clamp(dpr > 0 ? dpr : 1, 1, maxPixelRatio);
    viewport = { width: cssW, height: cssH, pixelRatio, topInset };
    if (canvas) {
      try {
        canvas.width = Math.max(0, Math.round(cssW * pixelRatio));
        canvas.height = Math.max(0, Math.round(cssH * pixelRatio));
      } catch {
        /* canvas factice */
      }
      try {
        if (canvas.style && typeof canvas.style === "object") {
          canvas.style.width = `${cssW}px`;
          canvas.style.height = `${cssH}px`;
        }
      } catch {
        /* style factice */
      }
    }
    return getViewport();
  }

  function worldToScreen(x, y) {
    const wx = finite(x, 0);
    const wy = finite(y, 0);
    return [(wx - camera.x) * camera.zoom + viewport.width / 2, (wy - camera.y) * camera.zoom + viewport.height / 2];
  }

  function screenToWorld(x, y) {
    const sx = finite(x, 0);
    const sy = finite(y, 0);
    const zoom = camera.zoom !== 0 ? camera.zoom : 1;
    return [(sx - viewport.width / 2) / zoom + camera.x, (sy - viewport.height / 2) / zoom + camera.y];
  }

  function createImageElement() {
    if (doc && typeof doc.createElement === "function") {
      try {
        return doc.createElement("img");
      } catch {
        /* repli ci-dessous */
      }
    }
    if (typeof Image !== "undefined") {
      try {
        return new Image();
      } catch {
        return null;
      }
    }
    return null;
  }

  function getCachedImage(url) {
    let entry = imageCache.get(url);
    if (entry) return entry.img;
    const img = createImageElement();
    if (!img) return null;
    entry = { img, url };
    imageCache.set(url, entry);
    try {
      img.src = url;
    } catch {
      /* image factice */
    }
    return img;
  }

  function drawOne(item) {
    const { entity, render, shape } = item;
    const position = entity.position;
    const [screenX, screenY] = worldToScreen(position[0], position[1]);
    const rotation = Array.isArray(entity.rotation) ? finite(entity.rotation[2], 0) : 0;
    const scale = Array.isArray(entity.scale) ? entity.scale : [1, 1, 1];
    const scaleX = finite(scale[0], 1);
    const scaleY = finite(scale[1], 1);
    const alpha = clamp(finite(render.alpha, 1), 0, 1);
    if (alpha <= 0) return;
    const offsetX = finite(render.offsetX, 0);
    const offsetY = finite(render.offsetY, 0);
    const color = typeof render.color === "string" && render.color ? render.color : "#ffffff";
    const strokeColor = typeof render.strokeColor === "string" && render.strokeColor ? render.strokeColor : null;

    ctx.save();
    ctx.translate(screenX, screenY);
    ctx.rotate(rotation);
    ctx.scale(scaleX * camera.zoom, scaleY * camera.zoom);
    ctx.globalAlpha = alpha;

    if (shape === "circle") {
      let radius = render.radius;
      if (radius === undefined && typeof render.size === "number") radius = render.size;
      radius = Math.max(0, finite(radius, 10));
      ctx.beginPath();
      ctx.arc(offsetX, offsetY, radius, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      if (strokeColor) {
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = Math.max(0, finite(render.lineWidth, 1));
        ctx.stroke();
      }
    } else if (shape === "rect" || shape === "rectangle") {
      const width = Math.max(0, finite(render.width ?? render.w ?? render.size, 20));
      const height = Math.max(0, finite(render.height ?? render.h ?? render.size, 20));
      ctx.fillStyle = color;
      ctx.fillRect(offsetX - width / 2, offsetY - height / 2, width, height);
      if (strokeColor) {
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = Math.max(0, finite(render.lineWidth, 1));
        if (typeof ctx.strokeRect === "function") {
          ctx.strokeRect(offsetX - width / 2, offsetY - height / 2, width, height);
        } else {
          ctx.beginPath();
          ctx.rect(offsetX - width / 2, offsetY - height / 2, width, height);
          ctx.stroke();
        }
      }
    } else if (shape === "line") {
      const lineWidth = Math.max(0, finite(render.lineWidth, 2));
      ctx.strokeStyle = color;
      ctx.lineWidth = lineWidth;
      ctx.beginPath();
      const points = Array.isArray(render.points) ? render.points : Array.isArray(render.vertices) ? render.vertices : null;
      if (points && points.length >= 2) {
        let started = false;
        for (const point of points) {
          if (!Array.isArray(point) || point.length < 2) continue;
          const px = finite(point[0], NaN);
          const py = finite(point[1], NaN);
          if (!Number.isFinite(px) || !Number.isFinite(py)) continue;
          if (!started) {
            ctx.moveTo(px + offsetX, py + offsetY);
            started = true;
          } else {
            ctx.lineTo(px + offsetX, py + offsetY);
          }
        }
      } else {
        const endX = finite(render.x2 ?? render.endX ?? render.width, 0);
        const endY = finite(render.y2 ?? render.endY ?? render.height, 0);
        ctx.moveTo(offsetX, offsetY);
        ctx.lineTo(offsetX + endX, offsetY + endY);
      }
      ctx.stroke();
    } else if (shape === "polygon") {
      const points = Array.isArray(render.points) ? render.points : Array.isArray(render.vertices) ? render.vertices : null;
      if (!points || points.length < 3) return;
      const valid = [];
      for (const point of points) {
        if (!Array.isArray(point) || point.length < 2) continue;
        const px = finite(point[0], NaN);
        const py = finite(point[1], NaN);
        if (Number.isFinite(px) && Number.isFinite(py)) valid.push([px, py]);
      }
      if (valid.length < 3) return;
      ctx.beginPath();
      ctx.moveTo(valid[0][0] + offsetX, valid[0][1] + offsetY);
      for (let i = 1; i < valid.length; i += 1) {
        ctx.lineTo(valid[i][0] + offsetX, valid[i][1] + offsetY);
      }
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
      if (strokeColor) {
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = Math.max(0, finite(render.lineWidth, 1));
        ctx.stroke();
      }
    } else if (shape === "text") {
      const rawText = render.text;
      const text = typeof rawText === "string" ? rawText : rawText === null || rawText === undefined ? "" : String(rawText);
      if (!text) return;
      const fontSize = Math.max(0, finite(render.fontSize ?? render.size, 16));
      ctx.fillStyle = color;
      ctx.font = typeof render.font === "string" && render.font ? render.font : `${fontSize}px system-ui, sans-serif`;
      ctx.textAlign = typeof render.textAlign === "string" ? render.textAlign : "center";
      ctx.textBaseline = typeof render.textBaseline === "string" ? render.textBaseline : "middle";
      ctx.fillText(text, offsetX, offsetY);
    } else if (shape === "sprite" || shape === "image") {
      const url = render.image ?? render.src ?? render.url;
      if (typeof url !== "string" || !url) return;
      const img = getCachedImage(url);
      if (!img) return;
      if (img.complete === false) return;
      const frameWidth = finite(render.frameWidth, 0);
      const frameHeight = finite(render.frameHeight, 0);
      const frameCount = Math.floor(finite(render.frameCount ?? render.frames, 0));
      const fps = finite(render.fps, 8);
      const loop = render.loop !== false;
      if (frameWidth > 0 && frameHeight > 0 && frameCount > 1 && fps > 0) {
        const rawIndex = Math.floor(animTime * fps);
        const frameIndex = loop ? ((rawIndex % frameCount) + frameCount) % frameCount : Math.min(Math.max(rawIndex, 0), frameCount - 1);
        const sourceX = frameIndex * frameWidth;
        const sourceY = finite(render.sourceY, 0);
        const drawWidth = Math.max(0, finite(render.width, frameWidth));
        const drawHeight = Math.max(0, finite(render.height, frameHeight));
        ctx.drawImage(img, sourceX, sourceY, frameWidth, frameHeight, offsetX - drawWidth / 2, offsetY - drawHeight / 2, drawWidth, drawHeight);
      } else {
        const naturalWidth = finite(img.naturalWidth, 0) || finite(img.width, 0);
        const naturalHeight = finite(img.naturalHeight, 0) || finite(img.height, 0);
        const drawWidth = Math.max(0, finite(render.width, naturalWidth || 32));
        const drawHeight = Math.max(0, finite(render.height, naturalHeight || 32));
        ctx.drawImage(img, offsetX - drawWidth / 2, offsetY - drawHeight / 2, drawWidth, drawHeight);
      }
    }
    ctx.restore();
  }

  function frame(context, dt) {
    if (destroyed) return;
    if (context && context.signal && context.signal.aborted) {
      destroy(context);
      return;
    }
    const step = finite(dt, 0);
    animTime += step < 0 ? 0 : Math.min(step, 0.25);

    let entities;
    try {
      const world = context && context.view ? context.view.world : null;
      if (!world || typeof world.list !== "function") return;
      entities = world.list();
    } catch {
      return;
    }
    if (!Array.isArray(entities)) return;

    if (camera.followId !== null && camera.followId !== undefined) {
      for (const entity of entities) {
        if (entity && entity.id === camera.followId && Array.isArray(entity.position) && entity.position.length >= 2) {
          const fx = finite(entity.position[0], NaN);
          const fy = finite(entity.position[1], NaN);
          if (Number.isFinite(fx) && Number.isFinite(fy)) {
            camera.x = fx;
            camera.y = fy;
          }
          break;
        }
      }
    }

    if (!ctx || !canvas) return;
    if (viewport.width <= 0 || viewport.height <= 0) return;

    const drawables = [];
    for (const entity of entities) {
      if (!entity || typeof entity !== "object") continue;
      const components = entity.components;
      if (!isPlainObject(components)) continue;
      const render = components.render2d;
      if (!isPlainObject(render)) continue;
      if (render.visible === false) continue;
      const shape = typeof render.shape === "string" ? render.shape.trim().toLowerCase() : "";
      if (!SHAPES.has(shape)) continue;
      const position = entity.position;
      if (!Array.isArray(position) || position.length < 2) continue;
      if (!Number.isFinite(position[0]) || !Number.isFinite(position[1])) continue;
      drawables.push({
        entity,
        render,
        shape,
        layer: finite(render.layer, 0),
        id: typeof entity.id === "number" && Number.isFinite(entity.id) ? entity.id : 0,
      });
    }
    drawables.sort((a, b) => a.layer - b.layer || a.id - b.id);

    try {
      ctx.setTransform(viewport.pixelRatio, 0, 0, viewport.pixelRatio, 0, 0);
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, viewport.width, viewport.height);
    } catch {
      return;
    }
    for (const item of drawables) {
      try {
        drawOne(item);
      } catch {
        // Une entité mal formée ne doit jamais tuer la session.
        try {
          ctx.restore();
        } catch {
          /* ignore */
        }
      }
    }
  }

  function init(context) {
    if (destroyed || initialized) return;
    initialized = true;
    signalRef = context && context.signal ? context.signal : null;
    if (signalRef && signalRef.aborted) {
      destroy(context);
      return;
    }
    container = context && context.view ? context.view.container ?? null : null;

    if (doc && typeof doc.createElement === "function" && container && typeof container.appendChild === "function") {
      try {
        canvas = doc.createElement("canvas");
        if (canvas) {
          try {
            if (!canvas.style || typeof canvas.style !== "object") canvas.style = {};
            canvas.style.display = "block";
            canvas.style.touchAction = "none";
            canvas.style.boxSizing = "border-box";
            if (topInset > 0) canvas.style.marginTop = `${topInset}px`;
          } catch {
            /* style factice */
          }
          try {
            ctx = typeof canvas.getContext === "function" ? canvas.getContext("2d") : null;
          } catch {
            ctx = null;
          }
          try {
            container.appendChild(canvas);
          } catch {
            canvas = null;
            ctx = null;
          }
        }
      } catch {
        canvas = null;
        ctx = null;
      }
    }

    renderer.canvas = canvas;

    if (RO && container && typeof container === "object") {
      try {
        resizeObserver = new RO(() => {
          if (!destroyed) resize();
        });
        if (resizeObserver && typeof resizeObserver.observe === "function") {
          resizeObserver.observe(container);
        }
      } catch {
        resizeObserver = null;
      }
    }

    if (win && typeof win.addEventListener === "function") {
      resizeHandler = () => {
        if (!destroyed) resize();
      };
      try {
        win.addEventListener("resize", resizeHandler);
        win.addEventListener("orientationchange", resizeHandler);
      } catch {
        /* fenêtre factice */
      }
    }

    if (signalRef && typeof signalRef.addEventListener === "function") {
      abortHandler = () => {
        destroy(context);
      };
      try {
        signalRef.addEventListener("abort", abortHandler, { once: true });
      } catch {
        try {
          signalRef.addEventListener("abort", abortHandler);
        } catch {
          /* signal factice */
        }
      }
    }

    resize();
    context.services.provide(CANVAS2D_SERVICE, renderer);
  }

  function destroy(context) {
    if (destroyed) return;
    destroyed = true;
    try {
      if (resizeObserver && typeof resizeObserver.disconnect === "function") {
        resizeObserver.disconnect();
      }
    } catch {
      /* ignore */
    }
    resizeObserver = null;
    if (win && resizeHandler && typeof win.removeEventListener === "function") {
      try {
        win.removeEventListener("resize", resizeHandler);
        win.removeEventListener("orientationchange", resizeHandler);
      } catch {
        /* ignore */
      }
    }
    resizeHandler = null;
    if (signalRef && abortHandler && typeof signalRef.removeEventListener === "function") {
      try {
        signalRef.removeEventListener("abort", abortHandler);
      } catch {
        /* ignore */
      }
    }
    abortHandler = null;
    signalRef = null;
    if (canvas) {
      try {
        const parent = canvas.parentNode ?? container;
        if (parent && typeof parent.removeChild === "function") {
          parent.removeChild(canvas);
        } else if (container && typeof container.removeChild === "function") {
          container.removeChild(canvas);
        }
      } catch {
        /* ignore */
      }
      canvas = null;
      ctx = null;
      renderer.canvas = null;
    }
    container = null;
    imageCache.clear();
    camera.followId = null;
  }

  const renderer = {
    canvas: null,
    camera: {
      setPosition(x, y) {
        if (!Number.isFinite(x) || !Number.isFinite(y)) {
          throw new TypeError("Camera position must be finite numbers");
        }
        camera.x = x;
        camera.y = y;
        camera.followId = null;
      },
      getPosition() {
        return [camera.x, camera.y];
      },
      setZoom(zoom) {
        if (!Number.isFinite(zoom) || zoom <= 0) {
          throw new RangeError("Zoom must be a positive finite number");
        }
        camera.zoom = zoom;
      },
      getZoom() {
        return camera.zoom;
      },
      follow(entityId) {
        if (!Number.isSafeInteger(entityId) || entityId < 1) {
          throw new TypeError("Follow target must be a positive safe integer entity id");
        }
        camera.followId = entityId;
      },
      unfollow() {
        camera.followId = null;
      },
      isFollowing() {
        return camera.followId !== null && camera.followId !== undefined;
      },
      getFollowId() {
        return camera.followId ?? null;
      },
      panBy(dx, dy) {
        if (!Number.isFinite(dx) || !Number.isFinite(dy)) {
          throw new TypeError("Camera pan must be finite numbers");
        }
        camera.x += dx;
        camera.y += dy;
        camera.followId = null;
      },
      reset() {
        camera.x = 0;
        camera.y = 0;
        camera.zoom = 1;
        camera.followId = null;
      },
    },
    screenToWorld,
    worldToScreen,
    resize,
    getViewport,
    clearImageCache() {
      imageCache.clear();
    },
  };

  return {
    id: CANVAS2D_MODULE_ID,
    dependencies: [],
    init,
    frame,
    destroy,
  };
}
