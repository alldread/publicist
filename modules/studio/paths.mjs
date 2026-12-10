/**
 * paths.mjs: where the studio keeps everything that is not code. Nothing binary lives in the repo: the sounds
 * (make-sfx.mjs), the fonts (fetch-fonts.mjs), the drop in kit art and every render's staged media sit in one public
 * folder in the cache, copied into the Remotion bundle at render time.
 *   STUDIO_PUBLIC_DIR   that folder (default <cache>/studio/public)
 */
import path from 'node:path';
import { cacheDir, getKey } from '../../lib/env.mjs';

export function publicRoot() {
  return getKey('STUDIO_PUBLIC_DIR') || path.join(cacheDir(null), 'studio', 'public');
}
