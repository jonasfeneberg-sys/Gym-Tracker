/**
 * ==========================================================================
 * Loadr | Track your exercise and overload progress
 * ==========================================================================
 * Fully functional, client-side, localStorage-backed workout progression app.
 * Fixed Timezone: Europe/Berlin (handles CET & CEST automatically).
 * ==========================================================================
 */

(function () {
  'use strict';

  /* ==========================================================================
     APPLICATION STATE & STORAGE (JSON LocalStorage Layer)
     ========================================================================== */
  const STORAGE_KEY = 'irontrack_uk_gym_data';

  // Default state: starts completely empty with 0 pre-loaded exercises
  let state = {
    version: 3,
    settings: {
      overloadIncrement: 2.5, // Default overload step for NEW exercises (kg)
      timezone: 'Europe/Berlin'
    },
    workoutDays: [], // [{id, name}] — named workout day groups
    exercises: []   // Zero pre-loaded; user builds library from scratch
  };

  // Map of active Chart.js instances by exercise ID
  const activeCharts = new Map();

  // Active exercise ID targeted by the OCR scanner modal
  let activeOcrExerciseId = null;

  // ID of the currently expanded exercise card (accordion — one at a time)
  let activeCardId = null;

  // Whether rearrange / organise mode is currently active (default: locked/normal)
  let isRearrangeMode = false;

  // Which folder is currently selected in the sidebar (null = show all)
  let activeFilterDayId = null;

  // Active pointer-drag state while reordering cards (null when not dragging)
  let dragState = null;

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          if (parsed.settings && typeof parsed.settings === 'object') {
            state.settings = {
              overloadIncrement: parseFloat(parsed.settings.overloadIncrement) || 2.5,
              timezone: 'Europe/Berlin'
            };
          }
          if (Array.isArray(parsed.workoutDays)) {
            state.workoutDays = parsed.workoutDays;
          }
          if (Array.isArray(parsed.exercises)) {
            state.exercises = parsed.exercises.map(ex => ({
              ...ex,
              workoutDayId: ex.workoutDayId || null,
              overloadIncrement:
                Number(ex.overloadIncrement) > 0
                  ? Number(ex.overloadIncrement)
                  : Number(parsed.settings?.overloadIncrement) || 2.5,
              overloadFrequency:
                Number(ex.overloadFrequency) > 0
                  ? Math.floor(Number(ex.overloadFrequency))
                  : 2,
              sessions: Array.isArray(ex.sessions) ? ex.sessions : []
            }));
          }
        }
      }
    } catch (err) {
      console.error('Error loading data from localStorage:', err);
      showToast('Error reading saved data from storage', 'danger');
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      updateStorageStatus(true);
    } catch (err) {
      console.error('Error saving data to localStorage:', err);
      updateStorageStatus(false);
      showToast('Failed to save data to storage', 'danger');
    }
  }

  function updateStorageStatus(isSaved) {
    const indicator = document.getElementById('storageStatusIndicator');
    if (indicator) {
      if (isSaved) {
        indicator.innerHTML = '<span class="status-dot"></span> Persistent JSON Saved';
        indicator.className = 'summary-value status-saved';
      } else {
        indicator.innerHTML = '<span class="status-dot" style="background: var(--accent-danger);"></span> Storage Error';
        indicator.className = 'summary-value status-error';
      }
    }
  }

  /* ==========================================================================
     TIMEZONE & LIVE CLOCK (Europe/Berlin)
     ========================================================================== */
  function getTodayUkDate() {
    try {
      const formatter = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Berlin',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      });
      return formatter.format(new Date());
    } catch (e) {
      const d = new Date();
      return d.toISOString().split('T')[0];
    }
  }

  function formatUkDate(dateVal) {
    if (!dateVal) return '';
    try {
      if (typeof dateVal === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateVal)) {
        const parts = dateVal.split('-');
        return `${parts[2]}/${parts[1]}/${parts[0]}`;
      }
      const d = new Date(dateVal);
      return new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Europe/Berlin',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric'
      }).format(d);
    } catch (e) {
      return String(dateVal);
    }
  }

  function startUkClock() {
    const timeElem = document.getElementById('ukLiveTime');
    const dateElem = document.getElementById('ukLiveDate');

    function tick() {
      const now = new Date();
      try {
        const timeFormatter = new Intl.DateTimeFormat('en-GB', {
          timeZone: 'Europe/Berlin',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit'
        });
        const dateFormatter = new Intl.DateTimeFormat('en-GB', {
          timeZone: 'Europe/Berlin',
          weekday: 'long',
          day: 'numeric',
          month: 'long'
        });
        if (timeElem) timeElem.textContent = timeFormatter.format(now);
        if (dateElem) dateElem.textContent = dateFormatter.format(now);
      } catch (err) {
        console.warn('Clock format error:', err);
      }
    }

    tick();
    setInterval(tick, 1000);

    // New day → "logged today" marks reset and forms show today's date
    let lastRenderedDate = getTodayUkDate();
    function checkDayChange() {
      const today = getTodayUkDate();
      if (today !== lastRenderedDate) {
        lastRenderedDate = today;
        if (!dragState) renderExercises();
      }
    }
    setInterval(checkDayChange, 30000);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') checkDayChange();
    });
  }

  /* ==========================================================================
     TOAST NOTIFICATION ENGINE
     ========================================================================== */
  function showToast(message, type = 'info') {
    const container = document.getElementById('toastContainer');
    if (!container) return;

    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;

    toast.setAttribute('role', 'status');
    toast.textContent = String(message);
    container.appendChild(toast);

    setTimeout(() => {
      toast.classList.add('is-leaving');
      setTimeout(() => toast.remove(), 200);
    }, 3200);
  }

  /* ==========================================================================
     WORKOUT DAY MANAGEMENT
     ========================================================================== */
  function addWorkoutDay(name) {
    const trimmed = name.trim();
    if (!trimmed) {
      showToast('Please enter a day name', 'danger');
      return;
    }
    const exists = state.workoutDays.some(d => d.name.toLowerCase() === trimmed.toLowerCase());
    if (exists) {
      showToast(`"${trimmed}" already exists`, 'danger');
      return;
    }
    state.workoutDays.push({
      id: 'day_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4),
      name: trimmed
    });
    saveState();
    renderWorkoutDaysList();
    renderFolderSidebar();
    renderExercises();
    showToast(`Added workout split: ${trimmed}`, 'success');
  }

  function deleteWorkoutDay(dayId) {
    const day = state.workoutDays.find(d => d.id === dayId);
    if (!day) return;
    const confirmed = window.confirm(`Remove workout day "${day.name}"? Exercises in this group will become ungrouped.`);
    if (!confirmed) return;
    state.exercises.forEach(ex => {
      if (ex.workoutDayId === dayId) ex.workoutDayId = null;
    });
    state.workoutDays = state.workoutDays.filter(d => d.id !== dayId);
    // If the deleted folder was active, reset to "All"
    if (activeFilterDayId === dayId) activeFilterDayId = null;
    saveState();
    renderWorkoutDaysList();
    renderFolderSidebar();
    renderExercises();
    showToast(`Removed "${day.name}"`, 'info');
  }

  function renderWorkoutDaysList() {
    const container = document.getElementById('workoutDaysList');
    if (!container) return;
    if (state.workoutDays.length === 0) {
      container.innerHTML = '<p class="settings-tip" style="margin-bottom: 10px;">No workout days yet. Add one below to organise your exercises.</p>';
      return;
    }
    container.innerHTML = state.workoutDays.map(d => `
      <div class="workout-day-list-item">
        <span class="workout-day-list-name">${escapeHtml(d.name)}</span>
        <button type="button" class="btn btn-danger-outline btn-sm btn-delete-day" data-day-id="${d.id}">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <polyline points="3 6 5 6 21 6"/>
            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>
          </svg>
          Delete
        </button>
      </div>
    `).join('');

    container.querySelectorAll('.btn-delete-day').forEach(btn => {
      btn.addEventListener('click', function () {
        deleteWorkoutDay(this.dataset.dayId);
      });
    });
  }

  /* ==========================================================================
     FOLDER SIDEBAR — render & helper
     ========================================================================== */

  function renderFolderSidebar() {
    const sidebar = document.getElementById('folderSidebar');
    if (!sidebar) return;

    const countMap = {};
    state.workoutDays.forEach(d => { countMap[d.id] = 0; });
    state.exercises.forEach(ex => {
      if (ex.workoutDayId && countMap[ex.workoutDayId] !== undefined) {
        countMap[ex.workoutDayId]++;
      }
    });

    sidebar.innerHTML = '';

    function makeBtn(label, count, dayKey, isActive) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `folder-btn${isActive ? ' is-active' : ''}`;
      btn.title = label;
      // dayKey: '' = All / ungrouped target, otherwise a day id
      btn.dataset.dropDay = dayKey;
      btn.innerHTML = `
        <span class="folder-btn-name">${escapeHtml(label)}</span>
        <span class="folder-btn-count">${count}</span>
      `;
      return btn;
    }

    const allBtn = makeBtn('All exercises', state.exercises.length, '', activeFilterDayId === null);
    allBtn.addEventListener('click', () => { activeFilterDayId = null; renderFolderSidebar(); renderExercises(); });
    sidebar.appendChild(allBtn);

    if (state.workoutDays.length > 0) {
      const heading = document.createElement('div');
      heading.className = 'folder-sidebar-heading';
      heading.textContent = 'Workout days';
      sidebar.appendChild(heading);
    }

    state.workoutDays.forEach(day => {
      const btn = makeBtn(day.name, countMap[day.id] || 0, day.id, activeFilterDayId === day.id);
      btn.dataset.dayId = day.id;
      btn.addEventListener('click', () => { activeFilterDayId = day.id; renderFolderSidebar(); renderExercises(); });
      sidebar.appendChild(btn);
    });

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'folder-btn folder-btn-add';
    addBtn.textContent = '+ New day';
    addBtn.title = 'Add workout day';
    addBtn.addEventListener('click', () => {
      const name = window.prompt('Name your workout day:\n(e.g. Upper, Lower, Push, Pull, Legs, Full Body…)');
      if (name && name.trim()) addWorkoutDay(name.trim());
    });
    sidebar.appendChild(addBtn);
  }

  /* ==========================================================================
     DRAG TO REORDER (pointer events → works with mouse, touch and pen)
     A card can only be moved inside its own list (= its workout day).
     Dropping it on a folder in the sidebar moves it to that day instead.
     ========================================================================== */
  function startCardDrag(e, card, ex) {
    if (!isRearrangeMode || dragState) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const list = card.parentElement;
    if (!list || !list.classList.contains('day-card-list')) return;

    e.preventDefault();

    const rect = card.getBoundingClientRect();
    const placeholder = document.createElement('div');
    placeholder.className = 'card-placeholder';
    placeholder.style.height = `${rect.height}px`;
    list.insertBefore(placeholder, card);

    card.classList.add('is-dragging');
    card.style.position = 'fixed';
    card.style.left = `${rect.left}px`;
    card.style.top = `${rect.top}px`;
    card.style.width = `${rect.width}px`;
    card.style.zIndex = '500';
    card.style.pointerEvents = 'none';
    document.body.classList.add('is-card-dragging');

    dragState = {
      card,
      ex,
      list,
      placeholder,
      pointerId: e.pointerId,
      offsetY: e.clientY - rect.top,
      lastX: e.clientX,
      lastY: e.clientY,
      dropBtn: null,
      scrollSpeed: 0,
      rafId: null
    };

    window.addEventListener('pointermove', onCardDragMove, { passive: false });
    window.addEventListener('pointerup', onCardDragEnd);
    window.addEventListener('pointercancel', onCardDragEnd);
    document.addEventListener('touchmove', blockTouchScroll, { passive: false });
  }

  function blockTouchScroll(e) {
    if (dragState) e.preventDefault();
  }

  function updateDragPosition() {
    if (!dragState) return;
    const { card, list, placeholder, lastX, lastY, offsetY } = dragState;

    card.style.top = `${lastY - offsetY}px`;

    // Place the placeholder before the first card whose middle is below the pointer
    const siblings = Array.from(list.children).filter(el => el.classList.contains('exercise-card') && el !== card);
    let before = null;
    for (const el of siblings) {
      const r = el.getBoundingClientRect();
      if (lastY < r.top + r.height / 2) { before = el; break; }
    }
    if (before) {
      if (placeholder.nextElementSibling !== before) list.insertBefore(placeholder, before);
    } else if (list.lastElementChild !== placeholder) {
      list.appendChild(placeholder);
    }

    // Folder drop target in the sidebar
    const under = document.elementFromPoint(lastX, lastY);
    const btn = under ? under.closest('.folder-btn[data-drop-day]') : null;
    if (btn !== dragState.dropBtn) {
      if (dragState.dropBtn) dragState.dropBtn.classList.remove('drag-over');
      if (btn) btn.classList.add('drag-over');
      dragState.dropBtn = btn;
    }
  }

  function autoScrollStep() {
    if (!dragState) return;
    if (dragState.scrollSpeed !== 0) {
      window.scrollBy(0, dragState.scrollSpeed);
      updateDragPosition();
      dragState.rafId = requestAnimationFrame(autoScrollStep);
    } else {
      dragState.rafId = null;
    }
  }

  function onCardDragMove(e) {
    if (!dragState || e.pointerId !== dragState.pointerId) return;
    e.preventDefault();
    dragState.lastX = e.clientX;
    dragState.lastY = e.clientY;
    updateDragPosition();

    const edge = 70;
    const h = window.innerHeight;
    if (e.clientY < edge) dragState.scrollSpeed = -Math.ceil((edge - e.clientY) / 6);
    else if (e.clientY > h - edge) dragState.scrollSpeed = Math.ceil((e.clientY - (h - edge)) / 6);
    else dragState.scrollSpeed = 0;

    if (dragState.scrollSpeed !== 0 && !dragState.rafId) {
      dragState.rafId = requestAnimationFrame(autoScrollStep);
    }
  }

  function onCardDragEnd(e) {
    if (!dragState || e.pointerId !== dragState.pointerId) return;
    const { card, ex, list, placeholder, dropBtn, rafId } = dragState;

    window.removeEventListener('pointermove', onCardDragMove);
    window.removeEventListener('pointerup', onCardDragEnd);
    window.removeEventListener('pointercancel', onCardDragEnd);
    document.removeEventListener('touchmove', blockTouchScroll);
    if (rafId) cancelAnimationFrame(rafId);
    if (dropBtn) dropBtn.classList.remove('drag-over');
    document.body.classList.remove('is-card-dragging');

    card.classList.remove('is-dragging');
    card.style.position = '';
    card.style.left = '';
    card.style.top = '';
    card.style.width = '';
    card.style.zIndex = '';
    card.style.pointerEvents = '';
    dragState = null;

    if (e.type === 'pointercancel') {
      placeholder.remove();
      renderExercises();
      return;
    }

    // Dropped on a sidebar folder → move to that day
    if (dropBtn) {
      placeholder.remove();
      const newDayId = dropBtn.dataset.dropDay || null;
      if (newDayId !== (ex.workoutDayId || null)) {
        ex.workoutDayId = newDayId;
        saveState();
        const dayName = newDayId ? (state.workoutDays.find(d => d.id === newDayId)?.name || 'day') : 'Ungrouped';
        showToast(`Moved "${ex.name}" to ${dayName}`, 'success');
      }
      renderFolderSidebar();
      renderExercises();
      return;
    }

    // Dropped inside its own list → save the new order
    placeholder.replaceWith(card);
    const orderedIds = Array.from(list.children)
      .filter(el => el.classList.contains('exercise-card'))
      .map(el => el.dataset.exId);
    if (applyExerciseOrder(orderedIds)) saveState();
  }

  /**
   * Re-order the given exercises inside state.exercises. Only the slots these
   * exercises already occupy are reused, so other days keep their order.
   * Returns true when the order actually changed.
   */
  function applyExerciseOrder(orderedIds) {
    const idSet = new Set(orderedIds);
    const byId = {};
    const slots = [];
    state.exercises.forEach((ex, idx) => {
      if (idSet.has(ex.id)) { slots.push(idx); byId[ex.id] = ex; }
    });
    if (slots.length !== orderedIds.length) return false;

    const before = state.exercises.map(ex => ex.id).join('|');
    const next = state.exercises.slice();
    slots.forEach((slotIdx, k) => { next[slotIdx] = byId[orderedIds[k]]; });
    state.exercises = next;
    return before !== next.map(ex => ex.id).join('|');
  }

  /* ==========================================================================
     REARRANGE MODE — enter / exit
     ========================================================================== */
  function enterRearrangeMode() {
    isRearrangeMode = true;

    const rearrangeBtn   = document.getElementById('rearrangeBtn');
    const finishBtn      = document.getElementById('finishRearrangeBtn');
    const banner         = document.getElementById('rearrangeBanner');
    const grid           = document.getElementById('exercisesGrid');

    if (rearrangeBtn)  rearrangeBtn.style.display  = 'none';
    if (finishBtn)     finishBtn.style.display      = 'inline-flex';
    if (banner)        banner.style.display         = 'flex';
    if (grid)          grid.classList.add('is-rearranging');

    // Collapse any open card so the header shows the day select cleanly
    if (activeCardId) {
      const prevCard = document.getElementById(`card-${activeCardId}`);
      if (prevCard) prevCard.classList.remove('is-expanded');
      activeCardId = null;
    }

    renderFolderSidebar();
    renderExercises();
  }

  function exitRearrangeMode() {
    isRearrangeMode = false;

    const rearrangeBtn   = document.getElementById('rearrangeBtn');
    const finishBtn      = document.getElementById('finishRearrangeBtn');
    const banner         = document.getElementById('rearrangeBanner');
    const grid           = document.getElementById('exercisesGrid');

    if (rearrangeBtn)  rearrangeBtn.style.display  = 'inline-flex';
    if (finishBtn)     finishBtn.style.display      = 'none';
    if (banner)        banner.style.display         = 'none';
    if (grid)          grid.classList.remove('is-rearranging');

    renderFolderSidebar();
    renderExercises();
    showToast('Layout saved', 'success');
  }

  /* ==========================================================================
     EXERCISE MANAGEMENT
     ========================================================================== */
  function addExercise(name) {
    const trimmed = name.trim();
    if (!trimmed) {
      showToast('Please enter an exercise name', 'danger');
      return;
    }

    const exists = state.exercises.some(
      ex => ex.name.toLowerCase() === trimmed.toLowerCase()
    );
    if (exists) {
      showToast(`"${trimmed}" is already in your exercise list`, 'danger');
      return;
    }

    const newExercise = {
      id: 'ex_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
      name: trimmed,
      createdAt: new Date().toISOString(),
      workoutDayId: activeFilterDayId || null,
      overloadIncrement: Number(state.settings.overloadIncrement) || 2.5,
      overloadFrequency: 2,
      sessions: []
    };

    state.exercises.unshift(newExercise);
    saveState();
    renderFolderSidebar();
    renderExercises();
    updateSummaryBar();
    const folderLabel = activeFilterDayId
      ? (state.workoutDays.find(d => d.id === activeFilterDayId)?.name || 'folder')
      : null;
    showToast(folderLabel ? `Added "${trimmed}" to ${folderLabel}` : `Added "${trimmed}" to your exercises`, 'success');
  }

  function deleteExercise(id) {
    const ex = state.exercises.find(e => e.id === id);
    if (!ex) return;

    const confirmed = window.confirm(
      `Are you sure you want to permanently remove "${ex.name}" and all of its logged history?`
    );
    if (!confirmed) return;

    if (activeCharts.has(id)) {
      try { activeCharts.get(id).destroy(); } catch (e) {}
      activeCharts.delete(id);
    }

    if (activeCardId === id) activeCardId = null;

    state.exercises = state.exercises.filter(e => e.id !== id);
    saveState();
    renderExercises();
    renderFolderSidebar();
    updateSummaryBar();
    showToast(`Removed "${ex.name}"`, 'info');
  }

  /* ==========================================================================
     SESSION LOGGING & PROGRESSIVE OVERLOAD
     ========================================================================== */
  function logSession(exerciseId, date, weight, sets, reps) {
    const ex = state.exercises.find(e => e.id === exerciseId);
    if (!ex) return;

    const parsedWeight = parseDecimal(weight);
    const parsedSets = parseInt(sets, 10);
    const parsedReps = parseInt(reps, 10);

    if (isNaN(parsedWeight) || parsedWeight <= 0) {
      showToast('Please enter a valid weight in kg', 'danger');
      return;
    }
    if (isNaN(parsedSets) || parsedSets <= 0) {
      showToast('Please enter valid sets', 'danger');
      return;
    }
    if (isNaN(parsedReps) || parsedReps <= 0) {
      showToast('Please enter valid reps', 'danger');
      return;
    }

    const sessionDate = date || getTodayUkDate();
    const sessionEntry = {
      id: 'sess_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4),
      date: sessionDate,
      weight: roundKg(parsedWeight),
      sets: parsedSets,
      reps: parsedReps,
      timestamp: new Date().toISOString()
    };

    // One entry per exercise and day: logging again on the same date replaces it
    const existingIdx = ex.sessions.findIndex(s => s.date === sessionDate);
    if (existingIdx !== -1) {
      sessionEntry.id = ex.sessions[existingIdx].id;
      ex.sessions[existingIdx] = sessionEntry;
    } else {
      ex.sessions.push(sessionEntry);
    }
    saveState();

    activeCardId = ex.id;
    renderExercises();
    showToast(
      existingIdx !== -1
        ? `Updated ${formatUkDate(sessionDate)}: ${formatKg(parsedWeight)} kg (${parsedSets} × ${parsedReps}) for ${ex.name}`
        : `Logged ${formatKg(parsedWeight)} kg (${parsedSets} × ${parsedReps}) for ${ex.name}`,
      'success'
    );
  }

  function deleteSession(exerciseId, sessionId) {
    const ex = state.exercises.find(e => e.id === exerciseId);
    if (!ex) return;

    const confirmed = window.confirm('Delete this logged session from history?');
    if (!confirmed) return;

    ex.sessions = ex.sessions.filter(s => s.id !== sessionId);
    saveState();
    renderExercises();
    showToast('Session entry deleted', 'info');
  }

  function updateSummaryBar() {
    const overloadPill = document.getElementById('globalOverloadPill');
    const machinesCount = document.getElementById('totalMachinesCount');

    if (overloadPill) {
      overloadPill.textContent = `+${state.settings.overloadIncrement} kg`;
    }
    if (machinesCount) {
      machinesCount.textContent = state.exercises.length;
    }
  }

  function renderExercises() {
    renderExercisesList();
    if (!activeCardId || isRearrangeMode) return;
    const card = document.getElementById(`card-${activeCardId}`);
    const ex = state.exercises.find(e => e.id === activeCardId);
    if (!card || !ex) { activeCardId = null; return; }
    card.classList.add('is-expanded');
    const headerRow = card.querySelector('.exercise-card-header-row');
    if (headerRow) headerRow.setAttribute('aria-expanded', 'true');
    if (ex.sessions && ex.sessions.length > 0) renderChartForExercise(ex);
  }

  function renderExercisesList() {
    const emptyState      = document.getElementById('emptyState');
    const grid            = document.getElementById('exercisesGrid');
    const filterBar       = document.getElementById('filterBar');
    const organizeToolbar = document.getElementById('organizeToolbar');
    const filterInput     = document.getElementById('searchExercisesInput');

    if (state.exercises.length === 0) {
      if (emptyState)      emptyState.style.display      = 'block';
      if (grid)            grid.style.display             = 'none';
      if (filterBar)       filterBar.style.display        = 'none';
      if (organizeToolbar) organizeToolbar.style.display  = 'none';
      return;
    }

    if (emptyState)      emptyState.style.display      = 'none';
    if (filterBar)       filterBar.style.display        = 'flex';
    if (organizeToolbar) organizeToolbar.style.display  = 'flex';

    if (grid) {
      grid.style.display = 'flex';
      // Preserve rearrange-mode class when re-rendering
      if (isRearrangeMode) grid.classList.add('is-rearranging');
      else grid.classList.remove('is-rearranging');
    }

    grid.innerHTML = '';
    const query = filterInput ? filterInput.value.toLowerCase().trim() : '';

    // Filter by search query AND by active folder (if one is selected)
    const filtered = state.exercises.filter(ex => {
      const matchesSearch  = ex.name.toLowerCase().includes(query);
      const matchesFolder  = activeFilterDayId === null || ex.workoutDayId === activeFilterDayId;
      return matchesSearch && matchesFolder;
    });

    const filterCount = document.getElementById('filterCount');
    if (filterCount) {
      const activeDayName = activeFilterDayId
        ? (state.workoutDays.find(d => d.id === activeFilterDayId)?.name || 'folder')
        : null;
      if (activeDayName) {
        filterCount.textContent = query
          ? `${filtered.length} of ${state.exercises.filter(ex => ex.workoutDayId === activeFilterDayId).length} in ${activeDayName}`
          : `${filtered.length} exercise${filtered.length !== 1 ? 's' : ''} in ${activeDayName}`;
      } else {
        filterCount.textContent = query
          ? `Showing ${filtered.length} of ${state.exercises.length} exercises`
          : `Showing all ${state.exercises.length} exercises`;
      }
    }

    // Each group is rendered as its own list. In rearrange mode cards can only
    // be reordered inside the list they belong to (= inside one workout day).
    function makeList(dayKey) {
      const list = document.createElement('div');
      list.className = 'day-card-list';
      list.dataset.dayKey = dayKey;
      return list;
    }

    // When a specific folder is active, render just that folder's list
    if (activeFilterDayId !== null) {
      if (filtered.length === 0) {
        const hint = document.createElement('p');
        hint.className = 'list-hint';
        const folderName = state.workoutDays.find(d => d.id === activeFilterDayId)?.name || 'this folder';
        hint.textContent = `No exercises in "${folderName}" yet. Use Rearrange to move exercises here.`;
        grid.appendChild(hint);
      } else {
        const list = makeList(activeFilterDayId);
        filtered.forEach(ex => list.appendChild(createExerciseCardElement(ex)));
        grid.appendChild(list);
      }
      return;
    }

    // "All" view: group exercises by workout day
    const days = state.workoutDays || [];
    const dayMap = {};
    days.forEach(d => { dayMap[d.id] = []; });
    const ungrouped = [];

    filtered.forEach(ex => {
      if (ex.workoutDayId && dayMap[ex.workoutDayId] !== undefined) {
        dayMap[ex.workoutDayId].push(ex);
      } else {
        ungrouped.push(ex);
      }
    });

    function appendGroup(exercises, groupLabel, dayKey) {
      if (exercises.length === 0) return;
      const groupEl = document.createElement('section');
      groupEl.className = 'workout-day-group';
      if (groupLabel) {
        groupEl.innerHTML = `
          <div class="workout-day-header">
            <h2 class="workout-day-name">${escapeHtml(groupLabel)}</h2>
            <span class="workout-day-count">${(() => {
              const done = exercises.filter(isLoggedToday).length;
              return done > 0
                ? `${done} of ${exercises.length} logged today`
                : `${exercises.length} exercise${exercises.length !== 1 ? 's' : ''}`;
            })()}</span>
          </div>
        `;
      }
      const list = makeList(dayKey);
      exercises.forEach(ex => list.appendChild(createExerciseCardElement(ex)));
      groupEl.appendChild(list);
      grid.appendChild(groupEl);
    }

    days.forEach(day => appendGroup(dayMap[day.id], day.name, day.id));
    appendGroup(ungrouped, days.length > 0 && ungrouped.length > 0 ? 'Ungrouped' : null, '');
  }

  /* ==========================================================================
     SUGGESTED WEIGHT CALCULATION
     ========================================================================== */
  /** Round to max. 2 decimals and drop float noise (3.2600000001 → 3.26). */
  function roundKg(val) {
    const n = Number(val);
    if (!Number.isFinite(n)) return 0;
    return Math.round(n * 100) / 100;
  }

  /** Format a weight for display: "50", "52.5", "51.25". */
  function formatKg(val) {
    return String(roundKg(val));
  }

  /** Parse "52,5", "52.5" or " 52 " → 52.5. Returns NaN for anything else. */
  function parseDecimal(val) {
    const str = String(val == null ? '' : val).trim().replace(/\s+/g, '').replace(',', '.');
    if (!/^\d+(\.\d+)?$|^\.\d+$/.test(str)) return NaN;
    return parseFloat(str);
  }

  /** True when the exercise already has a session dated today (Europe/Berlin). */
  function isLoggedToday(ex) {
    const today = getTodayUkDate();
    return Array.isArray(ex.sessions) && ex.sessions.some(s => s.date === today);
  }

  /**
   * Progressive overload status.
   * The countdown is based on how many sessions IN A ROW were logged at the
   * current weight. Whenever the weight changes (overload step or manual
   * change), the streak starts again at 1, so the new weight is held for
   * `frequency` workouts before the next increase is suggested.
   */
  function getOverloadStatus(ex) {
    const sessions = Array.isArray(ex.sessions) ? ex.sessions : [];

    const increment = Number(ex.overloadIncrement) > 0
      ? Number(ex.overloadIncrement)
      : Number(state.settings.overloadIncrement) || 2.5;

    const frequency = Number(ex.overloadFrequency) > 0
      ? Math.floor(Number(ex.overloadFrequency))
      : 2;

    if (sessions.length === 0) {
      return { increment, frequency, hasSessions: false, streak: 0, remaining: frequency, shouldIncrease: false, lastWeight: null, suggested: '' };
    }

    const lastWeight = roundKg(sessions[sessions.length - 1].weight);

    let streak = 0;
    for (let i = sessions.length - 1; i >= 0; i--) {
      if (Math.abs(roundKg(sessions[i].weight) - lastWeight) < 0.001) streak++;
      else break;
    }

    const shouldIncrease = streak >= frequency;
    const suggested = roundKg(shouldIncrease ? lastWeight + increment : lastWeight);

    return {
      increment,
      frequency,
      hasSessions: true,
      streak,
      remaining: Math.max(0, frequency - streak),
      shouldIncrease,
      lastWeight,
      suggested
    };
  }

  function getSuggestedWeight(ex) {
    return getOverloadStatus(ex).suggested;
  }

  /* ==========================================================================
     EXERCISE CARD RENDERING
     ========================================================================== */
  function createExerciseCardElement(ex) {
    const card = document.createElement('article');
    card.className = 'exercise-card';
    card.id = `card-${ex.id}`;
    card.dataset.exId = ex.id;

    const sessions = ex.sessions || [];
    const hasSessions = sessions.length > 0;

    const status = getOverloadStatus(ex);
    const increment = status.increment;
    const frequency = status.frequency;

    ex.overloadIncrement = increment;
    ex.overloadFrequency = frequency;

    const suggestedWeight = status.suggested;

    const lastWeight = hasSessions ? formatKg(status.lastWeight) : null;

    // One plain sentence instead of badges
    let statusLineHtml;
    if (!hasSessions) {
      statusLineHtml = `Log your first session to start tracking. Weight goes up by ${formatKg(increment)} kg every ${frequency} workout${frequency !== 1 ? 's' : ''}.`;
    } else if (status.shouldIncrease) {
      statusLineHtml = `Next session: <strong>${formatKg(suggestedWeight)} kg</strong>, up ${formatKg(increment)} kg from last time.`;
    } else {
      statusLineHtml = `Next session: <strong>${formatKg(suggestedWeight)} kg</strong>. Hold for ${status.remaining} more workout${status.remaining !== 1 ? 's' : ''}, then +${formatKg(increment)} kg.`;
    }

    // Compact info shown on the collapsed row
    const doneToday = isLoggedToday(ex);
    if (doneToday) card.classList.add('is-done-today');

    const rowMetaHtml = doneToday
      ? `<span class="exercise-meta exercise-meta-done"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>Today · ${lastWeight} kg</span>`
      : hasSessions
      ? `<span class="exercise-meta">${lastWeight} kg${status.shouldIncrease ? ` <span class="exercise-meta-next">→ ${formatKg(suggestedWeight)}</span>` : ''}</span>`
      : `<span class="exercise-meta exercise-meta-empty">No sessions</span>`;

    const defaultDate = getTodayUkDate();
    const formEntry = sessions.find(s => s.date === defaultDate) || null;
    if (formEntry) {
      statusLineHtml = `<span class="status-done">Logged today: ${formatKg(formEntry.weight)} kg, ${formEntry.sets} × ${formEntry.reps}.</span> Log again to replace it. ` + statusLineHtml;
    }

    let historyItemsHtml = '';
    if (hasSessions) {
      historyItemsHtml = [...sessions].reverse().map(s => `
        <tr>
          <td>${formatUkDate(s.date)}</td>
          <td class="num">${formatKg(s.weight)} kg</td>
          <td class="num">${s.sets} × ${s.reps}</td>
          <td class="cell-action">
            <button type="button" class="btn-delete-entry" data-exercise-id="${ex.id}" data-session-id="${s.id}" title="Delete this entry" aria-label="Delete entry from ${formatUkDate(s.date)}">Delete</button>
          </td>
        </tr>
      `).join('');
    }

    const historySectionHtml = hasSessions ? `
      <section class="history-section">
        <h4 class="section-label">History</h4>
        <table class="history-table">
          <thead><tr><th>Date</th><th class="num">Weight</th><th class="num">Sets × reps</th><th></th></tr></thead>
          <tbody>${historyItemsHtml}</tbody>
        </table>
      </section>
    ` : '';

    const chartSectionHtml = hasSessions ? `
      <section class="chart-container" id="chart-wrap-${ex.id}">
        <h4 class="section-label">Progress</h4>
        <div class="chart-canvas-wrapper">
          <canvas id="chart-canvas-${ex.id}" aria-label="Weight progression chart"></canvas>
        </div>
      </section>
    ` : '';

    const dayOptions = state.workoutDays.map(d =>
      `<option value="${d.id}" ${ex.workoutDayId === d.id ? 'selected' : ''}>${escapeHtml(d.name)}</option>`
    ).join('');

    const dayFieldHtml = state.workoutDays.length > 0 ? `
      <div class="field">
        <label for="day-${ex.id}">Workout day</label>
        <select id="day-${ex.id}" class="form-control exercise-day-select">
          <option value="">Ungrouped</option>
          ${dayOptions}
        </select>
      </div>
    ` : '';

    const headerRightHtml = isRearrangeMode
      ? `<select class="card-day-select" title="Workout day" aria-label="Move ${escapeHtml(ex.name)} to workout day">
           <option value="">Ungrouped</option>
           ${dayOptions}
         </select>`
      : `${rowMetaHtml}
         <svg class="card-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
           <polyline points="6 9 12 15 18 9"/>
         </svg>`;

    const dragHandleHtml = isRearrangeMode
      ? `<button type="button" class="card-drag-handle" style="touch-action:none;-webkit-user-select:none;user-select:none;" title="Drag to reorder within this day" aria-label="Drag to reorder ${escapeHtml(ex.name)}">
           <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
             <circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/>
             <circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/>
             <circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/>
           </svg>
         </button>`
      : '';

    card.innerHTML = `
      <div class="exercise-card-header-row"${isRearrangeMode ? '' : ' role="button" tabindex="0" aria-expanded="false"'}>
        ${dragHandleHtml}
        <h3 class="exercise-title-collapsed">${escapeHtml(ex.name)}</h3>
        ${headerRightHtml}
      </div>

      <div class="exercise-card-body">
        <p class="status-line">${statusLineHtml}</p>

        <form class="session-log-form" data-exercise-id="${ex.id}" autocomplete="off">
          <div class="form-row">
            <div class="form-group">
              <label for="date-${ex.id}">Date</label>
              <input type="date" id="date-${ex.id}" class="form-control input-date" value="${defaultDate}" required />
            </div>
            <div class="form-group">
              <label for="weight-${ex.id}">Weight (kg)</label>
              <div class="weight-input-group">
                <input type="text" id="weight-${ex.id}" class="form-control input-weight" value="${formEntry ? formatKg(formEntry.weight) : suggestedWeight}" placeholder="50" inputmode="decimal" autocomplete="off" required />
                <button type="button" class="btn-scan-ocr" data-exercise-id="${ex.id}" data-exercise-name="${escapeHtml(ex.name)}" title="Read weight from a photo" aria-label="Read weight from a photo">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
                    <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
                    <circle cx="12" cy="13" r="4" />
                  </svg>
                </button>
              </div>
            </div>
            <div class="form-group">
              <label for="sets-${ex.id}">Sets</label>
              <input type="number" id="sets-${ex.id}" class="form-control input-sets" min="1" step="1" value="${formEntry ? formEntry.sets : 3}" inputmode="numeric" required />
            </div>
            <div class="form-group">
              <label for="reps-${ex.id}">Reps</label>
              <input type="number" id="reps-${ex.id}" class="form-control input-reps" min="1" step="1" value="${formEntry ? formEntry.reps : 10}" inputmode="numeric" required />
            </div>
            <button type="submit" class="btn btn-primary btn-log-session">${formEntry ? 'Update today' : 'Log session'}</button>
          </div>
        </form>

        ${chartSectionHtml}
        ${historySectionHtml}

        <details class="exercise-settings">
          <summary>Exercise settings</summary>
          <div class="exercise-overload-settings">
            <div class="field">
              <label for="overload-${ex.id}">Increase by (kg)</label>
              <input type="text" id="overload-${ex.id}" class="form-control exercise-overload-input" value="${formatKg(increment)}" inputmode="decimal" autocomplete="off" />
            </div>
            <div class="field">
              <label for="frequency-${ex.id}">Every … workouts</label>
              <input type="number" id="frequency-${ex.id}" class="form-control exercise-overload-frequency-input" value="${frequency}" min="1" step="1" inputmode="numeric" />
            </div>
            ${dayFieldHtml}
          </div>
          <div class="settings-actions">
            <button type="button" class="btn btn-secondary btn-save-exercise-overload">Save settings</button>
            <button type="button" class="btn-text-danger btn-delete-exercise" data-id="${ex.id}">Delete exercise</button>
          </div>
        </details>
      </div>
    `;

    const overloadInput = card.querySelector('.exercise-overload-input');
    const frequencyInput = card.querySelector('.exercise-overload-frequency-input');
    const daySelect = card.querySelector('.exercise-day-select');
    const saveOverloadBtn = card.querySelector('.btn-save-exercise-overload');

    function saveExerciseOverload() {
      const incrementValue = parseDecimal(overloadInput.value);
      const frequencyValue = parseInt(frequencyInput.value, 10);

      if (isNaN(incrementValue) || incrementValue <= 0) {
        showToast('Please enter a valid overload increment.', 'danger');
        return;
      }
      if (isNaN(frequencyValue) || frequencyValue < 1) {
        showToast('Please enter a valid workout frequency.', 'danger');
        return;
      }

      ex.overloadIncrement = incrementValue;
      ex.overloadFrequency = frequencyValue;
      if (daySelect) {
        ex.workoutDayId = daySelect.value || null;
      }

      saveState();
      renderExerciseCard(ex);
      showToast(`Saved +${incrementValue} kg every ${frequencyValue} workouts for ${ex.name}`, 'success');
    }

    if (saveOverloadBtn && overloadInput && frequencyInput) {
      saveOverloadBtn.addEventListener('click', saveExerciseOverload);
      overloadInput.addEventListener('keydown', e => { if (e.key === 'Enter') saveExerciseOverload(); });
      frequencyInput.addEventListener('keydown', e => { if (e.key === 'Enter') saveExerciseOverload(); });
    }

    bindCardEvents(card, ex);
    return card;
  }

  function renderExerciseCard(ex) {
    const oldCard = document.getElementById(`card-${ex.id}`);
    if (!oldCard) {
      renderExercises();
      return;
    }
    const wasActive = activeCardId === ex.id;
    const newCard = createExerciseCardElement(ex);
    oldCard.replaceWith(newCard);

    if (wasActive) {
      newCard.classList.add('is-expanded');
      const headerRow = newCard.querySelector('.exercise-card-header-row');
      if (headerRow) headerRow.setAttribute('aria-expanded', 'true');
      if (ex.sessions && ex.sessions.length > 0) {
        renderChartForExercise(ex);
      }
    }
  }

  function bindCardEvents(card, ex) {
    const headerRow = card.querySelector('.exercise-card-header-row');

    // Drag to reorder (within the same day) — only in rearrange mode
    if (isRearrangeMode) {
      const handle = card.querySelector('.card-drag-handle');
      if (handle) {
        handle.addEventListener('pointerdown', e => startCardDrag(e, card, ex));
        handle.addEventListener('touchstart', e => e.preventDefault(), { passive: false });
        handle.addEventListener('contextmenu', e => e.preventDefault());
      }
    }

    // Accordion toggle — only in normal (locked) mode
    if (headerRow && !isRearrangeMode) {
      const toggle = function () {
        const cardId = ex.id;
        if (activeCardId === cardId) {
          card.classList.remove('is-expanded');
          headerRow.setAttribute('aria-expanded', 'false');
          activeCardId = null;
        } else {
          if (activeCardId) {
            const prevCard = document.getElementById(`card-${activeCardId}`);
            if (prevCard) {
              prevCard.classList.remove('is-expanded');
              const prevHeader = prevCard.querySelector('.exercise-card-header-row');
              if (prevHeader) prevHeader.setAttribute('aria-expanded', 'false');
            }
          }
          card.classList.add('is-expanded');
          headerRow.setAttribute('aria-expanded', 'true');
          activeCardId = cardId;
          if (ex.sessions && ex.sessions.length > 0 && !activeCharts.has(ex.id)) {
            renderChartForExercise(ex);
          }
        }
      };

      headerRow.addEventListener('click', toggle);
      headerRow.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          toggle();
        }
      });
    }

    // Day-select in rearrange mode — immediately saves and re-renders
    const cardDaySelect = card.querySelector('.card-day-select');
    if (cardDaySelect) {
      cardDaySelect.addEventListener('change', function (e) {
        // Prevent event bubbling from reaching any header-row handler
        e.stopPropagation();
        const newDayId = this.value || null;
        ex.workoutDayId = newDayId;
        saveState();
        const dayName = newDayId
          ? (state.workoutDays.find(d => d.id === newDayId)?.name || 'a day')
          : 'Ungrouped';
        showToast(`Moved "${ex.name}" to ${dayName}`, 'success');
        renderExercises();
      });

      // Prevent clicks on the select from propagating to the header row
      cardDaySelect.addEventListener('click', e => e.stopPropagation());
      cardDaySelect.addEventListener('mousedown', e => e.stopPropagation());
    }

    const form = card.querySelector('.session-log-form');
    if (form) {
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        const date = card.querySelector('.input-date').value;
        const weight = card.querySelector('.input-weight').value;
        const sets = card.querySelector('.input-sets').value;
        const reps = card.querySelector('.input-reps').value;
        logSession(ex.id, date, weight, sets, reps);
      });
    }

    const scanBtn = card.querySelector('.btn-scan-ocr');
    if (scanBtn) {
      scanBtn.addEventListener('click', function () {
        openOcrModal(ex.id, ex.name);
      });
    }

    const deleteBtn = card.querySelector('.btn-delete-exercise');
    if (deleteBtn) {
      deleteBtn.addEventListener('click', function () {
        deleteExercise(ex.id);
      });
    }

    card.querySelectorAll('.btn-delete-entry').forEach(btn => {
      btn.addEventListener('click', function () {
        deleteSession(ex.id, this.dataset.sessionId);
      });
    });
  }

  /* ==========================================================================
     PROGRESS GRAPH (Chart.js via cdnjs pinned)
     ========================================================================== */
  function cssVar(name, fallback) {
    try {
      const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
      return v || fallback;
    } catch (e) {
      return fallback;
    }
  }

  function renderChartForExercise(ex) {
    const canvas = document.getElementById(`chart-canvas-${ex.id}`);
    if (!canvas || typeof Chart === 'undefined') return;

    const sessions = ex.sessions || [];
    if (sessions.length === 0) return;

    if (activeCharts.has(ex.id)) {
      try { activeCharts.get(ex.id).destroy(); } catch (e) {}
      activeCharts.delete(ex.id);
    }

    const status = getOverloadStatus(ex);

    const labels = sessions.map(s => formatUkDate(s.date));
    const actualWeights = sessions.map(s => roundKg(s.weight));
    const projectedWeights = new Array(actualWeights.length).fill(null);

    projectedWeights[projectedWeights.length - 1] = status.lastWeight;
    labels.push(status.shouldIncrease ? 'Next' : 'Hold');
    actualWeights.push(null);
    projectedWeights.push(status.suggested);

    const accent = cssVar('--accent', '#557A95');
    const muted = cssVar('--taupe', '#B1A296');
    const textSecondary = cssVar('--text-2', '#a3abb4');
    const grid = cssVar('--border', '#2a2f35');
    const surface = cssVar('--bg', '#FAF9F7');
    const fontFamily = cssVar('--font', 'system-ui, sans-serif');

    const newChart = new Chart(canvas.getContext('2d'), {
      type: 'line',
      data: {
        labels,
        datasets: [
          {
            label: 'Logged weight',
            data: actualWeights,
            borderColor: accent,
            backgroundColor: accent,
            borderWidth: 2,
            pointRadius: 3,
            pointHoverRadius: 5,
            tension: 0,
            fill: false
          },
          {
            label: 'Next target',
            data: projectedWeights,
            borderColor: muted,
            backgroundColor: muted,
            borderWidth: 1.5,
            borderDash: [4, 4],
            pointRadius: 3,
            pointHoverRadius: 5,
            fill: false
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: {
            display: false,
            position: 'top',
            align: 'start',
            labels: {
              boxWidth: 10,
              boxHeight: 2,
              color: textSecondary,
              font: { family: fontFamily, size: 11 }
            }
          },
          tooltip: {
            backgroundColor: surface,
            titleColor: cssVar('--text', '#2F2E33'),
            bodyColor: textSecondary,
            borderColor: grid,
            borderWidth: 1,
            cornerRadius: 2,
            padding: 8,
            displayColors: false,
            callbacks: {
              label: function (context) {
                if (context.parsed.y === null || context.parsed.y === undefined) return '';
                return `${context.dataset.label}: ${formatKg(context.parsed.y)} kg`;
              }
            }
          }
        },
        scales: {
          x: {
            grid: { display: false },
            border: { color: grid },
            ticks: { color: textSecondary, font: { family: fontFamily, size: 11 } }
          },
          y: {
            grid: { color: grid },
            border: { display: false },
            ticks: {
              color: textSecondary,
              font: { family: fontFamily, size: 11 },
              maxTicksLimit: 6,
              callback: val => `${formatKg(val)} kg`
            }
          }
        }
      }
    });

    activeCharts.set(ex.id, newChart);
  }

  /* ==========================================================================
     PHOTO WEIGHT DETECTION (OCR via Tesseract.js pinned from cdnjs)
     ========================================================================== */
  function openOcrModal(exerciseId, exerciseName) {
    activeOcrExerciseId = exerciseId;
    const modal = document.getElementById('ocrModal');
    const targetNameElem = document.getElementById('ocrTargetExerciseName');
    const confirmedInput = document.getElementById('ocrConfirmedWeightInput');
    const previewContainer = document.getElementById('ocrPreviewContainer');
    const dropzonePrompt = document.getElementById('ocrDropzonePrompt');
    const statusArea = document.getElementById('ocrStatusArea');
    const resultsArea = document.getElementById('ocrResultsArea');
    const detectedPills = document.getElementById('ocrDetectedPills');

    if (targetNameElem) targetNameElem.textContent = exerciseName;
    if (confirmedInput) confirmedInput.value = '';
    if (previewContainer) previewContainer.style.display = 'none';
    if (dropzonePrompt) dropzonePrompt.style.display = 'block';
    if (statusArea) statusArea.style.display = 'none';
    if (resultsArea) resultsArea.style.display = 'none';
    if (detectedPills) detectedPills.innerHTML = '';

    if (modal) modal.classList.add('active');
  }

  function closeOcrModal() {
    const modal = document.getElementById('ocrModal');
    if (modal) modal.classList.remove('active');
    activeOcrExerciseId = null;
  }

  async function processOcrImage(file) {
    if (!file) return;

    const previewContainer = document.getElementById('ocrPreviewContainer');
    const previewImage = document.getElementById('ocrPreviewImage');
    const dropzonePrompt = document.getElementById('ocrDropzonePrompt');
    const statusArea = document.getElementById('ocrStatusArea');
    const statusText = document.getElementById('ocrStatusText');
    const resultsArea = document.getElementById('ocrResultsArea');
    const detectedPills = document.getElementById('ocrDetectedPills');
    const confirmedInput = document.getElementById('ocrConfirmedWeightInput');

    const reader = new FileReader();
    reader.onload = async function (e) {
      if (previewImage) previewImage.src = e.target.result;
      if (previewContainer) previewContainer.style.display = 'block';
      if (dropzonePrompt) dropzonePrompt.style.display = 'none';
      if (statusArea) statusArea.style.display = 'flex';
      if (statusText) statusText.textContent = 'Scanning weight plate with Tesseract OCR...';

      try {
        if (typeof Tesseract === 'undefined') {
          throw new Error('Tesseract.js library not loaded');
        }

        const worker = await Tesseract.createWorker('eng');
        const ret = await worker.recognize(e.target.result);
        await worker.terminate();

        const fullText = ret.data.text || '';
        statusArea.style.display = 'none';

        const numbersFound = parseWeightsFromText(fullText);

        if (numbersFound.length > 0) {
          resultsArea.style.display = 'block';
          detectedPills.innerHTML = '';
          confirmedInput.value = numbersFound[0];

          numbersFound.forEach((num, idx) => {
            const pill = document.createElement('button');
            pill.type = 'button';
            pill.className = `ocr-pill ${idx === 0 ? 'active' : ''}`;
            pill.textContent = `${num} kg`;
            pill.addEventListener('click', () => {
              confirmedInput.value = num;
              detectedPills.querySelectorAll('.ocr-pill').forEach(p => p.classList.remove('active'));
              pill.classList.add('active');
            });
            detectedPills.appendChild(pill);
          });

          showToast(`Detected ${numbersFound[0]} kg from photo`, 'success');
        } else {
          resultsArea.style.display = 'block';
          detectedPills.innerHTML = '<span style="color: var(--text-muted); font-size: 0.85rem;">No clear numbers found. You can type the weight below manually.</span>';
        }
      } catch (err) {
        console.error('OCR Error:', err);
        if (statusArea) statusArea.style.display = 'none';
        showToast('Could not read weight from image. Please enter manually.', 'danger');
      }
    };
    reader.readAsDataURL(file);
  }

  function parseWeightsFromText(text) {
    const candidates = [];
    const regex = /(?:\b|\s|^)([0-9]{1,3}(?:[.,][0-9]{1,2})?)(?:\s*(?:kg|kgs|kilos|lbs))?(?:\b|\s|$)/gi;
    let match;
    while ((match = regex.exec(text)) !== null) {
      const valStr = match[1].replace(',', '.');
      const val = parseFloat(valStr);
      if (!isNaN(val) && val >= 1 && val <= 500) {
        if (!candidates.includes(val)) candidates.push(val);
      }
    }
    return candidates;
  }

  function applyOcrWeight() {
    const confirmedInput = document.getElementById('ocrConfirmedWeightInput');
    const val = parseDecimal(confirmedInput.value);

    if (isNaN(val) || val <= 0) {
      showToast('Please enter or select a valid weight', 'danger');
      return;
    }

    if (!activeOcrExerciseId) {
      closeOcrModal();
      return;
    }

    const targetCard = document.getElementById(`card-${activeOcrExerciseId}`);
    if (targetCard) {
      const weightInput = targetCard.querySelector('.input-weight');
      if (weightInput) {
        weightInput.value = val;
        weightInput.focus();
        showToast(`Applied ${val} kg to exercise`, 'success');
      }
    }

    closeOcrModal();
  }

  /* ==========================================================================
     SETTINGS PANEL & JSON PERSISTENCE
     ========================================================================== */
  function openSettingsModal() {
    const modal = document.getElementById('settingsModal');
    const stepInput = document.getElementById('settingsOverloadInput');
    if (stepInput) stepInput.value = state.settings.overloadIncrement;
    renderWorkoutDaysList();
    if (modal) modal.classList.add('active');
  }

  function closeSettingsModal() {
    const modal = document.getElementById('settingsModal');
    if (modal) modal.classList.remove('active');
  }

  // Settings now contains backup/restore and reset actions only.
  // Per-exercise progression settings remain inside each exercise card.

  function resetAllData() {
    const confirmed = window.confirm(
      'Are you sure you want to RESET ALL DATA? All exercises, weights, and session histories will be permanently deleted.'
    );
    if (!confirmed) return;

    activeCharts.forEach(c => c.destroy());
    activeCharts.clear();
    activeCardId = null;
    activeFilterDayId = null;
    isRearrangeMode = false;

    state.exercises = [];
    state.workoutDays = [];
    state.settings.overloadIncrement = 2.5;

    try { localStorage.removeItem(STORAGE_KEY); } catch (e) {}

    saveState();
    updateSummaryBar();
    renderFolderSidebar();
    renderExercises();
    closeSettingsModal();
    showToast('All gym data reset to clean slate', 'info');
  }

  function exportJsonBackup() {
    try {
      const dataStr = JSON.stringify(state, null, 2);
      const blob = new Blob([dataStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const today = getTodayUkDate();
      a.href = url;
      a.download = `loadr-backup-${today}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showToast('Downloaded JSON backup', 'success');
    } catch (err) {
      console.error('Export error:', err);
      showToast('Failed to export JSON backup', 'danger');
    }
  }

  function importJsonBackup(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = function (e) {
      try {
        const parsed = JSON.parse(e.target.result);
        if (!parsed || typeof parsed !== 'object') throw new Error('Invalid JSON format');

        const confirmed = window.confirm(
          'Restore data from this JSON file? This will replace your current exercises and history.'
        );
        if (!confirmed) return;

        activeCharts.forEach(c => c.destroy());
        activeCharts.clear();
        activeCardId = null;

        if (parsed.settings) {
          state.settings = {
            overloadIncrement: parseFloat(parsed.settings.overloadIncrement) || 2.5,
            timezone: 'Europe/Berlin'
          };
        }
        if (Array.isArray(parsed.workoutDays)) {
          state.workoutDays = parsed.workoutDays;
        }
        if (Array.isArray(parsed.exercises)) {
          state.exercises = parsed.exercises;
        }

        saveState();
        updateSummaryBar();
        activeFilterDayId = null;
        renderFolderSidebar();
        renderExercises();
        closeSettingsModal();
        showToast('Gym data restored successfully from JSON', 'success');
      } catch (err) {
        console.error('Import error:', err);
        showToast('Invalid backup file. Restoration failed.', 'danger');
      }
    };
    reader.readAsText(file);
  }

  function escapeHtml(str) {
    if (!str) return '';
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  /* ==========================================================================
     INITIALISATION
     ========================================================================== */
  function initApp() {
    loadState();
    startUkClock();

    const addForm = document.getElementById('addExerciseForm');
    const addInput = document.getElementById('newExerciseInput');

    if (addForm) {
      addForm.addEventListener('submit', function (e) {
        e.preventDefault();
        if (addInput) {
          addExercise(addInput.value);
          addInput.value = '';
          addInput.focus();
        }
      });
    }

    const filterInput = document.getElementById('searchExercisesInput');
    if (filterInput) {
      filterInput.addEventListener('input', function () {
        renderExercises();
      });
    }

    const openSettingsBtn = document.getElementById('openSettingsBtn');
    const closeSettingsBtn = document.getElementById('closeSettingsModalBtn');
    const resetDataBtn = document.getElementById('resetDataBtn');
    const exportJsonBtn = document.getElementById('exportJsonBtn');
    const importFileInput = document.getElementById('importJsonFileInput');
    const triggerImportBtn = document.getElementById('triggerImportBtn');

    if (openSettingsBtn) openSettingsBtn.addEventListener('click', openSettingsModal);
    if (closeSettingsBtn) closeSettingsBtn.addEventListener('click', closeSettingsModal);
    if (resetDataBtn) resetDataBtn.addEventListener('click', resetAllData);
    if (exportJsonBtn) exportJsonBtn.addEventListener('click', exportJsonBackup);

    if (triggerImportBtn && importFileInput) {
      triggerImportBtn.addEventListener('click', () => importFileInput.click());
      importFileInput.addEventListener('change', e => {
        if (e.target.files && e.target.files[0]) importJsonBackup(e.target.files[0]);
      });
    }

    const addDayBtn = document.getElementById('addWorkoutDayBtn');
    const addDayInput = document.getElementById('newWorkoutDayInput');
    if (addDayBtn && addDayInput) {
      addDayBtn.addEventListener('click', () => {
        addWorkoutDay(addDayInput.value);
        addDayInput.value = '';
      });
      addDayInput.addEventListener('keydown', e => {
        if (e.key === 'Enter') {
          e.preventDefault();
          addWorkoutDay(addDayInput.value);
          addDayInput.value = '';
        }
      });
    }

    // Quick "Add Workout Day" button in the main toolbar
    const addDayQuickBtn = document.getElementById('addWorkoutDayQuickBtn');
    if (addDayQuickBtn) {
      addDayQuickBtn.addEventListener('click', () => {
        const name = window.prompt(
          'Enter a name for the new workout day:\n(e.g. Push, Pull, Legs, Upper Body, Monday…)'
        );
        if (name && name.trim()) {
          addWorkoutDay(name.trim());
        }
      });
    }

    // Rearrange / Finish buttons
    const rearrangeBtn      = document.getElementById('rearrangeBtn');
    const finishRearrangeBtn = document.getElementById('finishRearrangeBtn');
    if (rearrangeBtn)       rearrangeBtn.addEventListener('click', enterRearrangeMode);
    if (finishRearrangeBtn) finishRearrangeBtn.addEventListener('click', exitRearrangeMode);

    const closeOcrBtn = document.getElementById('closeOcrModalBtn');
    const cancelOcrBtn = document.getElementById('cancelOcrBtn');
    const applyOcrBtn = document.getElementById('applyOcrWeightBtn');
    const ocrFileInput = document.getElementById('ocrFileInput');
    const ocrDropzone = document.getElementById('ocrDropzone');
    const ocrWeightMinus = document.getElementById('ocrWeightMinus');
    const ocrWeightPlus = document.getElementById('ocrWeightPlus');
    const ocrConfirmedInput = document.getElementById('ocrConfirmedWeightInput');
    const ocrRetakeBtn = document.getElementById('ocrRetakeBtn');

    if (closeOcrBtn) closeOcrBtn.addEventListener('click', closeOcrModal);
    if (cancelOcrBtn) cancelOcrBtn.addEventListener('click', closeOcrModal);
    if (applyOcrBtn) applyOcrBtn.addEventListener('click', applyOcrWeight);

    if (ocrRetakeBtn) {
      ocrRetakeBtn.addEventListener('click', () => {
        document.getElementById('ocrPreviewContainer').style.display = 'none';
        document.getElementById('ocrDropzonePrompt').style.display = 'block';
        document.getElementById('ocrResultsArea').style.display = 'none';
        if (ocrFileInput) ocrFileInput.value = '';
      });
    }

    if (ocrWeightMinus && ocrConfirmedInput) {
      ocrWeightMinus.addEventListener('click', () => {
        let val = parseDecimal(ocrConfirmedInput.value) || 0;
        ocrConfirmedInput.value = formatKg(Math.max(0, val - 2.5));
      });
    }
    if (ocrWeightPlus && ocrConfirmedInput) {
      ocrWeightPlus.addEventListener('click', () => {
        let val = parseDecimal(ocrConfirmedInput.value) || 0;
        ocrConfirmedInput.value = formatKg(val + 2.5);
      });
    }

    if (ocrFileInput) {
      ocrFileInput.addEventListener('change', e => {
        if (e.target.files && e.target.files[0]) processOcrImage(e.target.files[0]);
      });
    }

    if (ocrDropzone) {
      ocrDropzone.addEventListener('dragover', e => {
        e.preventDefault();
        ocrDropzone.style.borderColor = 'var(--accent-primary)';
      });
      ocrDropzone.addEventListener('dragleave', () => {
        ocrDropzone.style.borderColor = '';
      });
      ocrDropzone.addEventListener('drop', e => {
        e.preventDefault();
        ocrDropzone.style.borderColor = '';
        if (e.dataTransfer.files && e.dataTransfer.files[0]) {
          processOcrImage(e.dataTransfer.files[0]);
        }
      });
    }

    document.querySelectorAll('.modal-backdrop').forEach(modal => {
      modal.addEventListener('click', e => {
        if (e.target === modal) modal.classList.remove('active');
      });
    });

    updateSummaryBar();
    renderFolderSidebar();
    renderExercises();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initApp);
  } else {
    initApp();
  }
})();
