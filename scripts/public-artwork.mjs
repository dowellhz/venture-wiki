// Original vector geometry for public distributions. No private images are read.
export const artwork = Object.freeze([
  ["assets/site-icon.png", "icon"],
  ...["healthcare-cover", "vc-cover", "vc-section", "vc-sources", "vc-thesis"]
    .map(role => ["report/pptx/assets/engineer-notebook-" + role + ".png", role])
].map(Object.freeze));

const ink = "#16394a";
const jade = "#198879";
function line(ctx, points, color, width = 2) {
  ctx.beginPath();
  points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

// Keep the spine and the lifted page separated even at favicon size.
function renderVentureMark(ctx) {
  const background = ctx.createLinearGradient(12, 0, 84, 96);
  background.addColorStop(0, "#116bfe");
  background.addColorStop(0.6, "#1943df");
  background.addColorStop(1, "#1923a8");
  ctx.fillStyle = background;
  ctx.beginPath();
  ctx.roundRect(0, 0, 96, 96, 23);
  ctx.fill();

  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.moveTo(12, 25);
  ctx.lineTo(30, 31);
  ctx.quadraticCurveTo(37, 33, 40, 40);
  ctx.lineTo(45, 52);
  ctx.lineTo(36, 71);
  ctx.closePath();
  ctx.moveTo(44, 40);
  ctx.lineTo(48, 30);
  ctx.quadraticCurveTo(50, 25, 56, 23);
  ctx.lineTo(76, 16);
  ctx.lineTo(71, 26);
  ctx.lineTo(56, 32);
  ctx.quadraticCurveTo(48, 35, 44, 40);
  ctx.fill();

  const page = ctx.createLinearGradient(77, 30, 43, 75);
  page.addColorStop(0, "#66fff0");
  page.addColorStop(1, "#09c5fc");
  ctx.fillStyle = page;
  ctx.beginPath();
  ctx.moveTo(39, 75);
  ctx.lineTo(54, 44);
  ctx.quadraticCurveTo(56, 40, 62, 38);
  ctx.lineTo(84, 30);
  ctx.lineTo(64, 68);
  ctx.quadraticCurveTo(60, 75, 52, 75);
  ctx.fill();
}

function renderDiagram(ctx, role) {
  ctx.fillStyle = "#fcfbf6";
  ctx.fillRect(0, 0, 1600, 900);
  // Keep the left side free for slide titles and the editable text layer.
  ctx.translate(1300, 460);
  for (let i = -240; i <= 240; i += 24) {
    line(ctx, [[i, -264], [i, 264]], "#e3eae7", 1);
    line(ctx, [[-240, i], [240, i]], "#e3eae7", 1);
  }
  const layers = { "vc-cover": 8, "vc-section": 4, "vc-sources": 6, "vc-thesis": 5, "healthcare-cover": 9 };
  const count = layers[role];
  if (!count) throw new Error("Unknown illustration role");
  for (let i = 0; i < count; i++) {
    const y = 152 - i * 304 / (count - 1);
    const w = role === "vc-thesis" ? 202 - i * 25 : 181;
    const offset = role === "healthcare-cover" ? 32 * Math.sin(i * Math.PI / 4) : 0;
    ctx.save();
    ctx.translate(offset, y);
    const top = [[0, -w / 2], [w, 0], [0, w / 2], [-w, 0], [0, -w / 2]];
    line(ctx, top, i === count - 1 ? jade : "#7d9da3", 2);
    ctx.fillStyle = i === count - 1 ? "#ddf2ea" : "#f9faf7";
    ctx.fill();
    line(ctx, [[-w, 0], [-w, 9], [0, w / 2 + 9], [w, 9], [w, 0]], ink);
    line(ctx, [[-w + 28, 25], [-w + 47, 34.5]], jade, 5);
    ctx.restore();
  }
  ctx.translate(0, -152);
  if (role === "healthcare-cover") {
    line(ctx, [[-47, 0], [47, 0]], jade, 15);
    line(ctx, [[0, -32], [0, 32]], jade, 15);
  } else {
    line(ctx, [[-70, 3], [-34, -16], [6, 5], [55, -20]], jade, 5);
    for (const [x, y] of [[-70, 3], [-34, -16], [6, 5], [55, -20]]) {
      ctx.fillStyle = ink;
      ctx.beginPath();
      ctx.arc(x, y, 7, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

export function renderPublicArtwork(role, createCanvas) {
  const icon = role === "icon";
  const canvas = icon ? createCanvas(96, 96) : createCanvas(1600, 900);
  const ctx = canvas.getContext("2d");
  if (icon) renderVentureMark(ctx);
  else renderDiagram(ctx, role);
  return canvas.toBuffer("image/png");
}
