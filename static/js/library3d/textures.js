// textures.js — procedural offline-safe textures for the FOLIO 3D Virtual Library.
// Zero external asset dependencies: everything renders crisply onto offscreen canvases.

import * as THREE from 'three';

const COVER_PALETTES = [
  { base: '#702738', accent: '#e3c77c', light: '#f8ecec' }, // FOLIO wine
  { base: '#24473a', accent: '#e2c478', light: '#ebf4ef' }, // Forest cloth
  { base: '#1e3550', accent: '#e5cb83', light: '#eaf1f8' }, // Oxford navy
  { base: '#4a334e', accent: '#e3c682', light: '#f3ebf5' }, // Plum linen
  { base: '#6e3a24', accent: '#ecd088', light: '#f9efe8' }, // Terracotta leather
  { base: '#1f4d52', accent: '#e5cc88', light: '#e9f5f6' }, // Deep teal
  { base: '#614a22', accent: '#f0d88f', light: '#f8f2e4' }, // Antique ochre
  { base: '#2e3136', accent: '#d8f078', light: '#f2f4ed' }, // Slate + lime
];

export function paletteForBook(book) {
  const key = `${book.id}-${book.title || ''}`;
  let hash = 0;
  for (let i = 0; i < key.length; i++) {
    hash = ((hash << 5) - hash + key.charCodeAt(i)) | 0;
  }
  const idx = Math.abs(hash) % COVER_PALETTES.length;
  return COVER_PALETTES[idx];
}

// Robust word wrapper that avoids duplicate-word index bugs.
function wrapTitleLines(ctx, text, maxWidth, maxLines) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return ['Untitled'];

  const lines = [];
  let i = 0;
  while (i < words.length && lines.length < maxLines) {
    let line = words[i++];
    while (i < words.length) {
      const candidate = `${line} ${words[i]}`;
      if (ctx.measureText(candidate).width <= maxWidth) {
        line = candidate;
        i++;
      } else {
        break;
      }
    }
    if (lines.length === maxLines - 1 && i < words.length) {
      let clipped = `${line} ${words.slice(i).join(' ')}`;
      while (ctx.measureText(`${clipped}…`).width > maxWidth && clipped.length > 2) {
        clipped = clipped.slice(0, -1).trim();
      }
      lines.push(`${clipped}…`);
      return lines;
    }
    if (ctx.measureText(line).width > maxWidth) {
      let clipped = line;
      while (ctx.measureText(`${clipped}…`).width > maxWidth && clipped.length > 2) {
        clipped = clipped.slice(0, -1);
      }
      line = `${clipped}…`;
    }
    lines.push(line);
  }
  return lines;
}

function makeCanvasTexture(canvas, { repeatX = 1, repeatY = 1, srgb = true } = {}) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 4;
  if (repeatX !== 1 || repeatY !== 1) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
  }
  if (srgb) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  return tex;
}

export function createOakFloorTexture() {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');

  ctx.fillStyle = '#8b6540';
  ctx.fillRect(0, 0, size, size);

  const plankRows = 8;
  const plankH = size / plankRows;
  const tones = ['#946c44', '#86603b', '#9d744a', '#7c5735', '#8f6841'];

  for (let r = 0; r < plankRows; r++) {
    const y = r * plankH;
    const offset = (r % 2) * 128;
    for (let x = -128; x < size + 128; x += 256) {
      ctx.fillStyle = tones[(r * 3 + Math.abs(Math.floor(x / 256))) % tones.length];
      ctx.fillRect(x + offset, y + 1, 254, plankH - 2);

      // Subtle wood grain lines
      for (let g = 0; g < 12; g++) {
        ctx.fillStyle = g % 2 === 0 ? 'rgba(58, 34, 15, 0.08)' : 'rgba(225, 188, 138, 0.07)';
        const gy = y + 3 + (g / 12) * (plankH - 6);
        ctx.fillRect(x + offset, gy, 254, 1.5);
      }

      // Plank seams
      ctx.fillStyle = 'rgba(42, 24, 11, 0.42)';
      ctx.fillRect(x + offset, y, 256, 2);
      ctx.fillRect(x + offset, y, 2, plankH);
    }
  }

  return makeCanvasTexture(c, { repeatX: 7, repeatY: 7 });
}

