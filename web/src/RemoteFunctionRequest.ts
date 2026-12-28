import type Data from './Data'

export const isRemoteFunctionRequest = (
  obj: Partial<RemoteFunctionRequest> | null | undefined,
): obj is RemoteFunctionRequest => !!(obj?.id && obj.function)

export default interface RemoteFunctionRequest {
  readonly type: 'invoke'
  readonly id: string
  readonly function: string
  readonly data: Data
}
