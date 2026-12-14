// Deterministic, original procedural paper and mechanical Foley (not recordings).
// Writes binary assets only; never installs packages or edits project configuration.
// Images require an existing sharp installation; set SHARP_MODULE to its absolute path.
import { createRequire } from 'node:module';
import { access, writeFile, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createHash } from 'node:crypto';

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('../', import.meta.url));
const out = path.join(root, 'public/assets');
const inputs = process.env.ASSET_INPUT_DIR || path.resolve(root, 'source-assets');
const args = new Set(process.argv.slice(2));
const audioOnly = args.has('--audio-only');
const imagesOnly = args.has('--images-only');
if ([...args].some(arg => !['--audio-only', '--images-only'].includes(arg)) || (audioOnly && imagesOnly)) {
  throw new Error('Usage: node scripts/generate-assets.mjs [--audio-only | --images-only]');
}
await access(out); // Caller creates this directory after checking its parent.
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
function random(seed) {
  let state = seed >>> 0;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
}
async function report(name) {
  const bytes = await readFile(path.join(out, name));
  console.log(`${name}: ${bytes.length} bytes; sha256=${createHash('sha256').update(bytes).digest('hex')}`);
}

async function generateImages() {
  let sharp;
  try {
    sharp = require(process.env.SHARP_MODULE || 'sharp');
  } catch {
    throw new Error('Set SHARP_MODULE to an existing sharp module; no project dependency changes are needed.');
  }
  await sharp(path.join(inputs, 'diary-soft-focus-garden-background_1793674241039_1ba3b599.png'))
    .rotate().resize({ width: 1792, withoutEnlargement: true })
    .webp({ quality: 88, effort: 6 }).toFile(path.join(out, 'garden.webp'));

  const { data, info } = await sharp(path.join(inputs, 'diary-chamomile-delphinium-bouquet_1793674261368_13fc92f5.png'))
    .rotate().removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const count = width * height;
  const background = new Uint8Array(count);
  const queue = new Int32Array(count);
  let start = 0, end = 0;
  // Source-specific petal protection regions, measured on the 1024x1536 original.
  // The broader neutral threshold elsewhere also removes the pale studio shadow.
  // Nothing is globally keyed: removal still requires a path to an image border.
  const daisies = [[405, 440, 116, 91], [259, 579, 106, 98], [482, 641, 126, 110], [588, 784, 73, 76], [747, 760, 112, 110]];
  function visit(index) {
    if (background[index]) return;
    const r = data[index * 3], g = data[index * 3 + 1], b = data[index * 3 + 2];
    const x = (index % width) * 1024 / width, y = Math.floor(index / width) * 1536 / height;
    const petal = daisies.some(([cx, cy, rx, ry]) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1);
    if (Math.min(r, g, b) >= (petal ? 249 : 220) && Math.max(r, g, b) - Math.min(r, g, b) <= (petal ? 5 : 10)) {
      background[index] = 1;
      queue[end++] = index;
    }
  }
  for (let x = 0; x < width; x++) { visit(x); visit((height - 1) * width + x); }
  for (let y = 0; y < height; y++) { visit(y * width); visit(y * width + width - 1); }
  while (start < end) {
    const p = queue[start++], x = p % width, y = Math.floor(p / width);
    if (x > 0) visit(p - 1);
    if (x < width - 1) visit(p + 1);
    if (y > 0) visit(p - width);
    if (y < height - 1) visit(p + width);
  }
  const hardAlpha = Buffer.from(background.map(value => value ? 0 : 255));
  // Explicit minimum filter contracts opaque pixels, trimming one source pixel
  // of white matte. Avoid morphology APIs with differing black/white semantics.
  const contractedAlpha = Buffer.from(hardAlpha);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const p = y * width + x;
      if (!hardAlpha[p - 1] || !hardAlpha[p + 1] || !hardAlpha[p - width] || !hardAlpha[p + width]) contractedAlpha[p] = 0;
    }
  }
  const alpha = await sharp(contractedAlpha, { raw: { width, height, channels: 1 } })
    .blur(0.55).toColourspace('b-w').raw().toBuffer();
  const rgba = Buffer.alloc(count * 4);
  for (let p = 0; p < count; p++) {
    const a = alpha[p] / 255;
    for (let c = 0; c < 3; c++) {
      // Unmatte against the observed 252-white studio background at feathered edges.
      rgba[p * 4 + c] = a > 0 ? clamp(Math.round((data[p * 3 + c] - 252 * (1 - a)) / a), 0, 255) : 0;
    }
    rgba[p * 4 + 3] = alpha[p];
  }
  await sharp(rgba, { raw: { width, height, channels: 4 } })
    .resize(500, 750, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png({ compressionLevel: 9 }).toFile(path.join(out, 'bouquet.png'));
  console.log(`Bouquet: removed ${end} border-connected near-white pixels (${(100 * end / count).toFixed(1)}%).`);

  // Subtle warm paper: bounded micrograin plus tiny, wrapped directional fibers.
  const size = 256, rng = random(0x50415045);
  const grain = new Float32Array(size * size);
  for (let p = 0; p < grain.length; p++) grain[p] = (rng() + rng() + rng() - 1.5) * 1.0;
  for (let fiber = 0; fiber < 1700; fiber++) {
    const x = rng() * size, y = rng() * size;
    const angle = rng() * Math.PI * 2, length = 3 + rng() * 15;
    const strength = (rng() - 0.5) * 1.7;
    for (let d = 0; d < length; d += 0.5) {
      const px = (Math.floor(x + Math.cos(angle) * d) + size) % size;
      const py = (Math.floor(y + Math.sin(angle) * d) + size) % size;
      grain[py * size + px] += strength * Math.sin(Math.PI * d / length) * 0.5;
    }
  }
  const paper = Buffer.alloc(size * size * 3);
  for (let p = 0; p < grain.length; p++) {
    const value = clamp(grain[p], -3, 3);
    [249, 247, 240].forEach((base, c) => { paper[p * 3 + c] = Math.round(base + value); });
  }
  await sharp(paper, { raw: { width: size, height: size, channels: 3 } })
    .png({ compressionLevel: 9 }).toFile(path.join(out, 'paper.png'));
  for (const name of ['garden.webp', 'bouquet.png', 'paper.png']) await report(name);
}

