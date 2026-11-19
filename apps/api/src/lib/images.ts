import sharp from 'sharp';
import { LIMITS } from '@gallery-town/shared';
import { ApiError, payloadTooLarge, unsupportedMediaType } from './errors';

/** 받아들이는 원본 형식. 파일 이름이나 Content-Type 이 아니라 실제로 디코딩한 결과로 판단한다. */
const ACCEPTED_FORMATS = new Set(['jpeg', 'png', 'webp']);

/** 디코딩할 최대 픽셀 수 (압축 폭탄 방지). 8MB 안에 들어오는 일반 사진은 이보다 작다. */
const MAX_INPUT_PIXELS = 80_000_000;

export interface ProcessedImage {
  bytes: Buffer;
  contentType: 'image/webp';
  width: number;
  height: number;
}

/**
 * 업로드 이미지를 검증하고 WebP 로 다시 인코딩한다.
 * - EXIF 방향을 픽셀에 반영한 뒤 메타데이터(EXIF·GPS·ICC)를 모두 버린다.
 * - 긴 변이 LIMITS.imageMaxEdge 를 넘으면 줄인다.
 */
export async function processUploadedImage(input: Uint8Array): Promise<ProcessedImage> {
  const unsupported = () => unsupportedMediaType('JPEG, PNG, WebP 이미지만 올릴 수 있습니다.');
  try {
    const image = sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error', animated: false });
    const meta = await image.metadata();
    if (!meta.format || !ACCEPTED_FORMATS.has(meta.format)) throw unsupported();
    if (!meta.width || !meta.height) throw unsupported();
    if (meta.width * meta.height > MAX_INPUT_PIXELS) throw payloadTooLarge('이미지의 가로·세로 크기가 너무 큽니다.');

    const { data, info } = await image
      .rotate()
      .resize({ width: LIMITS.imageMaxEdge, height: LIMITS.imageMaxEdge, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer({ resolveWithObject: true });
    return { bytes: data, contentType: 'image/webp', width: info.width, height: info.height };
  } catch (err) {
    if (err instanceof ApiError) throw err;
    // 디코딩 실패(이미지가 아님, 손상됨, 픽셀 제한 초과 등)
    throw unsupported();
  }
}
