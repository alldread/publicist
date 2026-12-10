// The stage look's sounds (2026-11-18): one quiet effect per change on screen, from the list plan-core's stageSounds()
// works out (paper sliding on a layout change, the marker as a drawing goes on, a squeak for the gold marker). The files are sfx/stage/*.wav (drawn by make-sfx.mjs),
// made once by make-sfx.mjs (synthesized with ffmpeg, or your own files dropped in under the same names). They sit well under his voice (the gag clip's lesson: effects at 0.42 were the ceiling).
import React from 'react';
import { Sequence, staticFile, useVideoConfig } from 'remotion';
import { Audio } from '@remotion/media';
import type { EditPlan } from '../types';
import { stageSounds } from '../plan-core';

export const STAGE_SFX_GAIN = 0.4;

export const Sfx: React.FC<{ plan: EditPlan }> = ({ plan }) => {
  const { fps } = useVideoConfig();
  const sounds = stageSounds(plan);
  return (
    <>
      {sounds.map((s, i) => (
        <Sequence key={i} from={Math.round(s.t * fps)} durationInFrames={Math.round(1.6 * fps)} layout="none" name={`sfx ${s.name}`}>
          <Audio src={staticFile(`sfx/stage/${s.name}.wav`)} volume={s.vol * STAGE_SFX_GAIN} />
        </Sequence>
      ))}
    </>
  );
};
