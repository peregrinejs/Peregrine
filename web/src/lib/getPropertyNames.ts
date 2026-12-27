export default function getPropertyNames(obj: object): Set<string | symbol> {
  const names: Set<string | symbol> = new Set()
  let proto: unknown = obj

  while (proto !== null) {
    for (const prop of Object.getOwnPropertyNames(proto)) {
      names.add(prop)
    }

    proto = Object.getPrototypeOf(proto)
  }

  return names
}
