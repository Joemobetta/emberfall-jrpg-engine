/** Editor API client: JSON fetch helpers and binary asset upload. */
export async function getJson<T = any>(url: string): Promise<T> {
  const res = await fetch(url, { cache: 'no-store' });
  let body: any = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (!res.ok) throw new Error(body?.error || `Request failed (${res.status}) for ${url}`);
  return body as T;
}

export async function sendJson<T = any>(url: string, method: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) throw new Error(data?.error || `Request failed (${res.status}) for ${url}`);
  return data as T;
}

export async function uploadAsset(rel: string, file: File | Blob): Promise<any> {
  const res = await fetch(`/api/assets/upload?path=${encodeURIComponent(rel)}`, {
    method: 'POST',
    headers: { 'Content-Type': file.type || 'application/octet-stream' },
    body: file,
  });
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) throw new Error(data?.error || `Upload failed (${res.status})`);
  return data;
}

export async function uploadCombatZip(file: File | Blob): Promise<any> {
  const res = await fetch('/api/combat/import?format=zip', {
    method: 'POST',
    headers: { 'Content-Type': 'application/zip' },
    body: file,
  });
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    const err: any = new Error(data?.error || `Import failed (${res.status})`);
    err.errors = Array.isArray(data?.errors) ? data.errors : [];
    throw err;
  }
  return data;
}
