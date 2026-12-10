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
