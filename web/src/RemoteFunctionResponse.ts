import type { ReceivableData } from './Connection'
import type Data from './Data'

import { ErrorMessages } from './Client'

export const isRemoteFunctionResponse = (
  data: ReceivableData,
): data is RemoteFunctionResponse => data.type === 'response'

export interface RemoteFunctionError {
  readonly message: string
  readonly code: string | null
}

/**
 * Read an error sent by the native side, whatever its shape.
 *
 * iOS leaves out `code` if there is none, and Android sends `null`.
 */
export const toRemoteFunctionError = (value: unknown): RemoteFunctionError => {
  const { message, code } = (value ?? {}) as Record<string, unknown>

  return {
    message: typeof message === 'string' ? message : ErrorMessages.BAD_RESPONSE,
    code: typeof code === 'string' ? code : null,
  }
}

type RemoteFunctionResponse =
  | {
      readonly type: 'response'
      readonly id: string
      readonly status: 'success'
      readonly data: Data
    }
  | {
      readonly type: 'response'
      readonly id: string
      readonly status: 'error'
      readonly error: RemoteFunctionError
    }

export default RemoteFunctionResponse
