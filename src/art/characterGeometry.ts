/**
 * The geometry of a character from its CharacterLook: which pieces of the model it
 * wears and what colour each slot gets. One merged, skinned geometry per look and level of
 * detail, so the whole body is a single draw call.
 *
 * Geometries are cached by look and reference counted: two characters with the same look share
 * one geometry, and the last release disposes it.
 */
import * as THREE from 'three';
import type { Accessory, Build, CharacterLook, HairStyle, Outfit } from '../core/contracts';
import { colorDistance, luminance, mixColor, shade } from './builder';
import { MAT_CLOTH, MAT_HAIR, MAT_SKIN } from './cel';
import { bodyNames } from './bodyLoader';
import { dressModel, type Paint } from './model';
import { BUILD_DIMS } from './skeleton';

const INK = 0x1b1a2e;
const WHITE = 0xf5f5f5;
const CREAM = 0xfff4dc;
const KUNYIT = 0xffc21a;

/** A CharacterLook with every optional field filled in. */
export interface ResolvedLook {
  skin: number;
  hairStyle: HairStyle;
  hairColor: number;
  kit: number;
  shorts: number;
  outfit: Outfit;
  accessory: Accessory;
  build: Build;
  scale: number;
}

export function resolveLook(look: CharacterLook): ResolvedLook {
  const scale = look.scale ?? 1;
  return {
    skin: look.skinTone,
    hairStyle: look.hairStyle,
    hairColor: look.hairColor,
    kit: look.kitColor,
    shorts: look.shortsColor,
    outfit: look.outfit ?? 'kit',
    accessory: look.accessory ?? 'none',
    build: look.build ?? 'normal',
    scale: Number.isFinite(scale) && scale > 0 ? scale : 1,
  };
}

/** Cache key. Scale is left out: it is applied to the rig, not baked into the geometry. */
export function lookKey(l: ResolvedLook): string {
  return `${l.skin}|${l.hairStyle}|${l.hairColor}|${l.kit}|${l.shorts}|${l.outfit}|${l.accessory}|${l.build}`;
}

/* ------------------------------------------------------------------ */
/* Cache                                                               */
/* ------------------------------------------------------------------ */

/** 0 = the detailed model, 1 = the light one for the distance. */
export type DetailLevel = 0 | 1;

interface Entry {
  geometry: THREE.BufferGeometry;
  refs: number;
}
const cache = new Map<string, Entry>();

export function acquireCharacterGeometry(look: ResolvedLook, level: DetailLevel): { key: string; geometry: THREE.BufferGeometry } {
  const key = `${lookKey(look)}|${level}`;
  let entry = cache.get(key);
  if (!entry) {
    entry = { geometry: buildCharacterGeometry(look, level), refs: 0 };
    cache.set(key, entry);
  }
  entry.refs++;
  return { key, geometry: entry.geometry };
}

export function releaseCharacterGeometry(key: string): void {
  const entry = cache.get(key);
  if (!entry) return;
  entry.refs--;
  if (entry.refs <= 0) {
    entry.geometry.dispose();
    cache.delete(key);
  }
}

/** Number of distinct character geometries alive (for tests). */
export function characterGeometryCount(): number {
  return cache.size;
}

/* ------------------------------------------------------------------ */
/* Clothes and colours                                                 */
/* ------------------------------------------------------------------ */

const BODY = ['head', 'eyes', 'lids', 'face', 'neck', 'hand'] as const;

const WEAR: Record<Outfit, readonly string[]> = {
  kit: ['torso_kit', 'collar_kit', 'sleeve_short', 'arm', 'shorts', 'knee', 'sock', 'boot'],
  casual: ['torso_casual', 'collar_casual', 'sleeve_short', 'arm', 'trousers_slim', 'boot'],
  coach: ['torso_coach', 'collar_coach', 'sleeve_long', 'trousers_slim', 'boot'],
  elder: ['torso_elder', 'collar_elder', 'sleeve_long', 'trousers_wide', 'sandal'],
};

/** The pieces of the model a look is made of. */
export function partsFor(l: ResolvedLook): string[] {
  const parts: string[] = [...BODY, ...WEAR[l.outfit]];
  const hat = l.accessory === 'cap' || l.accessory === 'songkok';
  if (l.hairStyle !== 'bald') {
    parts.push(`hair_${l.hairStyle}_low`);
    // A hat flattens everything that stands up.
    if (!hat) parts.push(`hair_${l.hairStyle}_top`);
  }
  if (l.accessory !== 'none') parts.push(l.accessory);
  return parts;
}

