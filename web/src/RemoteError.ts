import ErrorMessages from './ErrorMessages'

export default interface RemoteError {
  readonly message: string
  readonly code: string | null
}

/**
 * Read an error sent by the native side, whatever its shape.
 *
 * iOS leaves out `code` if there is none, and Android sends `null`.
 */
export const toRemoteError = (value: unknown): RemoteError => {
  const { message, code } = (value ?? {}) as Record<string, unknown>

  return {
    message: typeof message === 'string' ? message : ErrorMessages.BAD_RESPONSE,
    code: typeof code === 'string' ? code : null,
  }
}
