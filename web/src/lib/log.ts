const logargs = (message: string): string[] => {
  return [
    `%cPeregrine%c ${message}`,
    'background: #19657d; margin-top: -1px; padding: 1px 7px 0; color: #fff',
    '',
  ]
}

// eslint-disable-next-line import/prefer-default-export
export const log = {
  debug: (message: string, ...args: any[]): void => {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
    console.debug(...logargs(message), ...args)
  },
  info: (message: string, ...args: any[]): void => {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
    console.info(...logargs(message), ...args)
  },
  error: (message: string, ...args: any[]): void => {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
    console.error(...logargs(message), ...args)
  },
}
