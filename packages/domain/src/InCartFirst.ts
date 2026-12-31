/**
 * The products judged to fit a line, with those the cart already holds ahead, so that a sync raises
 * them instead of adding the same food twice. Each group keeps the judge's order.
 */
export const inCartFirst = <A>(judged: readonly A[], held: (product: A) => boolean): readonly A[] => [
  ...judged.filter(held),
  ...judged.filter((product) => !held(product))
]
