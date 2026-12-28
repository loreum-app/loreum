/** Every row a query finds, a page of at most `size` at a time in id order. */
export async function* pages<T extends { id: string }>(
  size: number,
  read: (after: string) => Promise<T[]>,
): AsyncGenerator<T[]> {
  let after = "";
  for (;;) {
    const rows = await read(after);
    if (rows.length) yield rows;
    if (rows.length < size) return;
    after = rows[rows.length - 1]!.id;
  }
}
