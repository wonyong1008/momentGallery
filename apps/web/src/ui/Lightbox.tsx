import { artworkImageUrl } from '@gallery-town/shared';
import { stepLightbox } from '../game/controls';
import { useGame } from '../store';

/** 작품 확대 보기 */
export function Lightbox() {
  const lightbox = useGame((s) => s.lightbox);
  const close = useGame((s) => s.closeLightbox);
  if (!lightbox) return null;
  const { artwork, gallery } = lightbox;
  const index = gallery.artworks.findIndex((a) => a.id === artwork.id);
  const many = gallery.artworks.length > 1;

  return (
    <div className="lightbox" role="dialog" aria-modal="true" aria-label={artwork.title} onClick={close}>
      <figure className="lightbox-body" onClick={(e) => e.stopPropagation()}>
        {/* key: 다음 작품으로 넘길 때 이전 이미지가 잠깐 남아 보이지 않게 한다 */}
        {/* 크게 볼 때만 가장 큰 파일을 받는다. 받는 동안에는 이미 받아 둔 작은 파일을 깔아 둔다 */}
        <img key={artwork.id} src={artworkImageUrl(artwork.imageUrl, 'full')} alt={artwork.title} style={{ background: `center / contain no-repeat url("${artworkImageUrl(artwork.imageUrl, 'thumb')}")` }} />
        <figcaption>
          <div>
            <h2>{artwork.title}</h2>
            <p>{artwork.description}</p>
            <small>
              {gallery.isOperator ? '큐레이터 전시 · ' : ''}
              {gallery.title} · {index + 1} / {gallery.artworks.length}
            </small>
          </div>
          <div className="lightbox-actions">
            {many && (
              <>
                <button type="button" onClick={() => stepLightbox(-1)} aria-label="이전 작품">
                  ←
                </button>
                <button type="button" onClick={() => stepLightbox(1)} aria-label="다음 작품">
                  →
                </button>
              </>
            )}
            <button type="button" className="primary" onClick={close}>
              닫기
            </button>
          </div>
        </figcaption>
      </figure>
    </div>
  );
}
