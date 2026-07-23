/* hud.js — ambient particle field + arc reactor renderer */

(function () {
  /* ---------------- particle field ---------------- */
  const canvas = document.getElementById("particles");
  const ctx = canvas.getContext("2d");
  let W, H, parts = [];

  function resize() {
    W = canvas.width = window.innerWidth;
    H = canvas.height = window.innerHeight;
  }
  window.addEventListener("resize", resize);
  resize();

  const COUNT = Math.min(90, Math.floor((W * H) / 22000));
  for (let i = 0; i < COUNT; i++) {
    parts.push({
      x: Math.random() * W,
      y: Math.random() * H,
      vx: (Math.random() - 0.5) * 0.25,
      vy: (Math.random() - 0.5) * 0.25,
      r: Math.random() * 1.6 + 0.4
    });
  }

  function tickParticles() {
    ctx.clearRect(0, 0, W, H);
    for (const p of parts) {
      p.x += p.vx; p.y += p.vy;
      if (p.x < 0) p.x = W; if (p.x > W) p.x = 0;
      if (p.y < 0) p.y = H; if (p.y > H) p.y = 0;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(56, 225, 255, 0.35)";
      ctx.fill();
    }
    // connecting lines
    for (let i = 0; i < parts.length; i++) {
      for (let j = i + 1; j < parts.length; j++) {
        const a = parts[i], b = parts[j];
        const dx = a.x - b.x, dy = a.y - b.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < 130 * 130) {
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.strokeStyle = `rgba(56, 225, 255, ${0.09 * (1 - d2 / (130 * 130))})`;
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      }
    }
    requestAnimationFrame(tickParticles);
  }
  tickParticles();

  /* ---------------- arc reactor ---------------- */
  // Draws an animated arc reactor onto any canvas. Returns a stop() fn.
  window.drawReactor = function (canvasEl, opts = {}) {
    if (!canvasEl) return () => {};
    const c = canvasEl.getContext("2d");
    let running = true;
    const dpr = window.devicePixelRatio || 1;

    function fit() {
      const rect = canvasEl.getBoundingClientRect();
      const size = Math.min(rect.width, rect.height) || canvasEl.width;
      canvasEl.width = size * dpr;
      canvasEl.height = size * dpr;
    }
    fit();

    let t = 0;
    function frame() {
      if (!running) return;
      const size = canvasEl.width;
      const cx = size / 2, cy = size / 2;
      const R = size / 2;
      c.clearRect(0, 0, size, size);
      t += 0.016;

      const CY = "56, 225, 255";

      // outer tick ring
      c.save();
      c.translate(cx, cy);
      c.rotate(t * 0.15);
      for (let i = 0; i < 60; i++) {
        const ang = (i / 60) * Math.PI * 2;
        const long = i % 5 === 0;
        c.beginPath();
        c.moveTo(Math.cos(ang) * R * 0.96, Math.sin(ang) * R * 0.96);
        c.lineTo(Math.cos(ang) * R * (long ? 0.885 : 0.925), Math.sin(ang) * R * (long ? 0.885 : 0.925));
        c.strokeStyle = `rgba(${CY}, ${long ? 0.75 : 0.32})`;
        c.lineWidth = long ? 2 * dpr : 1 * dpr;
        c.stroke();
      }
      c.restore();

      // rotating dashed arcs (three, alternating direction/speed)
      const arcs = [
        { r: 0.80, w: 3.5, speed: 0.5, gap: [0.9, 0.5], alpha: 0.85 },
        { r: 0.68, w: 2.0, speed: -0.85, gap: [0.35, 0.25], alpha: 0.55 },
        { r: 0.585, w: 5.0, speed: 0.3, gap: [1.5, 0.9], alpha: 0.9 }
      ];
      for (const a of arcs) {
        c.save();
        c.translate(cx, cy);
        c.rotate(t * a.speed);
        c.beginPath();
        c.setLineDash([R * a.gap[0] * 0.2, R * a.gap[1] * 0.2]);
        c.arc(0, 0, R * a.r, 0, Math.PI * 2);
        c.strokeStyle = `rgba(${CY}, ${a.alpha})`;
        c.lineWidth = a.w * dpr;
        c.shadowColor = `rgba(${CY}, 0.9)`;
        c.shadowBlur = 10 * dpr;
        c.stroke();
        c.restore();
      }

      // segmented triangle-ish coil ring
      c.save();
      c.translate(cx, cy);
      c.rotate(-t * 0.12);
      const segs = 10;
      for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * Math.PI * 2 + 0.06;
        const a1 = ((i + 1) / segs) * Math.PI * 2 - 0.06;
        c.beginPath();
        c.arc(0, 0, R * 0.47, a0, a1);
        c.arc(0, 0, R * 0.385, a1, a0, true);
        c.closePath();
        c.fillStyle = `rgba(${CY}, 0.13)`;
        c.strokeStyle = `rgba(${CY}, 0.5)`;
        c.lineWidth = 1.2 * dpr;
        c.fill();
        c.stroke();
      }
      c.restore();

      // core glow
      const pulse = 0.82 + Math.sin(t * 2.2) * 0.18;
      const grad = c.createRadialGradient(cx, cy, 0, cx, cy, R * 0.34);
      grad.addColorStop(0, `rgba(255, 255, 255, ${0.95 * pulse})`);
      grad.addColorStop(0.25, `rgba(180, 245, 255, ${0.85 * pulse})`);
      grad.addColorStop(0.6, `rgba(${CY}, ${0.4 * pulse})`);
      grad.addColorStop(1, `rgba(${CY}, 0)`);
      c.beginPath();
      c.arc(cx, cy, R * 0.34, 0, Math.PI * 2);
      c.fillStyle = grad;
      c.fill();

      // inner core ring
      c.beginPath();
      c.arc(cx, cy, R * 0.20, 0, Math.PI * 2);
      c.strokeStyle = `rgba(255,255,255,${0.75 * pulse})`;
      c.lineWidth = 2 * dpr;
      c.shadowColor = `rgba(${CY}, 1)`;
      c.shadowBlur = 18 * dpr;
      c.stroke();
      c.shadowBlur = 0;

      requestAnimationFrame(frame);
    }
    frame();
    return () => { running = false; };
  };
})();
