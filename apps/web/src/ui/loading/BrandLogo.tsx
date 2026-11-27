import { BRAND } from '../../brand/brand';

/** 아뜰 심볼 (public/brand 의 파일 — `npm run brand:assets` 로 만든다). 장식으로 쓸 때는 decorative */
export function BrandSymbol({ size = 40, decorative = false, className }: { size?: number; decorative?: boolean; className?: string }) {
  return <img className={className} src="/brand/atel-symbol.svg" width={Math.round((size * 120) / 136)} height={size} alt={decorative ? '' : `${BRAND.nameKo} ${BRAND.nameEn}`} draggable={false} />;
}

/** 아뜰 로고 (심볼 + 아뜰 + ATEL). tone 은 놓이는 배경: 어두운 배경이면 'dark' */
export function BrandLogo({ layout = 'horizontal', tone = 'light', height = 56, className }: { layout?: 'horizontal' | 'vertical'; tone?: 'light' | 'dark'; height?: number; className?: string }) {
  const ratio = layout === 'horizontal' ? 292 / 136 : 180 / 262;
  return (
    <img
      className={className}
      src={`/brand/atel-logo-${layout}${tone === 'dark' ? '-dark' : ''}.svg`}
      width={Math.round(height * ratio)}
      height={height}
      alt={`${BRAND.nameKo} ${BRAND.nameEn}`}
      draggable={false}
    />
  );
}
