import type Data from './Data'

export default interface RemoteFunctionRequest {
  readonly type: 'invoke'
  readonly id: string
  readonly function: string
  readonly data: Data
}
