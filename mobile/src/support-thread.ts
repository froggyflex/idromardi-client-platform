import type { SupportThread } from "./api";

export function mergeSupportThread(current: SupportThread | null, incoming: SupportThread): SupportThread {
  if (!current || current.request.id !== incoming.request.id) return incoming;
  if (current.request.version > incoming.request.version) return current;
  const first = incoming.messages[0];
  if (!first) return incoming;
  const seen = new Set(incoming.messages.map(message => message.id));
  const older = current.messages.filter(message => !seen.has(message.id) && (
    message.created_at < first.created_at || (message.created_at === first.created_at && message.id < first.id)
  ));
  return older.length > 0
    ? { ...incoming, messages: [...older, ...incoming.messages], hasMore: current.hasMore }
    : incoming;
}

export function prependSupportMessages(current: SupportThread, earlier: SupportThread): SupportThread {
  if (current.request.id !== earlier.request.id) return current;
  const seen = new Set(current.messages.map(message => message.id));
  return { ...current, messages: [...earlier.messages.filter(message => !seen.has(message.id)), ...current.messages], hasMore: earlier.hasMore };
}
