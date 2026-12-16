function dropTarget(card, x, y) {
  const lane = document.elementFromPoint(x, y)?.closest('.task-lane');
  if (!lane) return null;
  // At the centre of a neighbour, swap in the direction of the drag.
  let threshold = lane === card.parentElement ? 0.6 : 0.5;
  for (const other of lane.querySelectorAll('.task')) {
    if (other === card) {
      threshold = 0.4;
      continue;
    }
    const rect = other.getBoundingClientRect();
    if (y < rect.top + rect.height * threshold) return { lane, before: other };
  }
  return { lane, before: null };
}

export function enableTaskDrag(board, move) {
  let busy = false;
  async function place(card, lane, before) {
    if (busy || (lane === card.parentElement && before === card.nextElementSibling)) return;
    busy = true;
    try {
      await move(card.dataset.task, lane.classList.contains('finished'), before?.dataset.task ?? null);
    } finally {
      busy = false;
    }
  }

  board.addEventListener('keydown', event => {
    if (!event.altKey || !event.target.matches('.task-open')) return;
    const card = event.target.closest('.task');
    const up = event.key === 'ArrowUp';
    if (!up && event.key !== 'ArrowDown') return;
    event.preventDefault();
    const neighbour = up ? card.previousElementSibling : card.nextElementSibling;
    if (neighbour?.matches('.task')) {
      place(card, card.parentElement, up ? neighbour : neighbour.nextElementSibling);
    }
  });

  board.addEventListener('pointerdown', start => {
    const card = start.target.closest('.task');
    if (!card || busy || !start.isPrimary || start.button !== 0 || start.target.matches('input')) return;
    if (start.pointerType !== 'mouse' && !start.target.closest('.task-grip')) return;

    const listeners = new AbortController();
    const options = { signal: listeners.signal };
    let preview, marker, frame, x, y;
    function clearMarker() {
      marker?.classList.remove('drop-before', 'drop-after');
      marker = null;
    }
    function cancel() {
      listeners.abort();
      cancelAnimationFrame(frame);
      clearMarker();
      preview?.remove();
      card.classList.remove('dragging');
      board.classList.remove('moving');
    }
    function update() {
      if (!board.contains(card) || !board.isConnected) return cancel();
      const top = document.querySelector('.masthead').getBoundingClientRect().bottom;
      const speed = y < top + 44 ? -12 : y > innerHeight - 44 ? 12 : 0;
      if (speed) window.scrollBy(0, speed);
      preview.style.left = Math.max(8, Math.min(x - 24, innerWidth - preview.offsetWidth - 8)) + 'px';
      preview.style.top = Math.max(8, y - 54) + 'px';
      clearMarker();
      const target = dropTarget(card, x, y);
      if (target) {
        marker = target.before || target.lane.lastElementChild;
        marker.classList.add(target.before ? 'drop-before' : 'drop-after');
      }
      if (speed) frame = requestAnimationFrame(update);
    }
    window.addEventListener('pointermove', event => {
      if (event.pointerId !== start.pointerId) return;
      x = event.clientX;
      y = event.clientY;
      if (!preview) {
        if (Math.hypot(x - start.clientX, y - start.clientY) < 6) return;
        if (!board.contains(card) || !board.isConnected) return cancel();
        // Capture only after the threshold so ordinary clicks still open the task.
        board.setPointerCapture(start.pointerId);
        preview = document.createElement('div');
        preview.className = 'task-preview';
        preview.textContent = card.querySelector('strong').textContent;
        preview.setAttribute('aria-hidden', 'true');
        board.append(preview);
        board.classList.add('moving');
        card.classList.add('dragging');
      }
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    }, options);
    window.addEventListener('pointerup', event => {
      if (event.pointerId !== start.pointerId) return;
      cancel();
      if (!preview || !board.isConnected || !board.contains(card)) return;
      const target = dropTarget(card, event.clientX, event.clientY);
      if (target) place(card, target.lane, target.before);
    }, options);
    window.addEventListener('pointercancel', event => {
      if (event.pointerId === start.pointerId) cancel();
    }, options);
    window.addEventListener('keydown', event => {
      if (event.key === 'Escape') cancel();
    }, options);
    window.addEventListener('blur', cancel, options);
  });
}
