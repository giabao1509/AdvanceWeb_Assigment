async function request(url, options = {}) {
  const res = await fetch(url, {
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {})
    },
    ...options
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.message || `HTTP ${res.status}`);
    err.status = res.status;
    err.code = data.error || 'HTTP_ERROR';
    err.data = data;
    throw err;
  }
  return data;
}

export const api = {
  getMe() {
    return request('/api/me');
  },
  login(username, password) {
    return request('/api/login', {
      method: 'POST',
      body: JSON.stringify({ username, password })
    });
  },
  logout() {
    return request('/api/logout', { method: 'POST' });
  },
  getSchedule(ngay, tu_gio = '18:00') {
    const params = new URLSearchParams({ ngay, tu_gio });
    return request(`/api/lich?${params.toString()}`);
  },
  getBookings() {
    return request('/api/don');
  },
  getBooking(id, signal) {
    return request(`/api/don/${encodeURIComponent(id)}`, { signal });
  },
  createBooking(payload) {
    return request('/api/don', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },
  createDraftBooking(payload) {
    return request('/api/don/nhap', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },
  confirmDraftBooking(id, version) {
    return request(`/api/don/${encodeURIComponent(id)}/confirm`, {
      method: 'POST',
      body: JSON.stringify({ version })
    });
  },
  deleteDraftBooking(id) {
    return request(`/api/don/${encodeURIComponent(id)}`, {
      method: 'DELETE'
    });
  },
  updateBooking(id, payload) {
    return request(`/api/don/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload)
    });
  }
};