export function createWalnutTexture(repeatX = 1, repeatY = 1) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');

  ctx.fillStyle = '#3b2619';
  ctx.fillRect(0, 0, 256, 256);

  for (let i = 0; i < 110; i++) {
    const gx = (i * 23) % 256;
    const gw = 1 + (i % 4);
    ctx.fillStyle = i % 2 === 0 ? 'rgba(130, 90, 56, 0.14)' : 'rgba(18, 9, 4, 0.18)';
    ctx.fillRect(gx, 0, gw, 256);
  }
  return makeCanvasTexture(c, { repeatX, repeatY });
}

export function createWallTexture(repeatX = 3, repeatY = 1) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d');

  // Warm parchment plaster upper wall
  ctx.fillStyle = '#ece5d6';
  ctx.fillRect(0, 0, 512, 370);

  // Faint plaster variation
  for (let i = 0; i < 60; i++) {
    ctx.fillStyle = i % 2 === 0 ? 'rgba(195, 180, 155, 0.09)' : 'rgba(255, 252, 244, 0.1)';
    ctx.fillRect((i * 89) % 512, (i * 53) % 360, 64, 34);
  }

  // Chair rail molding
  ctx.fillStyle = '#3c271a';
  ctx.fillRect(0, 366, 512, 16);
  ctx.fillStyle = '#c8a65a';
  ctx.fillRect(0, 379, 512, 4);

  // Dark walnut wainscoting lower panel
  ctx.fillStyle = '#312016';
  ctx.fillRect(0, 382, 512, 130);
  for (let p = 0; p < 2; p++) {
    const px = 22 + p * 256;
    ctx.strokeStyle = '#4e3525';
    ctx.lineWidth = 4;
    ctx.strokeRect(px, 400, 212, 92);
    ctx.strokeStyle = '#1f120b';
    ctx.lineWidth = 2;
    ctx.strokeRect(px + 8, 408, 196, 76);
  }

  return makeCanvasTexture(c, { repeatX, repeatY });
}

export function createCarpetTexture(repeatX = 1, repeatY = 4) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');

  ctx.fillStyle = '#682334';
  ctx.fillRect(0, 0, 256, 256);

  // Subtle woven noise
  for (let y = 0; y < 256; y += 4) {
    ctx.fillStyle = y % 8 === 0 ? 'rgba(255, 245, 230, 0.035)' : 'rgba(30, 8, 14, 0.08)';
    ctx.fillRect(0, y, 256, 2);
  }

  // Gold edge trim along runner edges
  ctx.fillStyle = '#d6b462';
  ctx.fillRect(10, 0, 8, 256);
  ctx.fillRect(238, 0, 8, 256);
  ctx.fillStyle = '#f2e4bd';
  ctx.fillRect(24, 0, 3, 256);
  ctx.fillRect(229, 0, 3, 256);

  // Subtle diamond motif down center
  ctx.strokeStyle = 'rgba(218, 184, 102, 0.25)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(128, 24);
  ctx.lineTo(188, 128);
  ctx.lineTo(128, 232);
  ctx.lineTo(68, 128);
  ctx.closePath();
  ctx.stroke();

  return makeCanvasTexture(c, { repeatX, repeatY });
}

export function createPageEdgeTexture() {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ede2c8';
  ctx.fillRect(0, 0, 64, 128);
  for (let x = 0; x < 64; x += 3) {
    ctx.fillStyle = x % 6 === 0 ? 'rgba(130, 108, 74, 0.2)' : 'rgba(255, 250, 236, 0.35)';
    ctx.fillRect(x, 0, 1, 128);
  }
  return makeCanvasTexture(c);
}

