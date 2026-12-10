// useBrand: the first line of every composition. It applies the brand the render was given (plan.brand, from
// brand.yaml through render.mjs) to the theme before anything draws, and holds the first frame until the fonts are in.
import { useEffect } from 'react';
import { continueRender, delayRender } from 'remotion';
import { applyBrand, type Brand } from './theme';
import { ensureFonts } from './fonts';

export function useBrand(props: { brand?: Brand; style?: { hookFont?: string; capFont?: string } | null } | null | undefined) {
  applyBrand(props?.brand);
  const extra = [props?.style?.hookFont, props?.style?.capFont];
  useEffect(() => {
    const handle = delayRender('brand fonts');
    ensureFonts(extra).then(() => document.fonts.ready).then(() => continueRender(handle)).catch(() => continueRender(handle));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
