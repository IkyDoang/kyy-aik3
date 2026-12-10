'use strict';
const $ = (id) => document.getElementById(id);
const state = { user: null, articles: [], currentId: null, editingId: null };
const isAdmin = () => state.user?.role === 'admin';

async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch('/api' + path, {
    method,
    credentials: 'same-origin',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Terjadi kesalahan');
  return data;
}

function btn(label, cls, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = cls;
  b.textContent = label;
  b.addEventListener('click', onClick);
  return b;
}

const fmtDate = (s) =>
  new Date(s.replace(' ', 'T') + 'Z').toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });

// ---------- Tampilan ----------
function renderTools() {
  const t = $('tools');
  t.replaceChildren();
  if (isAdmin()) {
    t.append(btn('Tulis artikel', 'ghost', () => openEditor(null)), btn('Keluar', 'ghost', logout));
  } else {
    t.append(btn('Masuk admin', 'ghost', () => { $('login-error').textContent = ''; $('login-dlg').showModal(); $('l-user').focus(); }));
  }
}

function renderList() {
  const ul = $('list');
  ul.replaceChildren();
  if (!state.articles.length) {
    const li = document.createElement('li');
    li.className = 'hint';
    li.textContent = 'Belum ada artikel.';
    ul.append(li);
    return;
  }
  for (const a of state.articles) {
    const li = document.createElement('li');
    const b = btn(a.title + (a.status === 'draft' ? ' (draf)' : ''), '', () => showArticle(a.id));
    if (a.id === state.currentId) b.setAttribute('aria-current', 'true');
    li.append(b);
    ul.append(li);
  }
}

function renderEmpty() {
  $('title').textContent = 'Judul artikel belum diisi';
  $('title').className = 'empty';
  $('meta').textContent = '';
  $('actions').replaceChildren();
  const note = document.createElement('div');
  note.className = 'empty-note';
  note.textContent = isAdmin()
    ? 'Isi artikel masih kosong. Klik "Tulis artikel" untuk mulai.'
    : 'Isi artikel masih kosong.';
  $('content').replaceChildren(note);
  document.title = 'Artikel AIK III – Muhammad Rizky Prawira';
}

async function showArticle(id) {
  try {
    const { article: a } = await api('/articles/' + id);
    state.currentId = a.id;
    $('title').textContent = a.title;
    $('title').className = '';
    $('meta').textContent = fmtDate(a.created_at) + ' · ' + a.author_name;
    if (a.status === 'draft') {
      const badge = document.createElement('span');
      badge.className = 'badge';
      badge.textContent = 'Draf';
      $('meta').append(badge);
    }
    const paras = a.content.split(/\n\s*\n/).filter((p) => p.trim()).map((p) => {
      const el = document.createElement('p');
      el.textContent = p.trim();
      return el;
    });
    $('content').replaceChildren(...paras);
    const acts = $('actions');
    acts.replaceChildren();
    if (isAdmin()) {
      acts.append(btn('Edit', 'plain', () => openEditor(a)), btn('Hapus', 'danger', () => removeArticle(a)));
    }
    document.title = a.title + ' – AIK III';
    renderList();
  } catch {
    state.currentId = null;
    renderEmpty();
    renderList();
  }
}

async function refresh(selectId) {
  ({ articles: state.articles } = await api('/articles'));
  const target = selectId ?? (state.articles.some((a) => a.id === state.currentId) ? state.currentId : state.articles[0]?.id);
  if (target) await showArticle(target);
  else { state.currentId = null; renderEmpty(); renderList(); }
}

// ---------- Aksi admin ----------
function openEditor(article) {
  state.editingId = article?.id ?? null;
  $('edit-h').textContent = article ? 'Edit artikel' : 'Tulis artikel';
  $('f-title').value = article?.title ?? '';
  $('f-body').value = article?.content ?? '';
  $('f-status').value = article?.status ?? 'draft';
  $('edit-error').textContent = '';
  $('edit-dlg').showModal();
  $('f-title').focus();
}

async function removeArticle(a) {
  if (!confirm('Hapus artikel "' + a.title + '"?')) return;
  try {
    await api('/articles/' + a.id, { method: 'DELETE' });
    state.currentId = null;
    await refresh();
  } catch (e) { alert(e.message); }
}

async function logout() {
  await api('/logout', { method: 'POST' }).catch(() => {});
  state.user = null;
  renderTools();
  await refresh();
}

$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const { user } = await api('/login', { method: 'POST', body: { username: $('l-user').value, password: $('l-pass').value } });
    state.user = user;
    $('l-pass').value = '';
    $('login-dlg').close();
    renderTools();
    await refresh();
  } catch (err) { $('login-error').textContent = err.message; }
});

$('edit-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const body = { title: $('f-title').value, content: $('f-body').value, status: $('f-status').value };
  try {
    let id = state.editingId;
    if (id) await api('/articles/' + id, { method: 'PUT', body });
    else ({ id } = await api('/articles', { method: 'POST', body }));
    $('edit-dlg').close();
    await refresh(id);
  } catch (err) { $('edit-error').textContent = err.message; }
});

document.querySelectorAll('[data-close]').forEach((b) =>
  b.addEventListener('click', () => $(b.dataset.close).close()));

// ---------- Mulai ----------
(async () => {
  try { ({ user: state.user } = await api('/me')); } catch {}
  renderTools();
  await refresh();
})();
