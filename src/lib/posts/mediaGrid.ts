// How a post's images are laid out. A card shows up to four, filling one frame, with a
// "+N" count on the fourth when there are more; the post page shows every image.

export interface MediaTile {
  /** Which image (its place in the post). */
  index: number
  /** Tailwind classes placing the tile in the grid. */
  className: string
  /** Images not shown after this tile (only the last tile of a card can have them). */
  more: number
}

export interface MediaGridLayout {
  className: string
  tiles: MediaTile[]
}

const CARD_TILES = 4

export function mediaGrid(count: number, expanded: boolean): MediaGridLayout {
  if (count === 0) return { className: '', tiles: [] }
  if (count === 1) return { className: 'grid', tiles: [{ index: 0, className: expanded ? '' : 'aspect-[4/5]', more: 0 }] }
  if (expanded) {
    // Pairs of squares; an odd last image takes the full width.
    return {
      className: 'grid grid-cols-2 gap-0.5',
      tiles: Array.from({ length: count }, (_, index) => ({
        index,
        className: count % 2 === 1 && index === count - 1 ? 'col-span-2 aspect-[2/1]' : 'aspect-square',
        more: 0,
      })),
    }
  }
  if (count === 2) {
    return { className: 'grid grid-cols-2 gap-0.5', tiles: [0, 1].map((index) => ({ index, className: 'aspect-[4/5]', more: 0 })) }
  }
  if (count === 3) {
    return {
      className: 'grid aspect-[4/3] grid-cols-2 grid-rows-2 gap-0.5',
      tiles: [
        { index: 0, className: 'row-span-2', more: 0 },
        { index: 1, className: '', more: 0 },
        { index: 2, className: '', more: 0 },
      ],
    }
  }
  return {
    className: 'grid grid-cols-2 gap-0.5',
    tiles: Array.from({ length: CARD_TILES }, (_, index) => ({
      index,
      className: 'aspect-square',
      more: index === CARD_TILES - 1 ? count - CARD_TILES : 0,
    })),
  }
}
