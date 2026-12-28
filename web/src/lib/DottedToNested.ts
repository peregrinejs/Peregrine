import type UnionToIntersection from './UnionToIntersection'

type DottedHead<T> = T extends `${infer P1}.${infer _}` ? P1 : T
type DottedTail<T> = T extends `${infer _}.${infer PX}` ? PX : ''

type RecurseDottedToNestedUnion<
  T,
  K extends keyof T,
> = K extends `${string}.${string}`
  ? {
      [P in keyof T as DottedHead<P>]: RecurseDottedToNestedUnion<
        Record<DottedTail<P>, T[P]>,
        DottedTail<P>
      >
    }
  : { [P in keyof T]: T[P] }

type DottedToNestedUnion<T> = {
  [K in keyof T as DottedHead<K>]: K extends `${string}.${string}`
    ? RecurseDottedToNestedUnion<Record<DottedTail<K>, T[K]>, DottedTail<K>>
    : T[K]
}

type NestedUnionToIntersection<T, E> = T extends E
  ? T
  : { [K in keyof T]: NestedUnionToIntersection<UnionToIntersection<T[K]>, E> }

type DottedToNested<T, E> = NestedUnionToIntersection<DottedToNestedUnion<T>, E>

export default DottedToNested
