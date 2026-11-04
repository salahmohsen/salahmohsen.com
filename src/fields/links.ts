export const validateURL = (value: string | null | undefined): true | string => {
  if (!value) return true
  try {
    const url = new URL(value)
    return ['http:', 'https:'].includes(url.protocol) || 'Use an HTTP or HTTPS URL.'
  } catch {
    return 'Enter a complete HTTP or HTTPS URL.'
  }
}

export const validateLink = (value: string | null | undefined): true | string => {
  if (value?.startsWith('/') && !value.startsWith('//') && !value.includes('\\')) return true
  return validateURL(value)
}
