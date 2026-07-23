export interface NormalizedShadowMessage {
  topic: string;
  payload: Record<string, unknown>;
}

export function configurationShadowDocumentsTopic(shadowName: string) {
  return `$aws/things/+/shadow/name/${shadowName}/update/documents`;
}

export function isConfigurationShadowDocumentsTopic(topic: string, shadowName: string) {
  const parts = topic.split('/');
  return (
    parts.length === 8 &&
    parts[0] === '$aws' &&
    parts[1] === 'things' &&
    Boolean(parts[2]) &&
    parts[3] === 'shadow' &&
    parts[4] === 'name' &&
    parts[5] === shadowName &&
    parts[6] === 'update' &&
    parts[7] === 'documents'
  );
}

export function normalizeConfigurationShadowDocument(
  topic: string,
  payload: Record<string, unknown>,
  topicPrefix: string,
  shadowName: string
): NormalizedShadowMessage | null {
  if (!isConfigurationShadowDocumentsTopic(topic, shadowName)) {
    return null;
  }

  const thingName = topic.split('/')[2];
  const current = record(payload.current);
  const state = record(current?.state);
  const reported = record(state?.reported);
  if (!reported) {
    return null;
  }

  return {
    topic: `${topicPrefix}/${thingName}/config/reported`,
    payload: reported
  };
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}
