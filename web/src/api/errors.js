// The API's own reason (error_description, or pfsrd2's error) over "request failed: 400".
export function errorMessage(e) {
  const b = e?.body
  return (b && typeof b === 'object' && (b.error_description || b.error)) || e?.message || String(e)
}
