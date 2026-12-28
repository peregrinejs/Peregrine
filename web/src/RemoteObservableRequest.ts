type RemoteObservableRequest =
  | {
      readonly type: 'subscribe'
      readonly id: string
      readonly observable: string
    }
  | { readonly type: 'unsubscribe'; readonly id: string }

export default RemoteObservableRequest
