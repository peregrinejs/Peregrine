export default interface Observer {
  readonly next: (data: unknown) => void
  readonly done: () => void
  readonly error: (error: unknown) => void
}
