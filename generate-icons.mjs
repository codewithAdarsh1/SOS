// generate-icons.mjs — Creates placeholder PWA icons using Canvas API
// Run: node generate-icons.mjs
import { createCanvas } from 'canvas';
import { writeFileSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dir = dirname(fileURLToPath(import.meta.url));

function createIcon(size) {
  const canvas = createCanvas(size, size);
  const ctx = canvas.getContext('2d');

  // Background
  ctx.fillStyle = '#0A58D6';
  ctx.fillRect(0, 0, size, size);

  // Rounded look (draw a rounded rect on top)
  const r = size * 0.18;
  ctx.fillStyle = '#0A58D6';
  ctx.beginPath();
  ctx.moveTo(r, 0);
  ctx.lineTo(size - r, 0);
  ctx.quadraticCurveTo(size, 0, size, r);
  ctx.lineTo(size, size - r);
  ctx.quadraticCurveTo(size, size, size - r, size);
  ctx.lineTo(r, size);
  ctx.quadraticCurveTo(0, size, 0, size - r);
  ctx.lineTo(0, r);
  ctx.quadraticCurveTo(0, 0, r, 0);
  ctx.closePath();
  ctx.fill();

  // Bell shape (warning bell icon)
  ctx.fillStyle = '#FFFFFF';
  const cx = size / 2;
  const cy = size / 2 - size * 0.03;
  const bs = size * 0.28;

  // Bell body
  ctx.beginPath();
  ctx.arc(cx, cy - bs * 0.2, bs * 0.55, Math.PI, 0);
  ctx.lineTo(cx + bs * 0.55, cy + bs * 0.4);
  ctx.lineTo(cx - bs * 0.55, cy + bs * 0.4);
  ctx.closePath();
  ctx.fill();

  // Bell clapper
  ctx.beginPath();
  ctx.arc(cx, cy + bs * 0.4, bs * 0.15, 0, Math.PI * 2);
  ctx.fill();

  // Handle
  ctx.beginPath();
  ctx.arc(cx, cy - bs * 0.75, bs * 0.12, Math.PI, 0);
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = size * 0.035;
  ctx.stroke();

  // Exclamation mark below
  const fontSize = size * 0.12;
  ctx.fillStyle = '#FFD700';
  ctx.font = `bold ${fontSize}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('!', cx, cy + bs * 0.72);

  return canvas.toBuffer('image/png');
}

mkdirSync(join(__dir, 'frontend/public/icons'), { recursive: true });

writeFileSync(join(__dir, 'frontend/public/icons/icon-192.png'), createIcon(192));
writeFileSync(join(__dir, 'frontend/public/icons/icon-512.png'), createIcon(512));

console.log('✓ Icons generated: icon-192.png, icon-512.png');
