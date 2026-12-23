import './device-notice.css';

const DISMISSED_KEY = 'orcs-vs-fairies/touch-notice';

/** True for phones and tablets with no mouse or trackpad attached. */
export function isTouchOnly(view: Window): boolean {
  if (typeof view.matchMedia !== 'function') return false;
  return view.matchMedia('(any-pointer: coarse)').matches && !view.matchMedia('(any-pointer: fine)').matches;
}

/** Tells a touch visitor plainly that battles need a mouse and keyboard. They may still look around. */
export function mountDeviceNotice(root: HTMLElement, view: Window = window) {
  let dismissed = false;
  try { dismissed = view.sessionStorage.getItem(DISMISSED_KEY) === '1'; } catch { /* Shown once per page load instead. */ }
  if (dismissed || !isTouchOnly(view)) return null;
  const dialog = document.createElement('dialog');
  dialog.className = 'device-notice'; dialog.setAttribute('aria-labelledby', 'device-notice-title');
  dialog.innerHTML = `
    <div class="device-notice-art" aria-hidden="true"><img src="/assets/portrait-orcs.webp" alt="" /><img src="/assets/portrait-fairies.webp" alt="" /></div>
    <h2 id="device-notice-title">This battle needs a mouse and keyboard</h2>
    <p>Orcs vs Fairies is a real-time strategy game. You command an army by dragging, right-clicking and using shortcuts, so it can't be played well by touch.</p>
    <p>Open this page on a computer with a screen of at least 1280&nbsp;×&nbsp;720. It is free and runs in the browser.</p>
    <div class="device-notice-actions"><button type="button" class="primary" data-device-share>Send the link to yourself</button><button type="button" class="small-button" data-device-continue>Look around anyway</button></div>
    <p class="device-notice-status" role="status"></p>`;
  const status = dialog.querySelector<HTMLElement>('.device-notice-status')!;
  const link = view.location.origin + view.location.pathname;
  dialog.querySelector<HTMLButtonElement>('[data-device-share]')!.onclick = async () => {
    try {
      if (typeof view.navigator.share === 'function') { await view.navigator.share({ title: 'Orcs vs Fairies', url: link }); return; }
      await view.navigator.clipboard.writeText(link); status.textContent = 'Link copied.';
    } catch (error) {
      if ((error as Error)?.name !== 'AbortError') status.textContent = `Copy this address: ${link}`;
    }
  };
  dialog.querySelector<HTMLButtonElement>('[data-device-continue]')!.onclick = () => dialog.close();
  dialog.addEventListener('close', () => { try { view.sessionStorage.setItem(DISMISSED_KEY, '1'); } catch { /* Shown again next time. */ } dialog.remove(); });
  root.append(dialog); dialog.showModal();
  return dialog;
}
