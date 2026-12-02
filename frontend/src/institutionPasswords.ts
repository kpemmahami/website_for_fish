const commonPasswords = new Set([
  'password1234', 'password12345', 'password123456', '123456789012', '1234567890123456',
  'qwerty123456', 'admin12345678', 'letmein123456', 'iloveyou1234', 'changeme1234',
  'correcthorsebatterystaple',
]);

export function isCommonInstitutionPassword(password: string) {
  const normalized = password.trim().toLowerCase();
  return commonPasswords.has(normalized) || new Set(normalized).size < 3;
}

export function generateInstitutionTemporaryPassword() {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  return Array.from(crypto.getRandomValues(new Uint8Array(24)), value => alphabet[value & 63]).join('');
}
