import type { RemoteFunctionError } from './RemoteFunctionResponse'

export default class ClientError extends Error {
  override readonly name = 'ClientError'

  static fromRemoteFunctionError(error: RemoteFunctionError): ClientError {
    return new ClientError(error.message, error.code)
  }

  constructor(
    override readonly message: string,
    readonly code: string | null = null,
  ) {
    super(message)
  }
}

/**
 * Check whether an error came from the remote interface.
 *
 * This looks at the error's properties, not its class, so it also works for
 * errors from another copy of this package or another frame.
 *
 * @param error - The value to check, such as one caught by `catch`.
 */
export const isClientError = (error: unknown): error is ClientError =>
  typeof error === 'object' &&
  error !== null &&
  'code' in error &&
  (error as Partial<ClientError>).name === 'ClientError'
