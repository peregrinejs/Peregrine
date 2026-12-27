import type UnionToIntersection from './UnionToIntersection'

type DottedHead<T> = T extends `${infer P1}.${infer _}` ? P1 : T
type DottedTail<T> = T extends `${infer _}.${infer PX}` ? PX : ''

type RecurseDottedToNestedUnion<
  T,
  K extends keyof T,
> = K extends `${string}.${string}`
  ? {
      // eslint-disable-next-line @typescript-eslint/no-shadow
      [K in keyof T as DottedHead<K>]: RecurseDottedToNestedUnion<
        // eslint-disable-next-line @typescript-eslint/consistent-indexed-object-style -- keeps the published type as it is
        { [K2 in DottedTail<K>]: T[K] },
        DottedTail<K>
      >
    }
  : // eslint-disable-next-line @typescript-eslint/no-shadow
    { [K in keyof T]: T[K] }

type DottedToNestedUnion<T> = {
  [K in keyof T as DottedHead<K>]: K extends `${string}.${string}`
    ? // eslint-disable-next-line @typescript-eslint/consistent-indexed-object-style -- keeps the published type as it is
      RecurseDottedToNestedUnion<{ [K2 in DottedTail<K>]: T[K] }, DottedTail<K>>
    : T[K]
}

type NestedUnionToIntersection<T, E> = T extends E
  ? T
  : { [K in keyof T]: NestedUnionToIntersection<UnionToIntersection<T[K]>, E> }

type DottedToNested<T, E> = NestedUnionToIntersection<DottedToNestedUnion<T>, E>

export default DottedToNested
