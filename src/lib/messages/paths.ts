export const MESSAGES_PATH = '/messages'

export function messageThreadPath(peerId: string): string {
  return `${MESSAGES_PATH}?with=${encodeURIComponent(peerId)}`
}
