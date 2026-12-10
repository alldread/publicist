// settings.mjs: the thumbnail settings of a brand, read from brand.yaml (thumbnails:) with defaults (pure).
// Every value here was one person's taste in the original system; here each is a brand setting (projects/example/brand.yaml).
import { longFormSettings } from '../../long-form/lib/settings.mjs';
import { DEFAULT_FONTS } from './fonts.mjs';

export const DEFAULT_WHAT_WINS = 'show the claim people believe and then contradict it, or say what it means for the viewer; the title says what happens, the thumbnail says what it means or shows the most shocking fact; a number reads biggest; never repeat the title.';
export const DEFAULT_RESEARCH = 'On teaching channels the packaging that tends to hold up is the framework itself: the lesson on a whiteboard behind the speaker with two or three blunt lowercase words, one surprising sum on a card, or a numbered list where only the first item can be read. Glossy stock money pictures tend to do worst.';

const hex = (v, d) => (/^#?[0-9a-f]{6}$/i.test(String(v || '')) ? `#${String(v).replace('#', '')}` : d);

export function thumbSettings(data = {}) {
  const lf = longFormSettings(data);
  const t = data.thumbnails || {};
  const colors = lf.colors || {};
  return {
    speaker: lf.speaker,
    about: lf.about,
    audience: lf.audience,
    noDashes: lf.noDashes,
    dashRe: lf.dashRe,
    avoidRe: lf.avoidRe,
    whatWins: t.what_wins || DEFAULT_WHAT_WINS,
    research: t.research || DEFAULT_RESEARCH,
    sceneTopic: t.scene_topic || 'the subject of the video',
    introSeconds: Number(t.intro_seconds) || 45,
    launchMinutes: Number(t.launch_minutes) || Number(data.publish?.youtube?.launch_swap_minutes) || 60,
    keepStyles: Array.isArray(t.keep_styles) && t.keep_styles.length ? t.keep_styles : ['board', 'list', 'proof'],
    colors: {
      accent: hex(t.accent, hex(colors.accent, '#FFC828')),      // the payoff word on the scene looks
      bar: hex(t.bar_color, '#C8683C'),                           // the word bar on the research looks
    },
    fonts: { ...DEFAULT_FONTS, ...(data.brand?.fonts?.display ? { display: data.brand.fonts.display } : {}), ...(t.fonts || {}) },
    subject: t.subject || 'person',
  };
}

export async function loadThumbSettings() {
  const { loadProject } = await import('../../../lib/env.mjs');
  const project = await loadProject();
  return thumbSettings(project.data || {});
}
