export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface Size {
  width: number;
  height: number;
}

/** Cards of one size on a canvas, found quickly by where they are. */
export class CardGrid {
  private readonly cells = new Map<string, { id: string; box: Box }[]>();

  constructor(private readonly size: Size) {}

  boxAt({ x, y }: { x: number; y: number }): Box {
    const { width, height } = this.size;
    return { left: x, top: y, right: x + width, bottom: y + height };
  }

  add(id: string, at: { x: number; y: number }): void {
    const card = { id, box: this.boxAt(at) };
    // By its corner alone, so that a card is in one cell and found once.
    const key = `${this.column(at.x)} ${this.row(at.y)}`;
    const cell = this.cells.get(key);
    if (cell) cell.push(card);
    else this.cells.set(key, [card]);
  }

  /** The cards that an area touches or overlaps. */
  within(area: Box): { id: string; box: Box }[] {
    const { width, height } = this.size;
    const found: { id: string; box: Box }[] = [];
    const lastColumn = this.column(area.right);
    const lastRow = this.row(area.bottom);
    for (let c = this.column(area.left - width); c <= lastColumn; c++) {
      for (let r = this.row(area.top - height); r <= lastRow; r++) {
        for (const card of this.cells.get(`${c} ${r}`) ?? []) {
          const { left, top, right, bottom } = card.box;
          if (
            left <= area.right &&
            right >= area.left &&
            top <= area.bottom &&
            bottom >= area.top
          ) {
            found.push(card);
          }
        }
      }
    }
    return found;
  }

  private column(x: number): number {
    return Math.floor(x / this.size.width);
  }

  private row(y: number): number {
    return Math.floor(y / this.size.height);
  }
}
