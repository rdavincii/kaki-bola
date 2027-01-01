/**
 * The sign atlas: every signboard, street plate, graffiti tag and menu board in town,
 * painted into one canvas at first visit and shared by two textured materials
 * (the only materials in the town that cannot come from mat(): they need a texture).
 *
 *   painted   boards and plates, lit from outside like everything around them
 *   lit       light boxes and the television: the same picture, lit from inside.
 *             No halo: they are emissive at intensity 1, below the bloom threshold.
 */
import * as THREE from 'three';
import { PALETTE } from '../core/gfx';
import type { SignCell } from './batch';

const SIZE = 1024;

type Style = 'board' | 'plate' | 'banner' | 'graffiti' | 'menu' | 'tv';

interface SignDef {
  x: number;
  y: number;
  w: number;
  h: number;
  style: Style;
  lines: string[];
  bg: number;
  fg: number;
  accent?: number;
}

const P = PALETTE;

const DEFS = {
  mamak: { x: 0, y: 0, w: 640, h: 96, style: 'board', lines: ['RESTORAN UNCLE RAJU'], bg: P.kunyit, fg: P.sambal, accent: P.ink },
  taman: { x: 640, y: 0, w: 384, h: 96, style: 'board', lines: ['TAMAN HARMONI'], bg: P.pandan, fg: P.cream, accent: P.kunyit },
  school: { x: 0, y: 96, w: 512, h: 96, style: 'board', lines: ['SK TAMAN HARMONI'], bg: P.langit, fg: P.white, accent: P.kunyit },
  flats: { x: 512, y: 96, w: 512, h: 96, style: 'board', lines: ['FLAT SERI BAYU'], bg: P.cream, fg: P.ink, accent: P.langit },
  bus: { x: 0, y: 192, w: 384, h: 96, style: 'plate', lines: ['PERHENTIAN BAS'], bg: P.langit, fg: P.white },
  court: { x: 384, y: 192, w: 640, h: 96, style: 'board', lines: ['GELANGGANG TAMAN'], bg: P.courtBlue, fg: P.white, accent: P.kunyit },
  park: { x: 0, y: 288, w: 512, h: 96, style: 'board', lines: ['TAMAN PERMAINAN'], bg: P.leafDark, fg: P.cream, accent: P.kunyit },
  liga: { x: 512, y: 288, w: 512, h: 96, style: 'banner', lines: ['LIGA TAMAN HARMONI'], bg: P.cream, fg: P.ink, accent: P.sambal },
  runcit: { x: 0, y: 384, w: 512, h: 96, style: 'board', lines: ['KEDAI RUNCIT MEI LING'], bg: P.sambal, fg: P.cream, accent: P.kunyit },
  gunting: { x: 512, y: 384, w: 512, h: 96, style: 'board', lines: ['GUNTING RAMBUT MAJU'], bg: P.ink, fg: P.kunyit, accent: P.sambal },
  klinik: { x: 0, y: 480, w: 512, h: 96, style: 'board', lines: ['KLINIK HARMONI'], bg: P.white, fg: P.pandan, accent: P.pandan },
  dobi: { x: 512, y: 480, w: 512, h: 96, style: 'board', lines: ['DOBI BERSIH 24 JAM'], bg: P.langit, fg: P.cream, accent: P.white },
  basikal: { x: 0, y: 576, w: 512, h: 96, style: 'board', lines: ['KEDAI BASIKAL AH SENG'], bg: P.kunyit, fg: P.ink, accent: P.ink },
  bengkel: { x: 512, y: 576, w: 512, h: 96, style: 'board', lines: ['BENGKEL MOTOR ZUL'], bg: P.ungu, fg: P.cream, accent: P.kunyit },
  jalanHarmoni: { x: 0, y: 672, w: 384, h: 96, style: 'plate', lines: ['JALAN HARMONI'], bg: P.pandan, fg: P.white },
  jalanSekolah: { x: 384, y: 672, w: 384, h: 96, style: 'plate', lines: ['JALAN SEKOLAH'], bg: P.pandan, fg: P.white },
  tutup: { x: 768, y: 672, w: 256, h: 96, style: 'plate', lines: ['JALAN', 'DITUTUP'], bg: P.kunyit, fg: P.ink },
  graffitiA: { x: 0, y: 768, w: 256, h: 256, style: 'graffiti', lines: ['GENG', 'BESI'], bg: P.concrete, fg: P.ungu, accent: P.langit },
  graffitiB: { x: 256, y: 768, w: 256, h: 256, style: 'graffiti', lines: ['BESI', '4 LIFE'], bg: P.concrete, fg: P.sambal, accent: P.kunyit },
  menu: {
    x: 512,
    y: 768,
    w: 256,
    h: 256,
    style: 'menu',
    lines: ['MENU', 'ROTI CANAI|1.50', 'TEH TARIK|2.00', 'MILO AIS|2.50', 'NASI LEMAK|3.00', 'MAGGI GORENG|5.00'],
    bg: P.ink,
    fg: P.cream,
    accent: P.kunyit,
  },
  tv: { x: 768, y: 768, w: 256, h: 160, style: 'tv', lines: ['MAS 2 - 1 THA'], bg: P.grassDark, fg: P.white },
  surau: { x: 768, y: 928, w: 256, h: 96, style: 'board', lines: ['SURAU', 'AL-HIDAYAH'], bg: P.pandan, fg: P.cream, accent: P.kunyit },
} satisfies Record<string, SignDef>;

