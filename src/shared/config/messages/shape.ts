/** The keys of `T` with every string widened, so a catalog can match another's shape in any language. */
export type Shape<T> = { readonly [K in keyof T]: T[K] extends string ? string : Shape<T[K]> }
