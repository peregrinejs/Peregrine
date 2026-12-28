import type { ReceivableData } from './Connection'
import type Connection from './Connection'
import type Connector from './Connector'
import type AsyncIterableSubject from './lib/AsyncIterableSubject'
import type RemoteFunctionRequest from './RemoteFunctionRequest'
import type RemoteFunctionResponse from './RemoteFunctionResponse'
import type RemoteObservableEvent from './RemoteObservableEvent'

import { ErrorMessages } from './Client'
import ClientError from './ClientError'
import { isDataEmpty } from './Data'
import assert from './lib/assert'
import Deferred from './lib/Deferred'
import isNonNull from './lib/isNonNull'
import { log } from './lib/log'
import { isRemoteFunctionResponse } from './RemoteFunctionResponse'

export interface BaseConnectorConfig {
  readonly context: Window
}

export default abstract class BaseConnector implements Connector {
  abstract createConnection(): Connection
  abstract url(path: string): Promise<URL>

  protected readonly context: Window
  protected connection: Connection | null = null

  protected readonly invocations: Map<
    string,
    Deferred<RemoteFunctionResponse>
  > = new Map()

  protected readonly subscriptions: Map<string, AsyncIterableSubject<unknown>> =
    new Map()

  constructor(config: BaseConnectorConfig) {
    this.context = config.context
  }

  async connect(): Promise<void> {
    const connection = this.createConnection()
    await connection.connect()
    this.connection = connection
  }

  async disconnect(): Promise<void> {
    assert(isNonNull(this.connection), ErrorMessages.NOT_CONNECTED)

    try {
      await this.connection.disconnect()
    } finally {
      // Their responses may never arrive.
      for (const invocation of this.invocations.values()) {
        invocation.reject(new Error(ErrorMessages.NOT_CONNECTED))
      }

      this.invocations.clear()
      this.subscriptions.clear()
    }

    this.connection = null
  }

  async invoke(
    request: RemoteFunctionRequest,
  ): Promise<RemoteFunctionResponse> {
    assert(isNonNull(this.connection), ErrorMessages.NOT_CONNECTED)
    const response = new Deferred<RemoteFunctionResponse>()

    if (isDataEmpty(request.data)) {
      log.debug('⬆️ [req: %s] %s()', request.id, request.function)
    } else {
      log.debug(
        '⬆️ [req: %s] %s(%o)',
        request.id,
        request.function,
        request.data,
      )
    }

    // Add it before sending, because the response may arrive during `send()`.
    this.invocations.set(request.id, response)

    try {
      this.connection.send(request)
    } catch (error) {
      this.invocations.delete(request.id)
      throw error
    }

    return response.promise
  }

  subscribe(
    id: string,
    name: string,
    events: AsyncIterableSubject<unknown>,
  ): void {
    assert(isNonNull(this.connection), ErrorMessages.NOT_CONNECTED)
    log.debug('⬆️ [sub: %s] %s', id, name)
    this.subscriptions.set(id, events)
    this.connection.send({ id, subscribe: name })
  }

  unsubscribe(id: string): void {
    if (this.subscriptions.delete(id)) {
      log.debug('⬆️ [sub: %s] unsubscribe', id)
      this.connection?.send({ id, unsubscribe: true })
    }
  }

  protected handleReceivedData(data: ReceivableData): void {
    const events = this.subscriptions.get(data.id)

    if (events && data.status !== 'success') {
      this.handleRemoteObservableEvent(data, events)
    } else if (isRemoteFunctionResponse(data)) {
      this.handleRemoteFunctionResponse(data)
    }
  }

  protected handleRemoteFunctionResponse(
    response: RemoteFunctionResponse,
  ): void {
    if ('data' in response) {
      if (isDataEmpty(response.data)) {
        log.debug('⬇️ [res: %s] 🟢', response.id)
      } else {
        log.debug('⬇️ [res: %s] (data: %o) 🟢', response.id, response.data)
      }
    } else {
      log.debug('⬇️ [res: %s] (error: %o) 🔴', response.id, response.error)
    }

    const invocation = this.invocations.get(response.id)

    if (!invocation) {
      log.debug(
        '⬇️ [res: %s] !!! could not find invocation !!! 🔴',
        response.id,
      )
      return
    }

    this.invocations.delete(response.id)
    invocation.resolve(response)
  }

  protected handleRemoteObservableEvent(
    event: RemoteObservableEvent,
    events: AsyncIterableSubject<unknown>,
  ): void {
    if (event.status === 'next') {
      log.debug('⬇️ [evt: %s] (data: %o) 🟢', event.id, event.data)
      events.next(event.data)
      return
    }

    if (event.status === 'error') {
      log.debug('⬇️ [evt: %s] (error: %o) 🔴', event.id, event.error)
      events.error(ClientError.fromRemoteFunctionError(event.error))
    } else {
      log.debug('⬇️ [evt: %s] done', event.id)
      events.done()
    }

    this.unsubscribe(event.id)
  }
}
