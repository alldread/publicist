// Studio config: what `npx remotion studio` / `render` use when run from this folder.
// The production path is render.mjs, which sets the same options through the Node API. The public folder lives in
// the cache (paths.mjs); `node render.mjs <plan> --studio` prints the command that opens Remotion Studio on it.
import { Config } from '@remotion/cli/config';

Config.setVideoImageFormat('jpeg');
Config.setOverwriteOutput(true);
Config.setHardwareAcceleration('if-possible');   // VideoToolbox on a Mac, the GPU encoder elsewhere when there is one
