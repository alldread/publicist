export type Look = {
  name: string; bg: string; panel: string; card: string; ink: string; muted: string; line: string;
  gold: string; goldHi: string; goldSoft: string; goldText: string; edge: string; shadow: string;
  glow: string[]; grain: number; grainBlend: string; cardBg: string; cardInk: string; backdrop: string | null; blur?: number;
};
export type LookName = 'paper' | 'night' | 'glass';
export const LOOKS: Record<LookName, Look>;
export const KIT_FONTS: { display: string; body: string; mono: string };
export function lookColors(): Record<string, string>;
