import type { BaseConnectorConfig } from './BaseConnector'

import BaseConnector from './BaseConnector'
import iOSTransport from './iOSTransport'

export interface iOSConnectorConfig extends BaseConnectorConfig {
  readonly rpcURL?: URL
  readonly userURL?: URL
}

export default class iOSConnector extends BaseConnector {
  protected readonly userURL: URL
  protected readonly transport: iOSTransport

  constructor(config: Readonly<iOSConnectorConfig>) {
    super(config)
    this.userURL = config.userURL ?? new URL('peregrine:///__user__/')
    this.transport = new iOSTransport({
      rpcURL: config.rpcURL ?? new URL('peregrine:///__rpc__/'),
      context: this.context,
      onReceive: this.receive,
    })
  }

  url(path: string): URL {
    return new URL(path, this.userURL)
  }
}
