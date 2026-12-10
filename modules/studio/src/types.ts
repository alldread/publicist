// TypeScript view of the edit plan (the truth is plan-core.js; keep the two in step).
export type Word = { word: string; start: number; end: number; br?: boolean };
export type CueKind = 'proof' | 'web' | 'logo' | 'image' | 'number' | 'quote' | 'name';
export type Anchor = 'left' | 'right' | 'top' | 'track' | 'above';
export type Cue = {
  id: string;
  kind: CueKind;
  t0: number;
  t1: number;
  anchor: Anchor;
  src?: string;        // web: the page card png; logo: the logo png; image: the photo (public paths, resolved by reel-render.mjs)
  text?: string;       // number: the figure as spoken ("$300 million"); quote: the words; name: the person; web/logo: the label under it
  sub?: string;        // a second line (the outlet, a role, the attribution)
  confidence?: number;
  render?: boolean;
  placement?: 'behind' | 'front';   // behind: between the room and the speaker's cutout; front: over everything
  support?: boolean;                 // a supporting article found for the clip's point (not something he referenced)
  proof?: 'headline' | 'youtube' | 'github' | 'homepage' | 'logo' | 'cutout';   // what a proof picture is
  w?: number; h?: number;            // proof: the picture's own size (the card scales it to its slot width)
  // the measured spot (context-cues.mjs), drawn as is by Callouts.tsx (2026-10-24). room: pinned to the room on the
  // anchor frame, moved by the camera track, behind him when there is a matte. head: above his hair, in front,
  // following his face center by `off`. The shares are the worst frame over the run's window.
  place?: { mode: 'room' | 'head'; x: number; y: number; w: number; h: number; tag: string; head: number; body: number; block: number; text: number; front: boolean; anchorT: number; off: [number, number] | null; memberW?: Record<string, number>; clearUntil?: number };
  run?: string | null; runIndex?: number; runSize?: number; runEach?: number;   // a run: one card at a time in the same spot, each replacing the last in place
  fontPx?: number;                   // headline crop: the title's CSS font size (the readability floor comes from it)
  hasMasthead?: boolean;             // headline crop: the outlet's own mark is in the shot (no label needed)
  mast?: string;                     // headline: the publication's logo png (its masthead from the page, or Wikipedia) for the band on top
  textRect?: { x: number; y: number; w: number; h: number };   // the must read region, card fractions
  url?: string; views?: number; claim?: string;
};
export type TrackFrame = { t: number; face: [number, number, number, number] | null; tip: [number, number] | null; pointing: boolean; board?: [number, number, number, number] | null };
// camera-track.py: the background's move since frame 0 at the footage's own rate, [dx, dy, scale, ok] on the canvas
export type Camera = { fps: number; frames: [number, number, number, number][]; reliable: boolean; okFrac: number; medianInliers: number; badSpans: [number, number][] };
export type Track = { fps: number; frames: TrackFrame[]; spans: { t0: number; t1: number; side: string; tip: [number, number] }[]; camera?: Camera | null };
export type Hook = { text: string; holdS: number; fadeS: number; shift: number | 'max'; pos: 'center' | 'bottom' | 'top'; bg: 'gradient' | 'none' | 'band'; fadeWhenSaid?: boolean };   // fadeWhenSaid (default on): the hook fades once he has said it; top = the bars look's top bar
// how the hook is set: the house hook (Fraunces cream, gold italic aha) or the bars hook (white Montserrat, gold aha, nothing fancy)
export type HookStyle = { font: 'hook' | 'caption'; weight: number; color: 'cream' | 'white'; goldItalic: boolean; shadow: boolean; grow: boolean; letterSpacing: string; lineHeight: number; transform: 'none' | 'uppercase' };
// a card from the kit. `at`: seconds into its beat.
// title: the clip's own words from index `from` to `to`, landing as he says them, the word he is on on the gold block
// icon: one line icon from the kit that draws itself (`icon`), a short `label` under it, `gold` lights it
// type: a line that types itself (a site name, a search)
// grid: small icon tiles (`icons`), one of them (`lit`, an index) picked out in gold at `litAt` seconds after it lands
export type StageItem = {
  id: string; kind: 'title' | 'icon' | 'type' | 'grid' | 'slide'; at: number; sound?: false; src?: string;
  from?: number; to?: number; breaks?: number[]; size?: number; end?: string;
  icon?: string; label?: string; gold?: boolean; text?: string;
  icons?: string[]; cols?: number; lit?: number; litAt?: number;
};
// long form looks  and a punch in: a hard cut to z (or a slow push to z) from t0 to t1
export type LongLook = 'studio' | 'loft' | 'gallery' | 'paper' | 'ink' | 'split' | 'fullframe' | 'letterbox' | 'card';
export type Punch = { t0: number; t1: number; z: number; push?: boolean };
export type Beat = { id: string; layout: 'center' | 'left' | 'right' | 'punch' | 'split' | 'out' | 'back'; t0: number; t1: number; items: StageItem[] };
export type EditPlan = {
  slug: string;
  base: string;
  duration: number;
  fps: number;
  size: [number, number];
  look: 'fullframe' | 'coaching' | 'card' | 'bars' | 'stage' | LongLook;
  // long form (2026-11-20): the Long composition's plans carry format 'long' (plan-core normalizeLong)
  format?: 'long';
  punches?: Punch[];
  // the stage look (2026-11-18): the fast edit. beats touch end to end and cover the clip
  stage?: { preset?: 'studio' | 'loft' | 'gallery'; drawn?: string | null; setPos?: string; style: 'paper' | 'ink' | 'split' | 'set' | 'room' | 'plain'; plate: string | null; set?: string | null; cards?: 'set' | 'ink' | 'split' | 'paper'; srcW?: number; faceX: number; faceY: number; zoom: number; push: number; face?: [number, number, number, number]; nudge?: number; setY?: number; setW?: number; setH?: number };
  beats?: Beat[];
  sounds?: { t: number; name: string; vol?: number }[];
  video?: { w: number; h: number } | null;   // the base's own size (bars: the cut chain writes it; reel-render probes it when missing)
  hook: Hook;
  words: Word[];
  captions: { size: number; perGroup: number; seamSpans?: [number, number][]; none?: boolean };
  cues: Cue[];
  track?: Track | null;
  matte?: string | null;             // the speaker cutout webm (public path), needed for any behind cue
  sfx?: boolean;                     // the swish on cards (default true)
  avoid?: [number, number, number, number][];   // boxes a card never covers
  card?: { topic: string; label: string; handle: string; logo?: string | null; lifeS: number } | null;   // look card: the framed show card (brand.yaml show_card)
  brand?: import('./theme').Brand;   // brand.yaml brand block (colors, fonts), filled in by render.mjs
  style?: Record<string, any>;
  styleCycle?: { seg: number; variants: { style?: Record<string, unknown>; hookText?: string }[] };
  // the long form intro : open close on his face and zoom out with a shimmer whoosh, the speaker cut out on
  // a dark stage with gold light that fades into his real room. zoom: the opening scale; out: seconds of the pull back;
  // hold: when the stage starts fading; fade: its length. Long only, needs a matte and the room plate.
  intro?: { zoom?: number; out?: number; hold?: number; fade?: number } | null;
  debug?: boolean;
};
export type Layout = {
  look: string; videoH: number; videoTop: number; capTop: number; capH: number; capSize: number; capPad: number; capTransform: 'uppercase' | 'none'; capWeight: number;
  hookTop: number; hookH: number; hookPad: number; hookAlign: 'left' | 'center'; hookJustify: 'center' | 'flex-end';
  hookMin: number; hookMax: number; featherY: number | null; featherH: number; panelY: number | null; hookBg: string; hookShift: number;
  hookStyle: HookStyle;
};
