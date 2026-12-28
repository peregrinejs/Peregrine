type RemoteObservableRequest =
  | { readonly id: string; readonly subscribe: string }
  | { readonly id: string; readonly unsubscribe: true }

export default RemoteObservableRequest
