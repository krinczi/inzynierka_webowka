function secret(name: 'JWT_ACCESS_SECRET' | 'JWT_REFRESH_SECRET', developmentFallback: string) {
  const configured = process.env[name]?.trim();
  if (configured) {
    return configured;
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error(`${name} is required in production.`);
  }
  return developmentFallback;
}

export const jwtAccessSecret = () => secret('JWT_ACCESS_SECRET', 'local-dev-access-secret');
export const jwtRefreshSecret = () => secret('JWT_REFRESH_SECRET', 'local-dev-refresh-secret');
