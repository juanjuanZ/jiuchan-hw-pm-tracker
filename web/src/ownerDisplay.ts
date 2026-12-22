export function formatOwnerDisplay(
  name: string | null | undefined,
  role: string | null | undefined,
  emptyName = '—',
): string {
  const person = (name ?? '').trim();
  if (!person || person === '—') return emptyName;
  const job = (role ?? '').trim();
  return `${person} · ${job || '—'}`;
}
