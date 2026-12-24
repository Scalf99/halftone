/** A drawn still life, so there is something to print before a photo is opened. */
export function drawSample(): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = 1200;
  canvas.height = 1500;
  const ctx = canvas.getContext("2d")!;
  const blend = (gradient: CanvasGradient, ...stops: [number, string][]) => {
    stops.forEach(([at, color]) => gradient.addColorStop(at, color));
    return gradient;
  };

  ctx.fillStyle = blend(ctx.createLinearGradient(0, 0, 900, 1000), [0, "#f7d7e2"], [1, "#7fa6d8"]);
  ctx.fillRect(0, 0, 1200, 1500);
  ctx.fillStyle = blend(ctx.createLinearGradient(0, 980, 0, 1500), [0, "#e9eef5"], [1, "#8b9cc0"]);
  ctx.fillRect(0, 980, 1200, 520);

  const shadow = (x: number, y: number, w: number, h: number) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(w, h);
    ctx.fillStyle = blend(ctx.createRadialGradient(0, 0, 0.2, 0, 0, 1), [0, "rgba(20,26,60,.75)"], [1, "rgba(20,26,60,0)"]);
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  };

  shadow(880, 1130, 330, 70);
  ctx.fillStyle = blend(ctx.createLinearGradient(610, 0, 1030, 0), [0, "#e8f1ff"], [0.35, "#5c8fe0"], [1, "#152a63"]);
  ctx.beginPath();
  ctx.moveTo(820, 330);
  ctx.lineTo(1035, 1110);
  ctx.ellipse(820, 1110, 215, 52, 0, 0, Math.PI);
  ctx.closePath();
  ctx.fill();

  shadow(520, 1290, 420, 95);
  ctx.fillStyle = blend(
    ctx.createRadialGradient(330, 800, 20, 440, 960, 345),
    [0, "#fff4f8"],
    [0.3, "#ff8fc4"],
    [0.75, "#c22c7d"],
    [1, "#4a1450"],
  );
  ctx.beginPath();
  ctx.arc(430, 960, 330, 0, Math.PI * 2);
  ctx.fill();
  return canvas;
}
