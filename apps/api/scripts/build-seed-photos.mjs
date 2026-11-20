// 큐레이터 전시관의 사진을 만든다: 출처 목록(apps/web/src/data/seed/photo-sources.json)의 이미지를 받아
// 웹 전시용 WebP 세 가지 크기로 저장한다.  실행: npm run seed:photos  (이미 만든 파일은 건너뛴다. --force 로 다시 만든다)
//
//   <이름>.webp        크게 보기용, 긴 변 1600px
//   <이름>.tex.webp    3D 액자 텍스처용, 긴 변 1024px
//   <이름>.thumb.webp  목록·멀리 있는 액자용, 긴 변 360px
//
// 받은 원본은 apps/web/.seed-cache/ 에만 두고 저장소에 넣지 않는다 (출처 주소가 기록이다).
// 받기 전에 원 제공처에 그 이미지의 라이선스를 다시 물어보고, CC0 가 아니면 멈춘다 (D-080).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const sourcesPath = path.join(root, 'apps/web/src/data/seed/photo-sources.json');
const outRoot = path.join(root, 'apps/web/public/seed');
const cacheRoot = path.join(root, 'apps/web/.seed-cache');
const UA = 'GalleryTownSeedBuilder/0.7 (local build script)';
const force = process.argv.includes('--force');
const VARIANTS = [
  { suffix: '.webp', edge: 1600, quality: 76 },
  { suffix: '.tex.webp', edge: 1024, quality: 78 },
  { suffix: '.thumb.webp', edge: 360, quality: 72 },
];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJson(url) {
  for (let attempt = 0; attempt < 3; attempt++) {
    await wait(attempt === 0 ? 1500 : 60000 * attempt);
    const res = await fetch(url, { headers: { 'User-Agent': UA } });
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch {
      console.warn(`  요청 제한에 걸렸습니다. 기다렸다가 다시 시도합니다 (${attempt + 1}/3)`);
    }
  }
  throw new Error(`응답을 받지 못했습니다: ${url}`);
}

/** 원 제공처에 이 이미지의 라이선스를 다시 확인하고, 받을 주소를 돌려준다 */
async function verify(entry) {
  if (entry.provider === 'Wikimedia Commons') {
    const api = new URL('https://commons.wikimedia.org/w/api.php');
    api.search = new URLSearchParams({ action: 'query', format: 'json', titles: entry.title, prop: 'imageinfo', iiprop: 'url|size|extmetadata', iiurlwidth: '1920' }).toString();
    const page = Object.values((await getJson(api)).query.pages)[0];
    const info = page.imageinfo?.[0];
    const meta = info?.extmetadata ?? {};
    if (meta.License?.value !== 'cc0') throw new Error(`${entry.title}: 파일 페이지의 라이선스가 CC0 가 아닙니다 (${meta.LicenseShortName?.value ?? '알 수 없음'})`);
    if (meta.Restrictions?.value) throw new Error(`${entry.title}: 제한 표시가 있습니다 (${meta.Restrictions.value})`);
    // Commons 가 줄여 주는 폭 1920px 판을 받는다 (표준 크기라 서버에 부담을 주지 않는다).
    // 원본의 폭이 1920px 이하면 API 가 원본 주소를 돌려주는데, 원본 파일은 자동 요청에 요청 제한(429)이 걸린다.
    // 그때는 표준 크기인 폭 1280px 축소판을 받는다 (위키미디어가 자동 도구에 권하는 방식이다)
    if (info.width > 1920 && info.thumburl) return info.thumburl;
    const small = new URL('https://commons.wikimedia.org/w/api.php');
    small.search = new URLSearchParams({ action: 'query', format: 'json', titles: entry.title, prop: 'imageinfo', iiprop: 'url', iiurlwidth: '1280' }).toString();
    const smallInfo = Object.values((await getJson(small)).query.pages)[0].imageinfo?.[0];
    return info.width > 1280 && smallInfo?.thumburl ? smallInfo.thumburl : info.url;
  }
  if (entry.provider === 'Cleveland Museum of Art') {
    // 미술관의 Open Access API: 작품마다 share_license_status 가 CC0 인지 알려 준다
    const data = (await getJson(`https://openaccess-api.clevelandart.org/api/artworks/${entry.objectId}?fields=id,title,share_license_status,images`)).data;
    if (data.share_license_status !== 'CC0') throw new Error(`${entry.title}: 미술관이 CC0 로 공개하지 않은 작품입니다 (${data.share_license_status})`);
    // print 판(긴 변 3400px)을 받는다
    return (data.images.print ?? data.images.web).url;
  }
  throw new Error(`알 수 없는 제공처: ${entry.provider}`);
}

