#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const [bundleDir, propsFile, out, compId = 'Reel', scaleArg = '1', crfArg = '17'] = process.argv.slice(2);
if (!bundleDir || !propsFile || !out) { console.error('usage: render-box.mjs <bundleDir> <props.json> <out.mp4> <Composition> <scale> <crf>'); process.exit(1); }
const { renderMedia, selectComposition } = await import(pathToFileURL(path.join(HERE, 'node_modules', '@remotion', 'renderer', 'dist', 'index.js')).href);
const inputProps = JSON.parse(fs.readFileSync(propsFile, 'utf8'));
const t0 = Date.now();
const composition = await selectComposition({ serveUrl: bundleDir, id: compId, inputProps });
await renderMedia({
  serveUrl: bundleDir, composition, inputProps,
  codec: 'h264', outputLocation: out, crf: Number(crfArg),
  hardwareAcceleration: 'if-possible',
  audioCodec: 'aac', audioBitrate: '160k',
  scale: Number(scaleArg), logLevel: 'warn', chromiumOptions: { gl: 'angle' },
});
console.log(`rendered ${composition.durationInFrames} frames of ${compId} in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