export function createBookCoverTexture(book, copyIndex, totalCopies) {
  const pal = paletteForBook(book);
  const c = document.createElement('canvas');
  c.width = 320;
  c.height = 460;
  const ctx = c.getContext('2d');

  // Rich cloth gradient
  const grad = ctx.createLinearGradient(0, 0, 320, 460);
  grad.addColorStop(0, pal.base);
  grad.addColorStop(1, '#1d1512');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 320, 460);

  // Subtle linen texture lines
  for (let i = 0; i < 460; i += 6) {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.025)';
    ctx.fillRect(0, i, 320, 1);
  }

  // Hinge shadow along spine edge
  const spineShadow = ctx.createLinearGradient(0, 0, 28, 0);
  spineShadow.addColorStop(0, 'rgba(0, 0, 0, 0.42)');
  spineShadow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = spineShadow;
  ctx.fillRect(0, 0, 28, 460);

  // Decorative gold foil double frame
  ctx.strokeStyle = pal.accent;
  ctx.lineWidth = 5;
  ctx.strokeRect(22, 22, 276, 416);
  ctx.lineWidth = 1.5;
  ctx.globalAlpha = 0.72;
  ctx.strokeRect(32, 32, 256, 396);
  ctx.globalAlpha = 1;

  // Top FOLIO crest
  ctx.fillStyle = pal.accent;
  ctx.font = '700 18px "Manrope", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('FOLIO LIBRARY', 160, 68);

  // Ornamental divider
  ctx.fillRect(104, 84, 112, 2);

  // Book title (large, bold, centered, multi-line wrapped)
  const titleLen = String(book.title || '').length;
  const fontSize = titleLen > 34 ? 26 : titleLen > 20 ? 31 : 36;
  ctx.fillStyle = pal.light;
  ctx.font = `800 ${fontSize}px "Manrope", system-ui, sans-serif`;
  const lines = wrapTitleLines(ctx, book.title, 232, 4);
  const lineHeight = fontSize + 8;
  const blockH = lines.length * lineHeight;
  let ty = 195 - blockH / 2 + fontSize * 0.75;
  for (const line of lines) {
    ctx.fillText(line, 160, ty);
    ty += lineHeight;
  }

  // Gold diamond ornament
  const oy = Math.max(ty + 14, 270);
  ctx.fillStyle = pal.accent;
  ctx.beginPath();
  ctx.moveTo(160, oy - 8);
  ctx.lineTo(170, oy);
  ctx.lineTo(160, oy + 8);
  ctx.lineTo(150, oy);
  ctx.closePath();
  ctx.fill();
  ctx.fillRect(68, oy - 1, 70, 2);
  ctx.fillRect(182, oy - 1, 70, 2);

  // Author name
  ctx.fillStyle = pal.accent;
  ctx.font = '600 19px "Manrope", system-ui, sans-serif';
  const authorLines = wrapTitleLines(ctx, book.author || 'Unknown Author', 230, 2);
  let ay = oy + 38;
  for (const line of authorLines) {
    ctx.fillText(line, 160, ay);
    ay += 24;
  }

  // Bottom pill showing exact copy number
  ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
  ctx.fillRect(64, 378, 192, 34);
  ctx.strokeStyle = pal.accent;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(64, 378, 192, 34);

  ctx.fillStyle = pal.light;
  ctx.font = '700 16px "Manrope", system-ui, sans-serif';
  ctx.fillText(`COPY ${copyIndex} OF ${totalCopies}`, 160, 401);

  return makeCanvasTexture(c);
}

export function createBookSpineTexture(book, copyIndex) {
  const pal = paletteForBook(book);
  const c = document.createElement('canvas');
  c.width = 96;
  c.height = 460;
  const ctx = c.getContext('2d');

  ctx.fillStyle = pal.base;
  ctx.fillRect(0, 0, 96, 460);

  // Gold foil bands top & bottom
  ctx.fillStyle = pal.accent;
  ctx.fillRect(6, 28, 84, 8);
  ctx.fillRect(6, 44, 84, 3);
  ctx.fillRect(6, 412, 84, 3);
  ctx.fillRect(6, 424, 84, 8);

  // Copy badge at bottom
  ctx.fillStyle = pal.light;
  ctx.font = '800 22px "Manrope", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(`#${copyIndex}`, 48, 392);

  // Rotated vertical title
  ctx.save();
  ctx.translate(48, 224);
  ctx.rotate(-Math.PI / 2);
  ctx.fillStyle = pal.light;
  ctx.font = '700 24px "Manrope", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  let t = String(book.title || 'Untitled');
  while (ctx.measureText(t).width > 280 && t.length > 3) {
    t = t.slice(0, -1);
  }
  if (t !== String(book.title || 'Untitled')) t += '…';
  ctx.fillText(t, 0, 0);
  ctx.restore();

  return makeCanvasTexture(c);
}