export type SignId = keyof typeof DEFS;

/** Signs that are light boxes or screens. Everything else is a painted board. */
export const LIT_SIGNS: ReadonlySet<SignId> = new Set<SignId>(['mamak', 'tv', 'klinik', 'dobi']);

function cellOf(d: SignDef): SignCell {
  const pad = 1.5;
  return {
    u0: (d.x + pad) / SIZE,
    u1: (d.x + d.w - pad) / SIZE,
    v0: 1 - (d.y + d.h - pad) / SIZE,
    v1: 1 - (d.y + pad) / SIZE,
  };
}

/** UV rectangle of every sign. */
export const SIGNS = Object.fromEntries(
  (Object.keys(DEFS) as SignId[]).map((k) => [k, cellOf(DEFS[k])]),
) as Record<SignId, SignCell>;

const hex = (c: number): string => '#' + c.toString(16).padStart(6, '0');
const FONT = '"Bungee", "Rubik", "Arial Black", Impact, sans-serif';

function fitText(g: CanvasRenderingContext2D, text: string, maxW: number, maxH: number, weight = '400'): number {
  let size = Math.floor(maxH);
  g.font = `${weight} ${size}px ${FONT}`;
  const w = g.measureText(text).width;
  if (w > maxW) size = Math.max(8, Math.floor((size * maxW) / w));
  g.font = `${weight} ${size}px ${FONT}`;
  return size;
}