const sources = JSON.parse(readFileSync(sourcesPath, 'utf8'));
let made = 0;
/** 요청 제한이 풀리지 않아 이번 실행에서 더 요청하지 않기로 한 제공처 */
const throttled = new Set();
const skipped = [];
for (const [galleryId, entries] of Object.entries(sources)) {
  for (const entry of entries) {
    const outBase = path.join(outRoot, galleryId, entry.file);
    if (!force && VARIANTS.every((v) => existsSync(outBase + v.suffix))) continue;
    const cached = path.join(cacheRoot, galleryId, `${entry.file}.orig`);
    if (!existsSync(cached)) {
      if (throttled.has(entry.provider)) {
        skipped.push(`${galleryId}/${entry.file}`);
        continue;
      }
      const url = await verify(entry);
      // 이미지 서버의 요청 제한을 지킨다: 한 장씩 띄워서 받고, 제한(429)에 걸리면 서버가 알려 주는 시간(Retry-After)만큼 기다린 뒤 다시 시도한다.
      // 그래도 풀리지 않으면 그 제공처의 남은 이미지는 이번 실행에서 건너뛴다 (나중에 다시 실행하면 이어서 받는다). 제한을 피해 가지 않는다
      let res;
      for (let attempt = 0; attempt < 3; attempt++) {
        await wait(entry.provider === 'Wikimedia Commons' ? 15000 : 2000);
        res = await fetch(url, { headers: { 'User-Agent': UA } });
        if (res.status !== 429) break;
        const retryAfter = Number(res.headers.get('retry-after')) || 120;
        console.warn(`  요청 제한(429). ${retryAfter}초 뒤에 다시 시도합니다 (${attempt + 1}/3)`);
        await wait((retryAfter + 10) * 1000);
      }
      if (res.status === 429) {
        console.warn(`  ${entry.provider}: 요청 제한이 풀리지 않아 남은 이미지는 건너뜁니다.`);
        throttled.add(entry.provider);
        skipped.push(`${galleryId}/${entry.file}`);
        continue;
      }
      if (!res.ok) throw new Error(`${entry.title}: 받지 못했습니다 (${res.status})`);
      mkdirSync(path.dirname(cached), { recursive: true });
      writeFileSync(cached, Buffer.from(await res.arrayBuffer()));
    }
    mkdirSync(path.dirname(outBase), { recursive: true });
    for (const v of VARIANTS) {
      // EXIF 방향을 반영하고 메타데이터(촬영 위치 등)는 남기지 않는다. 원본보다 키우지 않는다
      await sharp(cached).rotate().resize({ width: v.edge, height: v.edge, fit: 'inside', withoutEnlargement: true }).webp({ quality: v.quality }).toFile(outBase + v.suffix);
    }
    const meta = await sharp(outBase + '.webp').metadata();
    console.log(`${galleryId}/${entry.file}  ${meta.width}x${meta.height}  ${entry.title}`);
    made++;
  }
}
console.log(made ? `${made}장을 만들었습니다.` : '새로 만들 사진이 없습니다.');
if (skipped.length > 0) {
  console.error(`받지 못한 이미지 ${skipped.length}장: ${skipped.join(', ')}\n요청 제한이 풀린 뒤 다시 실행해 주세요 (npm run seed:photos).`);
  process.exitCode = 1;
}
