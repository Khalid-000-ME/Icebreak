// Canvas visuals for the landing page. Both are drawn from small rectangles in
// shades of ink, so they match the monochrome type. They pause when hidden and
// respect prefers-reduced-motion.

const still = matchMedia("(prefers-reduced-motion: reduce)").matches;

function setup(c: HTMLCanvasElement) {
  const ctx = c.getContext("2d")!;
  const fit = () => {
    const r = c.getBoundingClientRect();
    const dpr = Math.min(devicePixelRatio || 1, 2);
    c.width = r.width * dpr;
    c.height = r.height * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return r;
  };
  let box = fit();
  addEventListener("resize", () => (box = fit()));
  return { ctx, size: () => box };
}

function loop(c: HTMLCanvasElement, draw: (t: number) => void) {
  let on = true;
  new IntersectionObserver(([e]) => (on = e.isIntersecting)).observe(c);
  const tick = (t: number) => {
    if (on) draw(t / 1000);
    if (!still) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/** Concentric guard rings: marks orbit a centre, each ring at its own speed, with a sweeping scan. */
export function guardRings(c: HTMLCanvasElement) {
  const { ctx, size } = setup(c);
  type Mark = { ring: number; a: number; w: number; h: number; shade: number; jitter: number };
  const RINGS = [0.16, 0.24, 0.33, 0.42, 0.5];
  const marks: Mark[] = [];
  RINGS.forEach((_, ring) => {
    const n = 46 + ring * 26;
    for (let i = 0; i < n; i++)
      marks.push({
        ring,
        a: (i / n) * Math.PI * 2 + Math.random() * 0.05,
        w: 1 + Math.random() * 1.6,
        h: 3 + Math.random() * 9,
        shade: Math.random(),
        jitter: Math.random() * Math.PI * 2,
      });
  });
  // Scattered field marks for texture.
  const dust = Array.from({ length: 260 }, () => ({
    x: Math.random(), y: Math.random(), h: 3 + Math.random() * 10, s: Math.random(), p: Math.random() * 6,
  }));
  loop(c, (t) => {
    const { width: W, height: H } = size();
    ctx.clearRect(0, 0, W, H);
    const cx = W / 2, cy = H / 2, R = Math.min(W, H);
    for (const d of dust) {
      const a = 0.08 + 0.12 * (0.5 + 0.5 * Math.sin(t * 0.8 + d.p));
      ctx.fillStyle = `rgba(11,11,12,${a * d.s})`;
      ctx.fillRect(d.x * W, d.y * H, 1.2, d.h);
    }
    const scan = (t * 0.6) % (Math.PI * 2);
    for (const m of marks) {
      const dir = m.ring % 2 ? -1 : 1;
      const a = m.a + dir * t * (0.05 + m.ring * 0.018);
      const r = RINGS[m.ring] * R + Math.sin(t * 1.3 + m.jitter) * 2;
      const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
      let diff = Math.abs(((a - scan) % (Math.PI * 2) + Math.PI * 3) % (Math.PI * 2) - Math.PI);
      const lit = Math.max(0, 1 - diff / 0.9);
      const alpha = 0.12 + m.shade * 0.25 + lit * 0.55;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(a);
      ctx.fillStyle = `rgba(11,11,12,${alpha})`;
      ctx.fillRect(-m.h / 2, -m.w / 2, m.h * (1 + lit * 0.6), m.w);
      ctx.restore();
    }
    // Shield at the centre.
    const s = R * 0.085;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.strokeStyle = "rgba(11,11,12,0.85)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, -s);
    ctx.lineTo(s * 0.82, -s * 0.66);
    ctx.lineTo(s * 0.82, s * 0.05);
    ctx.quadraticCurveTo(s * 0.78, s * 0.78, 0, s * 1.08);
    ctx.quadraticCurveTo(-s * 0.78, s * 0.78, -s * 0.82, s * 0.05);
    ctx.lineTo(-s * 0.82, -s * 0.66);
    ctx.closePath();
    ctx.stroke();
    const pulse = 0.5 + 0.5 * Math.sin(t * 2);
    ctx.fillStyle = `rgba(11,11,12,${0.55 + pulse * 0.3})`;
    ctx.fillRect(-s * 0.1, -s * 0.3, s * 0.2, s * 0.6);
    ctx.restore();
  });
}

/** Marks pour into a funnel: many inputs narrowing to one checked output. */
export function funnel(c: HTMLCanvasElement) {
  const { ctx, size } = setup(c);
  const cols = 34;
  const ps = Array.from({ length: 300 }, () => ({ col: Math.random() * cols, y: Math.random(), v: 0.04 + Math.random() * 0.08, h: 4 + Math.random() * 12, s: Math.random() }));
  loop(c, (t) => {
    const { width: W, height: H } = size();
    ctx.clearRect(0, 0, W, H);
    for (const p of ps) {
      p.y += p.v / 60;
      if (p.y > 1) p.y = 0;
      const spread = Math.pow(1 - p.y, 1.6); // narrow towards the bottom
      const x = W * 0.5 + (p.col / cols - 0.5) * W * 0.9 * spread;
      const y = p.y * H * 0.92;
      ctx.fillStyle = `rgba(11,11,12,${0.15 + p.s * 0.55 * (0.4 + p.y)})`;
      ctx.fillRect(x, y, 2 + p.y * 2, p.h);
    }
  });
}