export function createShelfSignTexture(shelfLabel, subtitle = '') {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 96;
  const ctx = c.getContext('2d');

  ctx.fillStyle = '#201f1d';
  ctx.fillRect(0, 0, 512, 96);

  ctx.strokeStyle = '#d8b766';
  ctx.lineWidth = 4;
  ctx.strokeRect(6, 6, 500, 84);

  ctx.fillStyle = '#d8f078';
  ctx.font = '800 32px "Manrope", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(shelfLabel, 256, subtitle ? 44 : 58);

  if (subtitle) {
    ctx.fillStyle = '#f5f0e6';
    ctx.font = '600 21px "Manrope", system-ui, sans-serif';
    let sub = subtitle;
    while (ctx.measureText(sub).width > 456 && sub.length > 3) {
      sub = sub.slice(0, -1);
    }
    if (sub !== subtitle) sub += '…';
    ctx.fillText(sub, 256, 75);
  }

  return makeCanvasTexture(c);
}

export function createDeskSignTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 112;
  const ctx = c.getContext('2d');

  ctx.fillStyle = '#702738';
  ctx.fillRect(0, 0, 512, 112);

  ctx.strokeStyle = '#e5c878';
  ctx.lineWidth = 5;
  ctx.strokeRect(8, 8, 496, 96);

  ctx.fillStyle = '#d8f078';
  ctx.font = '800 34px "Manrope", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('LIBRARIAN DESK', 256, 52);

  ctx.fillStyle = '#fffaf2';
  ctx.font = '600 21px "Manrope", system-ui, sans-serif';
  ctx.fillText('Bring picked books here to borrow', 256, 86);

  return makeCanvasTexture(c);
}

export function createWindowTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext('2d');

  const sky = ctx.createLinearGradient(0, 0, 0, 512);
  sky.addColorStop(0, '#c8dff2');
  sky.addColorStop(0.58, '#f5efe0');
  sky.addColorStop(1, '#e8d7b6');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 256, 512);

  // Soft sunlit glow
  const glow = ctx.createRadialGradient(128, 170, 20, 128, 170, 180);
  glow.addColorStop(0, 'rgba(255, 250, 228, 0.85)');
  glow.addColorStop(1, 'rgba(255, 250, 228, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 256, 512);

  // Mullions
  ctx.fillStyle = '#3c291b';
  ctx.fillRect(0, 0, 16, 512);
  ctx.fillRect(240, 0, 16, 512);
  ctx.fillRect(0, 0, 256, 16);
  ctx.fillRect(0, 496, 256, 16);
  ctx.fillRect(122, 0, 12, 512);
  ctx.fillRect(0, 170, 256, 10);
  ctx.fillRect(0, 336, 256, 10);

  return makeCanvasTexture(c);
}

export function createCheckedOutSlotTexture(book, copyIndex, totalCopies) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 368;
  const ctx = c.getContext('2d');

  ctx.fillStyle = 'rgba(40, 36, 32, 0.72)';
  ctx.fillRect(0, 0, 256, 368);

  ctx.setLineDash([12, 8]);
  ctx.strokeStyle = 'rgba(216, 198, 152, 0.7)';
  ctx.lineWidth = 4;
  ctx.strokeRect(14, 14, 228, 340);
  ctx.setLineDash([]);

  ctx.fillStyle = '#e5c878';
  ctx.font = '800 18px "Manrope", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('CHECKED OUT', 128, 132);

  ctx.fillStyle = '#f2ede4';
  ctx.font = '700 20px "Manrope", system-ui, sans-serif';
  const lines = wrapTitleLines(ctx, book.title, 200, 3);
  let y = 178;
  for (const l of lines) {
    ctx.fillText(l, 128, y);
    y += 26;
  }

  ctx.fillStyle = 'rgba(242, 237, 228, 0.65)';
  ctx.font = '600 15px "Manrope", system-ui, sans-serif';
  ctx.fillText(`Copy ${copyIndex} of ${totalCopies}`, 128, 316);

  return makeCanvasTexture(c);
}
