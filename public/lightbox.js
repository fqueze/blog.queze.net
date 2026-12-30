// Clicking an image reduced to fit the column shows it at full size (within
// the window); Escape or a click outside the image closes it.
// The listeners are on the document, and the size is checked when it's used:
// the dev server's live reload replaces the page's elements and attributes.
const zoomable = target => {
  const img = target.closest?.('.post-content img');
  return img && !img.closest('a') && img.naturalWidth > img.clientWidth ? img : null;
};

document.addEventListener('mouseover', e => {
  if (e.target.matches?.('.post-content img'))
    e.target.classList.toggle('zoomable', !!zoomable(e.target));
});

document.addEventListener('click', e => {
  const img = zoomable(e.target);
  if (!img)
    return;
  const dialog = document.createElement('dialog');
  dialog.className = 'lightbox';
  const full = document.createElement('img');
  full.src = img.currentSrc || img.src;
  full.alt = img.alt;
  dialog.append(full);
  dialog.addEventListener('click', e => { if (e.target == dialog) dialog.close(); });
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
});
