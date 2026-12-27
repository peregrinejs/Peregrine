import type Data from './Data'

export const isRemoteFunctionRequest = (
  obj: any,
  // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return
): obj is RemoteFunctionRequest => obj?.id && obj.function

export default interface RemoteFunctionRequest {
  readonly id: string
  readonly function: string
  readonly data: Data
}
