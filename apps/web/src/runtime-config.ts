export const publicRegistrationEnabled =
  import.meta.env.VITE_PUBLIC_REGISTRATION_ENABLED === 'true' ||
  (!import.meta.env.PROD && import.meta.env.VITE_PUBLIC_REGISTRATION_ENABLED !== 'false');
