import type { Blob, EdgeField } from "./edges";

export type Tracked = Blob & { id: number };

// Keeps blob identities stable across frames.
//
// Frame-local labels are renumbered every frame, and a creature sitting inside a bottle must not
// "re-enter" it just because the bottle got a new label. So each new blob inherits the id of the
// previous-frame blob it overlaps most (counted cell by cell on the two label maps), greedily, one
// to one. A blob that splits keeps its id on the bigger part; the rest get fresh ids.
export class BlobTracker {
  /** persistent blob id per grid cell (0 = none) */
  ids = new Int32Array(0);
  /** blobs of the last frame, by persistent id */
  blobs = new Map<number, Tracked>();

  private prevIds = new Int32Array(0);
  private nextId = 1;
  private w = 0;
  private h = 0;

  reset() {
    this.ids.fill(0);
    this.prevIds.fill(0);
    this.blobs.clear();
  }

  update(field: EdgeField, found: Blob[]): Map<number, Tracked> {
    const { w, h, labels } = field;
    if (w !== this.w || h !== this.h) {
      this.w = w;
      this.h = h;
      this.ids = new Int32Array(w * h);
      this.prevIds = new Int32Array(w * h);
      this.blobs.clear();
    }
    // the previous frame's id map becomes prevIds; ids is rewritten below
    [this.prevIds, this.ids] = [this.ids, this.prevIds];
    const prev = this.blobs;
    const prevIds = this.prevIds;

    // overlap counts per (previous id, current label)
    const L = 4096; // labels per frame stay far below this (cells / minArea)
    const overlap = new Map<number, number>();
    for (let i = 0; i < labels.length; i++) {
      const l = labels[i];
      const pid = prevIds[i];
      if (l <= 0 || pid <= 0) continue;
      const key = pid * L + l;
      overlap.set(key, (overlap.get(key) ?? 0) + 1);
    }

    const byLabel = new Map<number, Blob>();
    for (const b of found) byLabel.set(b.label, b);

    const pairs = [...overlap.entries()].sort((a, b) => b[1] - a[1]);
    const idOfLabel = new Map<number, number>();
    const taken = new Set<number>();
    for (const [key, count] of pairs) {
      const pid = Math.floor(key / L), l = key % L;
      if (idOfLabel.has(l) || taken.has(pid)) continue;
      const cur = byLabel.get(l), old = prev.get(pid);
      if (!cur || !old) continue;
      if (count < 0.25 * Math.min(cur.area, old.area)) continue;
      idOfLabel.set(l, pid);
      taken.add(pid);
    }

    const next = new Map<number, Tracked>();
    for (const b of found) {
      let id = idOfLabel.get(b.label);
      if (id === undefined) {
        id = this.nextId++;
        idOfLabel.set(b.label, id);
      }
      next.set(id, { ...b, id });
    }

    const ids = this.ids;
    for (let i = 0; i < labels.length; i++) {
      const l = labels[i];
      ids[i] = l > 0 ? idOfLabel.get(l)! : 0;
    }
    this.blobs = next;
    return next;
  }
}