function drawSign(g: CanvasRenderingContext2D, d: SignDef): void {
  const { x, y, w, h } = d;
  g.save();
  g.beginPath();
  g.rect(x, y, w, h);
  g.clip();
  g.fillStyle = hex(d.bg);
  g.fillRect(x, y, w, h);
  g.textAlign = 'center';
  g.textBaseline = 'middle';

  switch (d.style) {
    case 'board':
    case 'plate': {
      const accent = d.accent ?? d.fg;
      g.strokeStyle = hex(accent);
      g.lineWidth = d.style === 'plate' ? 5 : 7;
      g.strokeRect(x + 6, y + 6, w - 12, h - 12);
      const n = d.lines.length;
      const lineH = (h - 30) / n;
      for (let i = 0; i < n; i++) {
        fitText(g, d.lines[i], w - 48, lineH * 0.82);
        g.fillStyle = hex(d.fg);
        g.fillText(d.lines[i], x + w / 2, y + 15 + lineH * (i + 0.5) + 2);
      }
      break;
    }
    case 'banner': {
      const accent = hex(d.accent ?? d.fg);
      g.fillStyle = accent;
      g.fillRect(x, y, 26, h);
      g.fillRect(x + w - 26, y, 26, h);
      g.fillStyle = hex(P.kunyit);
      g.fillRect(x + 26, y, 12, h);
      g.fillRect(x + w - 38, y, 12, h);
      fitText(g, d.lines[0], w - 110, h * 0.56);
      g.fillStyle = hex(d.fg);
      g.fillText(d.lines[0], x + w / 2, y + h / 2 + 2);
      break;
    }
    case 'graffiti': {
      // Splatter first, then fat outlined letters, then drips.
      const accent = hex(d.accent ?? d.fg);
      g.fillStyle = accent;
      for (let i = 0; i < 26; i++) {
        const px = x + ((i * 97) % w);
        const py = y + ((i * 53 + 31) % h);
        g.beginPath();
        g.arc(px, py, 2 + ((i * 7) % 5), 0, Math.PI * 2);
        g.fill();
      }
      const n = d.lines.length;
      for (let i = 0; i < n; i++) {
        const cy = y + (h * (i + 0.5)) / n + (i === 0 ? 8 : -6);
        g.save();
        g.translate(x + w / 2, cy);
        g.rotate(i % 2 === 0 ? -0.1 : 0.07);
        fitText(g, d.lines[i], w - 36, (h / n) * 0.72);
        g.lineJoin = 'round';
        g.lineWidth = 14;
        g.strokeStyle = hex(P.ink);
        g.strokeText(d.lines[i], 0, 0);
        g.lineWidth = 6;
        g.strokeStyle = hex(P.white);
        g.strokeText(d.lines[i], 0, 0);
        g.fillStyle = i % 2 === 0 ? hex(d.fg) : accent;
        g.fillText(d.lines[i], 0, 0);
        g.restore();
      }
      g.fillStyle = hex(d.fg);
      for (let i = 0; i < 5; i++) {
        const px = x + 40 + i * 44;
        g.fillRect(px, y + h - 58 - ((i * 13) % 20), 5, 30 + ((i * 17) % 24));
      }
      break;
    }
    case 'menu': {
      const accent = hex(d.accent ?? d.fg);
      g.strokeStyle = hex(P.wood);
      g.lineWidth = 12;
      g.strokeRect(x + 6, y + 6, w - 12, h - 12);
      fitText(g, d.lines[0], w - 60, 40);
      g.fillStyle = accent;
      g.fillText(d.lines[0], x + w / 2, y + 42);
      const rows = d.lines.slice(1);
      const rowH = (h - 84) / rows.length;
      g.font = `400 ${Math.floor(rowH * 0.52)}px ${FONT}`;
      for (let i = 0; i < rows.length; i++) {
        const [name, price] = rows[i].split('|');
        const cy = y + 70 + rowH * (i + 0.5);
        g.textAlign = 'left';
        g.fillStyle = hex(d.fg);
        g.fillText(name, x + 24, cy, w - 100);
        g.textAlign = 'right';
        g.fillStyle = accent;
        g.fillText(price ?? '', x + w - 24, cy);
      }
      break;
    }
    case 'tv': {
      // A match on the telly: pitch stripes, centre circle, score bug.
      for (let i = 0; i < 6; i++) {
        g.fillStyle = hex(i % 2 === 0 ? P.grass : P.grassDark);
        g.fillRect(x + (w / 6) * i, y, w / 6 + 1, h);
      }
      g.strokeStyle = hex(P.white);
      g.lineWidth = 3;
      g.strokeRect(x + 12, y + 12, w - 24, h - 24);
      g.beginPath();
      g.moveTo(x + w / 2, y + 12);
      g.lineTo(x + w / 2, y + h - 12);
      g.stroke();
      g.beginPath();
      g.arc(x + w / 2, y + h / 2, 24, 0, Math.PI * 2);
      g.stroke();
      g.fillStyle = hex(P.sambal);
      for (const [px, py] of [[60, 50], [96, 104], [120, 70]]) g.fillRect(x + px, y + py, 8, 12);
      g.fillStyle = hex(P.kunyit);
      for (const [px, py] of [[170, 60], [150, 112], [204, 90]]) g.fillRect(x + px, y + py, 8, 12);
      g.fillStyle = hex(P.white);
      g.beginPath();
      g.arc(x + 136, y + 84, 4, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = hex(P.ink);
      g.fillRect(x + 14, y + 14, 120, 24);
      g.font = `400 14px ${FONT}`;
      g.fillStyle = hex(d.fg);
      g.fillText(d.lines[0], x + 74, y + 27);
      break;
    }
  }
  g.restore();
}

/** Wait briefly for the display font so the signs use it. Never rejects. */
export async function loadSignFont(): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts || !document.fonts.load) return;
  try {
    await Promise.race([
      document.fonts.load('40px "Bungee"'),
      new Promise<void>((resolve) => setTimeout(resolve, 400)),
    ]);
  } catch {
    // The fallback fonts are fine.
  }
}

export interface SignMaterials {
  painted: THREE.Material;
  lit: THREE.Material;
}

/** Paint the atlas. Returns null where there is no canvas (Node test scripts). */
export function createSignMaterials(): SignMaterials | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const g = canvas.getContext('2d');
  if (!g) return null;
  g.fillStyle = hex(P.concrete);
  g.fillRect(0, 0, SIZE, SIZE);
  for (const key of Object.keys(DEFS) as SignId[]) drawSign(g, DEFS[key]);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  // Physically based like the surfaces around them, so the sun, the sky light and the
  // tone mapping treat a signboard exactly as they treat the wall it hangs on.
  const painted = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6, metalness: 0 });
  // A light box: the face takes less of the daylight and gives the picture off itself,
  // so it keeps its colours under a roof and does not burn out in the sun.
  const lit = new THREE.MeshStandardMaterial({
    map: tex,
    color: 0x6a6a6a,
    emissiveMap: tex,
    emissive: 0xffffff,
    emissiveIntensity: 1,
    roughness: 0.35,
    metalness: 0,
  });
  painted.name = 'signs-painted';
  lit.name = 'signs-lit';
  return { painted, lit };
}
