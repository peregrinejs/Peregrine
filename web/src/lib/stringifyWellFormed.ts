export default function stringifyWellFormed(
  value: unknown,
): string | undefined {
  return JSON.stringify(value, (_, member: unknown) =>
    typeof member === 'string'
      ? member.replace(/[\uD800-\uDFFF]/gu, '�')
      : member,
  )
}
