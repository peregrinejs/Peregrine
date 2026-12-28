import type { BaseConnectorConfig } from './BaseConnector'

import AndroidTransport from './AndroidTransport'
import BaseConnector from './BaseConnector'

export interface AndroidConnectorConfig extends BaseConnectorConfig {
  readonly rpcURL?: URL
  readonly userURL?: URL
}

export default class AndroidConnector extends BaseConnector {
  protected readonly userURL: URL
  protected readonly transport: AndroidTransport

  constructor(config: Readonly<AndroidConnectorConfig>) {
    super(config)
    this.userURL = config.userURL ?? new URL('https://peregrine/__user__/')
    this.transport = new AndroidTransport({
      rpcURL: config.rpcURL ?? new URL('https://peregrine/__rpc__/'),
      context: this.context,
      onReceive: this.receive,
    })
  }

  url(path: string): URL {
    return new URL(path, this.userURL)
  }
}
