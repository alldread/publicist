#!/usr/bin/env node
/**
 * The example brand's drawings, kept as code so the repo holds no image files.
 * `node art.mjs <dir>` writes art/seedling.svg and art/tag.svg into <dir> (demo.sh does this).
 * Real posts use the brand's own photos: a cut out PNG with a transparent background, dropped in
 * the batch folder or the brand folder and named in concepts.json as picture.src.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const ART = {
  'seedling.svg': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 720" width="600" height="720">
  <path d="M300 430 C 296 360, 300 300, 312 240" fill="none" stroke="#5E8C4A" stroke-width="14" stroke-linecap="round"/>
  <path d="M310 300 C 250 250, 170 262, 128 300 C 186 340, 262 338, 310 300 Z" fill="#6FA055"/>
  <path d="M312 300 C 262 286, 190 296, 128 300" fill="none" stroke="#4E7A3C" stroke-width="5" stroke-linecap="round"/>
  <path d="M314 244 C 360 168, 452 150, 506 176 C 470 246, 386 268, 314 244 Z" fill="#7DB063"/>
  <path d="M316 244 C 372 222, 444 192, 506 176" fill="none" stroke="#4E7A3C" stroke-width="5" stroke-linecap="round"/>
  <path d="M306 372 C 360 340, 420 348, 452 376 C 404 404, 346 402, 306 372 Z" fill="#5E8C4A"/>
  <ellipse cx="300" cy="438" rx="214" ry="30" fill="#5B3A22"/>
  <path d="M94 432 H506 L476 470 H124 Z" fill="#C7683E"/>
  <path d="M124 470 H476 L436 700 H164 Z" fill="#B65A33"/>
  <path d="M124 470 H476 L470 500 H130 Z" fill="#9E4C2A"/>
  <path d="M206 520 L190 680" stroke="#C7683E" stroke-width="10" stroke-linecap="round" opacity=".55"/>
</svg>
`,
  // three pots in a row, one price tag on a string: the season, priced once
  'tag.svg': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 560" width="900" height="560">
  <g fill="#B65A33"><path d="M60 330 H260 L240 540 H80 Z"/><path d="M350 330 H550 L530 540 H370 Z"/><path d="M640 330 H840 L820 540 H660 Z"/></g>
  <g fill="#9E4C2A"><path d="M52 318 H268 V352 H52 Z"/><path d="M342 318 H558 V352 H342 Z"/><path d="M632 318 H848 V352 H632 Z"/></g>
  <g fill="none" stroke="#5E8C4A" stroke-width="12" stroke-linecap="round"><path d="M160 318 C 158 270, 164 236, 176 206"/><path d="M450 318 C 446 250, 452 200, 468 160"/><path d="M740 318 C 738 280, 742 256, 750 236"/></g>
  <g fill="#6FA055"><path d="M172 236 C 210 196, 262 196, 286 214 C 254 248, 210 252, 172 236 Z"/><path d="M462 196 C 412 150, 352 156, 322 184 C 368 216, 424 216, 462 196 Z"/><path d="M466 166 C 504 110, 570 100, 606 120 C 576 170, 516 184, 466 166 Z"/><path d="M748 252 C 712 222, 670 226, 650 246 C 684 270, 722 270, 748 252 Z"/></g>
  <path d="M556 120 C 620 70, 700 60, 760 96" fill="none" stroke="#8A8F98" stroke-width="5"/>
  <g transform="rotate(14 820 150)"><path d="M760 96 H900 V206 H760 L726 151 Z" fill="#F7F8FA" stroke="#16181D" stroke-width="6" stroke-linejoin="round"/><circle cx="752" cy="151" r="9" fill="#16181D"/><path d="M790 134 H872 M790 168 H850" stroke="#16181D" stroke-width="12" stroke-linecap="round"/></g>
</svg>
`,
};

if (import.meta.url === `file://${process.argv[1]}`) {
  const dir = process.argv[2];
  if (!dir) { console.error('usage: node art.mjs <batchDir>'); process.exit(1); }
  mkdirSync(join(dir, 'art'), { recursive: true });
  for (const [name, svg] of Object.entries(ART)) writeFileSync(join(dir, 'art', name), svg);
  console.log(`wrote ${Object.keys(ART).length} drawings to ${join(dir, 'art')}`);
}
