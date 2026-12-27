export default function getPropertyNames(obj: any): Set<string | symbol> {
  const names: Set<string | symbol> = new Set()
  // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
  let proto = obj

  while (proto !== null) {
    for (const prop of Object.getOwnPropertyNames(proto)) {
      names.add(prop)
    }

    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
    proto = Object.getPrototypeOf(proto)
  }

  return names
}
