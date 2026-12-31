/* Admin portal. Access is enforced by the database rules in supabase/setup.sql, not by this file. */
(() => {
  'use strict';

  const $ = id => document.getElementById(id);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const when = v => new Date(v).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
  const inr = v => '₹' + Number(v).toLocaleString('en-IN');
  const lines = v => v.split(/\r?\n/).map(s => s.trim()).filter(Boolean);

  const STATUSES = { new: 'New', contacted: 'Contacted', test_ride: 'Test ride booked', sold: 'Sold', closed: 'Closed' };
  const LEAD_LIMIT = 1000;

  const config = window.NIRMAL_BACKEND || {};
  let db;
  let tab = 'leads';
  let leads = [];
  let products = [];
  let editingId = null;
  let recovering = false;

  // ---------- Small helpers ----------
  function notify(message, bad = false) {
    const el = $('notice');
    el.textContent = message;
    el.classList.toggle('bad', bad);
    el.hidden = false;
    clearTimeout(notify.timer);
    notify.timer = setTimeout(() => { el.hidden = true; }, bad ? 7000 : 3000);
  }

  function explain(err) {
    const text = String((err && err.message) || err);
    if (/failed to fetch|network/i.test(text)) return 'Could not reach the server. Check your internet connection and try again.';
    if (/duplicate key/i.test(text)) return 'That already exists.';
    if (/jwt|row-level security|permission denied/i.test(text)) return 'You are not allowed to do that. Try signing in again.';
    return text;
  }

  async function run(query) {
    const { data, error } = await query;
    if (error) throw error;
    return data;
  }

  // For updates and deletes: the database hides rows you may not change instead of raising an error
  async function runOne(query) {
    const data = await run(query.select());
    if (!data.length) throw new Error('Nothing was changed. Refresh the page and sign in again.');
    return data[0];
  }

  // Disables the button while working and reports any failure
  async function busy(button, work, onError = err => notify(explain(err), true)) {
    if (button) button.disabled = true;
    try {
      await work();
    } catch (err) {
      console.error(err);
      onError(err);
    } finally {
      if (button) button.disabled = false;
    }
  }

  function showError(id, err) {
    $(id).textContent = err ? explain(err) : '';
    $(id).hidden = !err;
  }

  function show(view) {
    for (const id of ['setup-view', 'login-view', 'forgot-view', 'recovery-view', 'app-view']) $(id).hidden = id !== view;
  }

  function showRecoveryMessage(message) {
    const el = $('forgot-done');
    el.textContent = message || '';
    el.hidden = !message;
  }

  function clearUrlAuthState() {
    if (location.hash || location.search) history.replaceState(null, '', location.pathname);
  }

  // ---------- Signing in and out ----------
  async function enter() {
    if (recovering) return show('recovery-view');
    const { data: { session } } = await db.auth.getSession();
    if (recovering) return show('recovery-view');
    if (!session) return show('login-view');
    if (!(await run(db.rpc('is_admin')))) {
      await db.auth.signOut({ scope: 'local' });
      show('login-view');
      return showError('login-error', 'This account does not have admin access.');
    }
    $('who').textContent = session.user.email;
    show('app-view');
    await openTab(tab);
  }

  $('forgot-btn').addEventListener('click', () => {
    $('forgot-form').email.value = $('login-form').email.value.trim();
    showError('forgot-error');
    showRecoveryMessage('');
    show('forgot-view');
  });

  $('forgot-back-btn').addEventListener('click', () => {
    showError('forgot-error');
    showRecoveryMessage('');
    showError('login-error');
    show('login-view');
  });

  $('forgot-form').addEventListener('submit', e => {
    e.preventDefault();
    const form = e.target;
    const email = form.email.value.trim();
    showError('forgot-error');
    showRecoveryMessage('');
    busy(form.querySelector('button'), async () => {
      const { error } = await db.auth.resetPasswordForEmail(email, {
        redirectTo: `${location.origin}/admin.html`
      });
      if (error) throw error;
      showRecoveryMessage('If that email is registered, a password reset link has been sent. Check your inbox and spam folder, and open the newest email.');
    }, err => showError('forgot-error', /rate limit|too many/i.test(err.message) ? 'Too many reset requests. Please wait a minute and try again.' : err));
  });

  $('recovery-form').addEventListener('submit', e => {
    e.preventDefault();
    const form = e.target;
    const password = form.password.value;
    showError('recovery-error');
    if (password !== form.confirm.value) return showError('recovery-error', 'Passwords do not match.');
    busy(form.querySelector('button'), async () => {
      const { error } = await db.auth.updateUser({ password });
      if (error) throw error;
      form.reset();
      recovering = false;
      clearUrlAuthState();
      try { await run(db.rpc('log_event', { kind: 'changed password' })); } catch (err) { console.warn(err); }
      await enter();
      if (!$('app-view').hidden) notify('Password updated.');
    }, err => showError('recovery-error', err));
  });

  $('recovery-cancel-btn').addEventListener('click', () => busy($('recovery-cancel-btn'), async () => {
    $('recovery-form').reset();
    showError('recovery-error');
    recovering = false;
    clearUrlAuthState();
    await db.auth.signOut({ scope: 'local' });
    show('login-view');
  }));

  $('login-form').addEventListener('submit', e => {
    e.preventDefault();
    const form = e.target;
    showError('login-error');
    busy(form.querySelector('button'), async () => {
      const { error } = await db.auth.signInWithPassword({ email: form.email.value.trim(), password: form.password.value });
      if (error) throw error;
      form.password.value = '';
      await enter();
      if (!$('app-view').hidden) await run(db.rpc('log_event', { kind: 'signed in' }));
    }, err => showError('login-error', /invalid login/i.test(err.message) ? 'Wrong email or password.' : err));
  });

  $('logout-btn').addEventListener('click', e => busy(e.target, async () => {
    try { await run(db.rpc('log_event', { kind: 'signed out' })); } catch (err) { console.warn(err); }
    await db.auth.signOut({ scope: 'local' });
    location.reload(); // also clears customer details from the page
  }));

  $('password-btn').addEventListener('click', () => {
    $('password-form').reset();
    showError('password-error');
    $('password-dialog').showModal();
  });

  $('password-form').addEventListener('submit', e => {
    e.preventDefault();
    busy(e.submitter, async () => {
      const { error } = await db.auth.updateUser({ password: e.target.password.value });
      if (error) throw error;
      $('password-dialog').close();
      notify('Password changed.');
      await run(db.rpc('log_event', { kind: 'changed password' }));
    }, err => showError('password-error', err));
  });

  // ---------- Tabs ----------
  const loaders = { leads: loadLeads, products: loadProducts, spotlight: loadSpotlight, settings: loadSettings, activity: loadActivity };

  async function openTab(name) {
    tab = name;
    document.querySelectorAll('[data-tab]').forEach(b => {
      if (b.dataset.tab === name) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
    for (const key of Object.keys(loaders)) $('tab-' + key).hidden = key !== name;
    // Never leave old rows clickable while fresh ones load
    const list = $('tab-' + name).querySelector('[id$="-list"]');
    if (list) list.innerHTML = '<p class="card">Loading...</p>';
    await busy(null, loaders[name]);
  }

  document.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => openTab(b.dataset.tab)));
  document.querySelectorAll('[data-refresh]').forEach(b => b.addEventListener('click', () => busy(b, loaders[tab])));
  document.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => b.closest('dialog').close()));

  // ---------- Enquiries ----------
  $('lead-filter').innerHTML = '<option value="">All statuses</option>' +
    Object.entries(STATUSES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');

  async function loadLeads() {
    leads = await run(db.from('leads').select('*').order('created_at', { ascending: false }).limit(LEAD_LIMIT));
    renderLeads();
  }

  function visibleLeads() {
    const q = $('lead-search').value.trim().toLowerCase();
    const status = $('lead-filter').value;
    return leads.filter(l => (!status || l.status === status) &&
      (!q || [l.full_name, l.phone, l.email, l.model, l.message, l.notes, l.enquiry_id].join(' ').toLowerCase().includes(q)));
  }

  function renderLeads() {
    const fresh = leads.filter(l => l.status === 'new').length;
    $('new-count').textContent = fresh;
    $('new-count').hidden = !fresh;

    const list = visibleLeads();
    $('lead-summary').textContent = `Showing ${list.length} of ${leads.length}` +
      (leads.length === LEAD_LIMIT ? ` (only the latest ${LEAD_LIMIT} are loaded)` : '');
    $('lead-list').innerHTML = list.map(l => `
      <article class="card ${l.status === 'new' ? 'new' : ''}" data-id="${l.id}">
        <div class="top">
          <h3>${esc(l.full_name)}</h3>
          <a href="tel:+91${esc(l.phone)}">+91 ${esc(l.phone)}</a>
          <a href="https://wa.me/91${esc(l.phone)}" target="_blank" rel="noopener noreferrer">WhatsApp</a>
          ${l.email ? `<a href="mailto:${esc(encodeURIComponent(l.email))}">${esc(l.email)}</a>` : ''}
          <span class="muted">${esc(when(l.created_at))}</span>
        </div>
        <p><strong>${esc(l.enquiry_type)}</strong>: ${esc(l.model)}. Preferred date: ${esc(l.preferred_date || 'Flexible')}</p>
        ${l.message ? `<p>${esc(l.message)}</p>` : ''}
        <div class="lead-edit">
          <label>Status <select data-status>${Object.entries(STATUSES).map(([k, v]) =>
            `<option value="${k}" ${k === l.status ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
          <label>Notes <input data-notes maxlength="4000" value="${esc(l.notes)}" placeholder="e.g. Called, coming on Saturday" /></label>
          <div class="actions"><button type="button" data-save>Save</button><button type="button" class="danger" data-delete>Delete</button></div>
        </div>
      </article>`).join('') || '<p class="card">No enquiries to show.</p>';
  }

  $('lead-search').addEventListener('input', renderLeads);
  $('lead-filter').addEventListener('change', renderLeads);

  $('lead-list').addEventListener('click', e => {
    const card = e.target.closest('[data-id]');
    const lead = card && leads.find(l => String(l.id) === card.dataset.id);
    if (!lead) return;
    if (e.target.matches('[data-save]')) {
      busy(e.target, async () => {
        const status = card.querySelector('[data-status]').value;
        const notes = card.querySelector('[data-notes]').value.trim();
        Object.assign(lead, await runOne(db.from('leads').update({ status, notes }).eq('id', lead.id)));
        card.classList.toggle('new', status === 'new');
        const fresh = leads.filter(l => l.status === 'new').length;
        $('new-count').textContent = fresh;
        $('new-count').hidden = !fresh;
        notify('Enquiry saved.');
      });
    } else if (e.target.matches('[data-delete]')) {
      if (!confirm(`Permanently delete the enquiry from ${lead.full_name}?`)) return;
      busy(e.target, async () => {
        await runOne(db.from('leads').delete().eq('id', lead.id));
        leads = leads.filter(l => l !== lead);
        card.remove();
        notify('Enquiry deleted.');
      });
    }
  });

  $('lead-export').addEventListener('click', e => {
    const list = visibleLeads();
    if (!list.length) return notify('There are no enquiries to download.', true);
    busy(e.target, async () => {
      await run(db.rpc('log_event', { kind: 'exported enquiries' }));
      const columns = [
        ['Received', l => when(l.created_at)], ['Enquiry ID', l => l.enquiry_id], ['Name', l => l.full_name],
        ['Phone', l => l.phone], ['Email', l => l.email], ['Model', l => l.model], ['Type', l => l.enquiry_type],
        ['Preferred date', l => l.preferred_date], ['Message', l => l.message], ['Status', l => STATUSES[l.status]], ['Notes', l => l.notes]
      ];
      // A leading ' stops Excel running customer text such as =... as a formula
      const cell = v => `"${String(v ?? '').replace(/^(?=[=+\-@\t\r])/, "'").replace(/"/g, '""')}"`;
      const csv = [columns.map(c => cell(c[0])), ...list.map(l => columns.map(c => cell(c[1](l))))].map(r => r.join(',')).join('\r\n');
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }));
      link.download = `enquiries-${new Date().toISOString().slice(0, 10)}.csv`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    });
  });

  // ---------- Vehicles ----------
  async function loadProducts() {
    products = await run(db.from('products').select('*').order('sort_order').order('name'));
    $('product-list').innerHTML = products.map(p => `
      <article class="card product" data-id="${esc(p.id)}">
        ${p.images[0] ? `<img src="${esc(p.images[0])}" alt="" loading="lazy" />` : '<span class="noimg">No photo</span>'}
        <div class="info">
          <h3>${esc(p.brand)}: ${esc(p.name)} ${p.published ? '' : '<span class="tag">Hidden</span>'}</h3>
          <p class="muted">${esc(p.variant)}</p>
          <strong>${inr(p.price)}</strong>
        </div>
        <div class="actions">
          <button type="button" data-edit>Edit</button>
          <button type="button" data-toggle>${p.published ? 'Hide' : 'Show'}</button>
          <button type="button" class="danger" data-delete>Delete</button>
        </div>
      </article>`).join('') || '<p class="card">No vehicles yet. Add your first one.</p>';
  }

  $('product-list').addEventListener('click', e => {
    const card = e.target.closest('[data-id]');
    const p = card && products.find(x => x.id === card.dataset.id);
    if (!p) return;
    if (e.target.matches('[data-edit]')) editProduct(p);
    if (e.target.matches('[data-toggle]')) {
      busy(e.target, async () => {
        await runOne(db.from('products').update({ published: !p.published }).eq('id', p.id));
        notify(p.published ? 'Hidden from the website.' : 'Now showing on the website.');
        await loadProducts();
      });
    }
    if (e.target.matches('[data-delete]') && confirm(`Permanently delete ${p.name}? Use Hide if you may want it back.`)) {
      busy(e.target, async () => {
        await runOne(db.from('products').delete().eq('id', p.id));
        notify('Vehicle deleted.');
        await loadProducts();
      });
    }
  });

  function editProduct(p) {
    editingId = p ? p.id : null;
    const values = p || {
      category: 'scooter', accent: '#10b981', body_tint: '#e2e8f0', emi_enabled: true, published: true,
      sort_order: Math.max(0, ...products.map(x => x.sort_order)) + 10
    };
    const form = $('product-form');
    form.reset();
    for (const el of form.elements) {
      if (!el.name) continue;
      const v = values[el.name];
      if (el.type === 'checkbox') el.checked = !!v;
      else if (Array.isArray(v)) el.value = v.join(el.name === 'colors' ? ', ' : '\n');
      else el.value = v ?? '';
    }
    showError('product-error');
    $('product-title').textContent = p ? `Edit ${p.name}` : 'Add vehicle';
    $('product-dialog').showModal();
  }

  $('product-add').addEventListener('click', () => editProduct(null));

  $('photo-input').addEventListener('change', e => {
    const input = e.target;
    const form = $('product-form');
    showError('product-error');
    busy(form.querySelector('[type=submit]'), async () => {
      input.disabled = true;
      try {
        for (const file of input.files) {
          const type = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[file.type];
          if (!type) throw new Error(`${file.name} is not a JPG, PNG or WebP photo.`);
          if (file.size > 5 * 1024 * 1024) throw new Error(`${file.name} is larger than 5 MB.`);
          const bucket = db.storage.from('vehicle-photos');
          const path = `${crypto.randomUUID()}.${type}`;
          await run(bucket.upload(path, file, { contentType: file.type, cacheControl: '31536000' }));
          form.images.value = [...lines(form.images.value), bucket.getPublicUrl(path).data.publicUrl].join('\n');
        }
        notify('Photos uploaded. Click Save vehicle to use them.');
      } finally {
        input.disabled = false;
        input.value = '';
      }
    }, err => showError('product-error', err));
  });

  $('product-form').addEventListener('submit', e => {
    e.preventDefault();
    const f = e.target;
    showError('product-error');
    busy(e.submitter, async () => {
      const row = {
        brand: f.brand.value.trim(), name: f.elements.name.value.trim(), variant: f.variant.value.trim(), category: f.category.value,
        price: Number(f.price.value), range_km: f.range_km.value.trim(), top_speed_kmh: Number(f.top_speed_kmh.value),
        charging_time_hrs: f.charging_time_hrs.value === '' ? null : Number(f.charging_time_hrs.value),
        battery_kwh: Number(f.battery_kwh.value), badge: f.badge.value.trim(), sort_order: Number(f.sort_order.value),
        colors: f.colors.value.split(',').map(s => s.trim()).filter(Boolean),
        highlights: lines(f.highlights.value), images: lines(f.images.value),
        accent: f.accent.value, body_tint: f.body_tint.value, emi_enabled: f.emi_enabled.checked, published: f.published.checked
      };
      const badLink = row.images.find(u => !/^https:\/\//i.test(u));
      if (badLink) throw new Error(`Photo links must start with https:// (check "${badLink}").`);
      if (editingId) {
        await runOne(db.from('products').update(row).eq('id', editingId));
      } else {
        const base = `${row.name} ${row.variant}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'vehicle';
        let id = base;
        for (let n = 2; products.some(p => p.id === id); n++) id = `${base}-${n}`;
        await run(db.from('products').insert({ id, ...row }));
      }
      $('product-dialog').close();
      notify('Vehicle saved.');
      await loadProducts();
    }, err => showError('product-error', err));
  });

  // ---------- Showroom spotlight ----------
  function updateSpotlightPreview(url) {
    const clean = String(url || '').trim();
    const ok = /^https:\/\//i.test(clean);
    $('spotlight-preview-wrap').hidden = !ok;
    if (ok) $('spotlight-preview').src = clean;
    else $('spotlight-preview').removeAttribute('src');
  }

  async function loadSpotlight() {
    showError('spotlight-error');
    const row = await run(db.from('site_settings').select('*').eq('id', 1).single());
    const defaults = {
      spotlight_badge: 'Showroom Spotlight',
      spotlight_tag: '100% Electric',
      spotlight_image: '',
      spotlight_stat1_label: 'Range',
      spotlight_stat1_value: 'Up to 195 km',
      spotlight_stat2_label: 'Top Speed',
      spotlight_stat2_value: '120 km/h',
      spotlight_stat3_label: 'EMI Starts',
      spotlight_stat3_value: '₹2,499/mo'
    };
    const missing = !('spotlight_badge' in row);
    for (const el of $('spotlight-form').elements) {
      if (el.name) el.value = missing ? defaults[el.name] : (row[el.name] ?? defaults[el.name] ?? '');
    }
    updateSpotlightPreview($('spotlight-form').spotlight_image.value);
    if (missing) {
      showError('spotlight-error', 'Run the Spotlight SQL update in Supabase SQL Editor once before saving.');
    }
  }

  $('spotlight-form').spotlight_image.addEventListener('input', e => updateSpotlightPreview(e.target.value));

  $('spotlight-remove-photo').addEventListener('click', () => {
    $('spotlight-form').spotlight_image.value = '';
    updateSpotlightPreview('');
  });

  $('spotlight-photo-input').addEventListener('change', e => {
    const input = e.target;
    const file = input.files && input.files[0];
    if (!file) return;
    showError('spotlight-error');
    busy($('spotlight-form').querySelector('[type=submit]'), async () => {
      input.disabled = true;
      try {
        const type = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[file.type];
        if (!type) throw new Error(`${file.name} is not a JPG, PNG or WebP photo.`);
        if (file.size > 5 * 1024 * 1024) throw new Error(`${file.name} is larger than 5 MB.`);
        const bucket = db.storage.from('vehicle-photos');
        const path = `spotlight-${crypto.randomUUID()}.${type}`;
        await run(bucket.upload(path, file, { contentType: file.type, cacheControl: '31536000' }));
        const url = bucket.getPublicUrl(path).data.publicUrl;
        $('spotlight-form').spotlight_image.value = url;
        updateSpotlightPreview(url);
        notify('Photo uploaded. Click Save spotlight to publish it.');
      } finally {
        input.disabled = false;
        input.value = '';
      }
    }, err => showError('spotlight-error', err));
  });

  $('spotlight-form').addEventListener('submit', e => {
    e.preventDefault();
    showError('spotlight-error');
    busy(e.submitter, async () => {
      const row = Object.fromEntries([...new FormData(e.target)].map(([k, v]) => [k, v.trim()]));
      if (row.spotlight_image && !/^https:\/\//i.test(row.spotlight_image)) {
        throw new Error('The spotlight photo link must start with https:// (or leave it blank).');
      }
      await runOne(db.from('site_settings').update(row).eq('id', 1));
      await loadSpotlight();
      notify('Spotlight saved.');
    }, err => showError('spotlight-error', /spotlight_.*does not exist|schema cache/i.test(err.message)
      ? 'Run the Spotlight SQL update in Supabase SQL Editor once before saving.'
      : err));
  });

  // ---------- Contact details ----------
  async function loadSettings() {
    const row = await run(db.from('site_settings').select('*').eq('id', 1).single());
    for (const el of $('settings-form').elements) if (el.name) el.value = row[el.name] ?? '';
  }

  $('settings-form').addEventListener('submit', e => {
    e.preventDefault();
    busy(e.submitter, async () => {
      const row = Object.fromEntries([...new FormData(e.target)].map(([k, v]) => [k, v.trim()]));
      const pasted = row.map_embed_url.match(/src="([^"]+)"/); // the whole <iframe> code was pasted
      if (pasted) row.map_embed_url = pasted[1].replace(/&amp;/g, '&');
      if (!/^https:\/\/(www|maps)\.google\.com\//.test(row.map_embed_url)) {
        throw new Error('The map embed link must come from Google Maps: Share, then Embed a map.');
      }
      await runOne(db.from('site_settings').update(row).eq('id', 1));
      await loadSettings();
      notify('Contact details saved.');
    });
  });

  // ---------- Activity ----------
  async function loadActivity() {
    let query = db.from('activity_log').select('*').order('at', { ascending: false }).limit(200);
    if ($('activity-filter').value) query = query.eq('area', $('activity-filter').value);
    const rows = await run(query);
    const value = v => {
      const text = v === null || v === '' ? 'empty' : v === true ? 'yes' : v === false ? 'no' : Array.isArray(v) ? (v.join(', ') || 'empty') : String(v);
      return esc(text.length > 160 ? text.slice(0, 160) + '…' : text);
    };
    $('activity-list').innerHTML = rows.map(r => `
      <article class="card">
        <div class="top">
          <span><strong>${esc(r.actor)}</strong> ${esc(r.action)}${r.area === 'Account' ? '' : ` ${esc(r.area.toLowerCase())}`}${r.item ? `: ${esc(r.item)}` : ''}</span>
          <span class="muted">${esc(when(r.at))}</span>
        </div>
        ${r.changes ? `<ul class="changes">${Object.entries(r.changes).map(([k, c]) =>
          `<li>${esc(k.replace(/_/g, ' '))}: ${value(c.from)} → ${value(c.to)}</li>`).join('')}</ul>` : ''}
      </article>`).join('') || '<p class="card">No activity yet.</p>';
  }

  $('activity-filter').addEventListener('change', () => busy(null, loadActivity));

  // ---------- Start ----------
  if (!config.supabaseUrl || !config.supabaseKey) {
    show('setup-view');
  } else {
    const hashParams = new URLSearchParams(location.hash.slice(1));
    const queryParams = new URLSearchParams(location.search);
    const linkError = hashParams.get('error_code') || queryParams.get('error_code') || hashParams.get('error') || queryParams.get('error');
    const linkErrorDesc = hashParams.get('error_description') || queryParams.get('error_description');
    if (hashParams.get('type') === 'recovery') recovering = true;

    db = window.supabase.createClient(config.supabaseUrl, config.supabaseKey);
    db.auth.onAuthStateChange(event => {
      if (event === 'PASSWORD_RECOVERY') {
        recovering = true;
        clearUrlAuthState();
        showError('recovery-error');
        show('recovery-view');
      }
    });

    if (linkError) {
      clearUrlAuthState();
      show('login-view');
      showError(
        'login-error',
        linkError === 'otp_expired'
          ? 'This password reset link is invalid or has expired. Click "Forgot password?" to request a new one.'
          : (linkErrorDesc || 'Could not verify the email link. Please try again.')
      );
    } else if (recovering) {
      show('recovery-view');
    } else {
      busy(null, enter, err => { show('login-view'); showError('login-error', err); });
    }
  }
})();
