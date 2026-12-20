// Escapes text for use inside HTML. Use it for anything from the data files before it goes into innerHTML:
// building, street and place names come from OpenStreetMap, which anyone can edit.
export const esc = s => String(s).replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