/** Corner shade: cloth and hair just darken, skin turns warmer first. */
const SHADE_CLOTH = [0.62, 0.6, 0.54] as const;
const SHADE_SKIN = [0.38, 0.6, 0.66] as const;
const SHADE_HAIR = [0.6, 0.6, 0.55] as const;

/** A headband that can be told from the hair and the skin it lies on. */
function bandColor(l: ResolvedLook): number {
  let band = l.shorts;
  if (colorDistance(band, l.hairColor) < 0.25 || colorDistance(band, l.skin) < 0.2) {
    band = colorDistance(l.kit, l.hairColor) > 0.3 ? l.kit : luminance(l.hairColor) < 0.5 ? WHITE : INK;
  }
  if (colorDistance(band, l.hairColor) < 0.2) band = luminance(l.hairColor) < 0.5 ? WHITE : 0xe23d28;
  return band;
}

function colorsFor(l: ResolvedLook): Record<string, number> {
  const top = l.kit;
  const bottom = l.shorts;
  const close = colorDistance(top, bottom) < 0.18;
  const topDark = luminance(top) < 0.25 ? mixColor(top, 0xffffff, 0.18) : shade(top, 0.82);
  const trim = l.outfit === 'coach' ? WHITE : close ? (luminance(top) < 0.45 ? WHITE : INK) : bottom;
  const sporty = l.outfit === 'kit';
  const darkKit = luminance(top) < 0.16 && luminance(bottom) < 0.16;
  const boot = sporty ? (darkKit ? 0xe9e4d6 : 0x22222c) : l.outfit === 'coach' ? 0xf2ede0 : 0xe9e4d6;
  const flash = sporty ? (colorDistance(top, boot) > 0.25 ? top : trim) : l.outfit === 'coach' ? 0x22222c : shade(0x6b4a2f, 1.2);
  const cap = top;
  return {
    skin: l.skin,
    skin_dark: shade(l.skin, 0.74),
    lip: mixColor(shade(l.skin, 0.5), 0x8c3a34, 0.28),
    hair: l.hairColor,
    hair_light: shade(l.hairColor, luminance(l.hairColor) < 0.25 ? 1.3 : 0.88),
    scalp: mixColor(l.skin, l.hairColor, 0.55),
    brow: shade(l.hairColor, luminance(l.hairColor) > 0.6 ? 0.72 : 1),
    white: 0xfafafa,
    ink: INK,
    iris: 0x3a2014,
    iris_light: 0xa8662f,
    top,
    top_dark: topDark,
    trim,
    bottom,
    bottom_dark: shade(bottom, luminance(bottom) < 0.1 ? 1.25 : 0.72),
    sock: top,
    boot,
    sole: sporty ? (boot === 0x22222c ? 0xf2ede0 : 0x22222c) : l.outfit === 'coach' ? 0x22222c : 0x6b4a2f,
    flash,
    strap: 0x3a2a20,
    cap,
    brim: shade(cap, luminance(cap) < 0.2 ? 1.35 : 0.74),
    button: luminance(cap) < 0.6 ? WHITE : INK,
    songkok: 0x17161f,
    songkok_top: 0x2d2b3a,
    band: bandColor(l),
    cuff: l.outfit === 'coach' ? trim : topDark,
    stripe: l.outfit === 'coach' ? trim : top,
    leg_stripe: l.outfit === 'coach' ? trim : bottom,
    whistle: KUNYIT,
    cord: CREAM,
  };
}

const SKIN_SLOTS = new Set(['skin', 'skin_dark', 'lip', 'scalp']);
const HAIR_SLOTS = new Set(['hair', 'hair_light']);

function paintFor(l: ResolvedLook): Paint[] {
  const colors = colorsFor(l);
  return bodyNames().slots.map((name) => {
    const hex = colors[name];
    if (hex === undefined) throw new Error(`[art] no colour for the slot ${name}`);
    const skin = SKIN_SLOTS.has(name);
    const hair = HAIR_SLOTS.has(name);
    return {
      color: new THREE.Color(hex),
      material: skin ? MAT_SKIN : hair ? MAT_HAIR : MAT_CLOTH,
      shade: skin ? SHADE_SKIN : hair ? SHADE_HAIR : SHADE_CLOTH,
    };
  });
}

export function buildCharacterGeometry(l: ResolvedLook, level: DetailLevel): THREE.BufferGeometry {
  return dressModel(partsFor(l), paintFor(l), BUILD_DIMS[l.build], level);
}
