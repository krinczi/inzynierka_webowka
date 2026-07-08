export const jwtAccessSecret = () => process.env.JWT_ACCESS_SECRET ?? 'local-dev-access-secret';
export const jwtRefreshSecret = () => process.env.JWT_REFRESH_SECRET ?? 'local-dev-refresh-secret';
