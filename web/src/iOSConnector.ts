import type { BaseConnectorConfig } from './BaseConnector'

import BaseConnector from './BaseConnector'
import iOSTransport from './iOSTransport'

export interface iOSConnectorConfig extends BaseConnectorConfig {
  readonly rpcURL?: URL
  readonly userURL?: URL
}

export default class iOSConnector extends BaseConnector {
  protected readonly rpcURL: URL
  protected readonly userURL: URL
  protected readonly transport: iOSTransport

  constructor(config: Readonly<iOSConnectorConfig>) {
    super(config)
    this.rpcURL = config.rpcURL ?? new URL('peregrine:///__rpc__/')
    this.userURL = config.userURL ?? new URL('peregrine:///__user__/')
    this.transport = new iOSTransport({
      rpcURL: this.rpcURL,
      context: this.context,
      onReceive: (data) => {
        if (data.type === 'response') {
          this.handleRemoteFunctionResponse(data)
        } else {
          this.handleRemoteObservableEvent(data)
        }
      },
    })
  }

  async url(path: string): Promise<URL> {
    return new URL(path, this.userURL)
  }
}
