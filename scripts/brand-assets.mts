// 아뜰(ATEL) 로고 파일을 만든다: `npm run brand:assets`.
// 정의는 apps/web/src/brand/brand.ts 한 곳 — 로고를 고치면 그 파일을 고친 뒤 이것을 다시 돌려 public 의 파일을 새로 만든다 (손으로 고치지 않는다).
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { animatedSymbolSvg, appIconSvg, faviconSvg, horizontalLogoSvg, shareImageSvg, symbolSvg, verticalLogoSvg, webManifest } from '../apps/web/src/brand/brand';

const publicDir = join(dirname(fileURLToPath(import.meta.url)), '../apps/web/public');
const brandDir = join(publicDir, 'brand');

const text: Record<string, string> = {
  'favicon.svg': faviconSvg(),
  'manifest.webmanifest': webManifest() + '\n',
  'brand/atel-symbol.svg': symbolSvg(),
  'brand/atel-symbol-animated.svg': animatedSymbolSvg(),
  'brand/atel-logo-horizontal.svg': horizontalLogoSvg(),
  'brand/atel-logo-horizontal-dark.svg': horizontalLogoSvg(true),
  'brand/atel-logo-vertical.svg': verticalLogoSvg(),
  'brand/atel-logo-vertical-dark.svg': verticalLogoSvg(true),
};

const png: Record<string, string> = {
  'brand/atel-icon-180.png': appIconSvg(180),
  'brand/atel-icon-192.png': appIconSvg(192),
  'brand/atel-icon-512.png': appIconSvg(512),
  'brand/atel-icon-maskable-512.png': appIconSvg(512, true),
  'brand/atel-share.png': shareImageSvg(),
};

await mkdir(brandDir, { recursive: true });
for (const [name, body] of Object.entries(text)) await writeFile(join(publicDir, name), body);
for (const [name, body] of Object.entries(png)) await sharp(Buffer.from(body)).png({ compressionLevel: 9, palette: name.includes('share') ? false : true }).toFile(join(publicDir, name));
console.log(`만든 파일 ${Object.keys(text).length + Object.keys(png).length}개 → apps/web/public`);