const sampleRate = 44100;
// Contact noise excites damped, inharmonic modal resonators. No stock samples,
// recordings, downloaded audio or pure sine-wave notification substitutes.
function strike(buffer, rng, time, gain, body = 1, decay = 0.022) {
  const offset = Math.round(time * sampleRate);
  const frequencies = [731, 1643, 2879, 4217, 6131].map(hz => hz * body);
  const modes = frequencies.map((hz, i) => {
    const radius = Math.exp(-1 / (sampleRate * decay * (1 - i * 0.12)));
    return { a: 2 * radius * Math.cos(2 * Math.PI * hz / sampleRate), b: radius * radius, y1: 0, y2: 0, weight: 0.2 / (1 + i * 0.6) };
  });
  let low = 0, last = 0;
  const length = Math.min(buffer.length - offset, Math.ceil(decay * 7 * sampleRate));
  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    const noise = rng() * 2 - 1;
    low += 0.15 * (noise - low);
    const excitation = noise * Math.exp(-t / 0.00065);
    let modal = 0;
    for (const mode of modes) {
      const next = mode.a * mode.y1 - mode.b * mode.y2 + excitation;
      mode.y2 = mode.y1; mode.y1 = next;
      modal += next * mode.weight;
    }
    const contact = (noise - last) * 0.18 * Math.exp(-t / 0.0028);
    const bodyThud = low * 1.2 * Math.exp(-t / 0.008);
    buffer[offset + i] += gain * (modal * 0.2 + contact + bodyThud);
    last = noise;
  }
}
function friction(buffer, rng, begin, duration, gain, speed = 73) {
  let low = 0, previous = 0;
  const offset = Math.round(begin * sampleRate);
  for (let i = 0; i < Math.round(duration * sampleRate) && offset + i < buffer.length; i++) {
    const t = i / sampleRate, progress = t / duration;
    const noise = rng() * 2 - 1;
    low += 0.11 * (noise - low);
    const filtered = low - previous * 0.7;
    previous = low;
    const tooth = (t * speed) % 1;
    const flutter = 0.35 + 0.65 * Math.exp(-tooth * 6);
    const envelope = Math.min(1, t / 0.012, (duration - t) / 0.025);
    buffer[offset + i] += gain * filtered * flutter * envelope * (1 - progress * 0.25);
  }
}
function bell(buffer, rng) {
  const modes = [[1613, 0.115, 1], [2579, 0.085, 0.6], [3527, 0.058, 0.32], [4711, 0.038, 0.18]];
  for (const [frequency, decay, gain] of modes) {
    const r = Math.exp(-1 / (sampleRate * decay));
    const a = 2 * r * Math.cos(2 * Math.PI * frequency / sampleRate);
    let y1 = 0, y2 = 0;
    for (let i = 0; i < buffer.length; i++) {
      const t = i / sampleRate;
      const input = (rng() * 2 - 1) * Math.exp(-t / 0.00035);
      const y = a * y1 - r * r * y2 + input;
      y2 = y1; y1 = y;
      buffer[i] += y * gain * 0.1;
    }
  }
  strike(buffer, rng, 0, 0.14, 1.1, 0.009);
  strike(buffer, rng, 0.006, 0.035, 1.23, 0.006);
}
async function saveWav(name, buffer, peakLimit) {
  // Remove DC with a gentle high-pass and fade the final 12ms; avoid clipping.
  let previousInput = 0, previousOutput = 0, peak = 0;
  for (let i = 0; i < buffer.length; i++) {
    const input = buffer[i];
    const output = input - previousInput + 0.997 * previousOutput;
    previousInput = input; previousOutput = output;
    const fade = clamp((buffer.length - 1 - i) / (sampleRate * 0.012), 0, 1);
    buffer[i] = output * fade * Math.min(1, i / 8);
    peak = Math.max(peak, Math.abs(buffer[i]));
  }
  const scale = peakLimit / Math.max(peak, 1e-9);
  const bytes = Buffer.alloc(44 + buffer.length * 2);
  bytes.write('RIFF', 0); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write('WAVE', 8);
  bytes.write('fmt ', 12); bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22); bytes.writeUInt32LE(sampleRate, 24);
  bytes.writeUInt32LE(sampleRate * 2, 28); bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36); bytes.writeUInt32LE(buffer.length * 2, 40);
  let sum = 0;
  for (let i = 0; i < buffer.length; i++) {
    const value = buffer[i] * scale;
    sum += value * value;
    bytes.writeInt16LE(Math.round(clamp(value, -1, 1) * 32767), 44 + i * 2);
  }
  await writeFile(path.join(out, name), bytes);
  console.log(`${name}: ${(1000 * buffer.length / sampleRate).toFixed(0)}ms; peak ${(20 * Math.log10(peakLimit)).toFixed(1)}dBFS; RMS ${(20 * Math.log10(Math.sqrt(sum / buffer.length))).toFixed(1)}dBFS`);
  await report(name);
}
async function generateAudio() {
  for (let variant = 1; variant <= 3; variant++) {
    const rng = random(0x4b455900 + variant);
    const buffer = new Float64Array(Math.round(sampleRate * (0.083 + variant * 0.01)));
    strike(buffer, rng, 0, 1, 0.89 + variant * 0.075, 0.011);
    strike(buffer, rng, 0.012 + variant * 0.002, 0.45, 1.11 + variant * 0.06, 0.008);
    strike(buffer, rng, 0.036 + variant * 0.003, 0.18, 0.7, 0.010);
    friction(buffer, rng, 0.004, 0.042, 0.25);
    await saveWav(`key-${variant}.wav`, buffer, 0.22);
  }
  {
    const rng = random(0x53504143), buffer = new Float64Array(sampleRate * 0.16);
    strike(buffer, rng, 0, 1, 0.60, 0.018);
    strike(buffer, rng, 0.013, 0.52, 0.82, 0.012);
    strike(buffer, rng, 0.061, 0.28, 0.72, 0.016);
    friction(buffer, rng, 0.01, 0.07, 0.32);
    await saveWav('space.wav', buffer, 0.23);
  }
  {
    const rng = random(0x52455455), buffer = new Float64Array(sampleRate * 0.3);
    strike(buffer, rng, 0, 0.8, 0.68, 0.018);
    friction(buffer, rng, 0.015, 0.231, 0.72, 97);
    for (let i = 0; i < 8; i++) strike(buffer, rng, 0.04 + i * 0.022, 0.08, 0.9 + i * 0.018, 0.005);
    strike(buffer, rng, 0.238, 1, 0.56, 0.012);
    strike(buffer, rng, 0.255, 0.34, 1.05, 0.008);
    await saveWav('return.wav', buffer, 0.22);
  }
  {
    const rng = random(0x42454c4c), buffer = new Float64Array(sampleRate * 0.55);
    bell(buffer, rng);
    await saveWav('bell.wav', buffer, 0.16);
  }
  {
    const rng = random(0x454a4543), buffer = new Float64Array(sampleRate * 0.6);
    strike(buffer, rng, 0, 0.7, 0.65, 0.018);
    friction(buffer, rng, 0.026, 0.50, 1.1, 43);
    for (let i = 0; i < 13; i++) strike(buffer, rng, 0.037 + i * 0.035, 0.10 + 0.06 * rng(), 0.61 + rng() * 0.2, 0.005);
    strike(buffer, rng, 0.514, 0.46, 0.74, 0.012);
    strike(buffer, rng, 0.544, 0.19, 0.90, 0.009);
    await saveWav('eject.wav', buffer, 0.18);
  }
}
if (!audioOnly) await generateImages();
if (!imagesOnly) await generateAudio();
