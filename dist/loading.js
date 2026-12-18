// Track foreground operations only. Live polling and cache revalidation deliberately
// do not call this helper; they keep the existing local status behaviour.
let pending = 0;
function render() {
  const indicator = document.querySelector('#request-loading');
  if (indicator) indicator.hidden = pending === 0;
}

export async function trackLoading(task) {
  pending++;
  render();
  try {
    return await task;
  } finally {
    pending--;
    render();
  }
}
