export function isPublicRegistrationEnabled(env: NodeJS.ProcessEnv = process.env) {
  if (env.PUBLIC_REGISTRATION_ENABLED !== undefined) {
    return env.PUBLIC_REGISTRATION_ENABLED === 'true';
  }

  return env.NODE_ENV !== 'production';
}
