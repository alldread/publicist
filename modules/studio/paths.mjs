import path from 'node:path';
import { cacheDir, getKey } from '../../lib/env.mjs';

export function publicRoot() {
  return getKey('STUDIO_PUBLIC_DIR') || path.join(cacheDir(null), 'studio', 'public');
}
