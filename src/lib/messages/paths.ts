export const MESSAGES_PATH = '/messages'
export const MESSAGES_INBOX_PATH = `${MESSAGES_PATH}?view=inbox`

export function messageThreadPath(peerId: string): string {
  return `${MESSAGES_PATH}?with=${encodeURIComponent(peerId)}`
}
