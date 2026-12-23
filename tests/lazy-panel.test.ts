// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { mountLazyPanel } from '../src/ui/LazyPanel';

afterEach(() => document.body.replaceChildren());

function harness(mount?: (toolbar: HTMLElement) => Promise<unknown>) {
  const toolbar = document.createElement('div'), opened: string[] = [], onError = vi.fn(), update = vi.fn();
  document.body.append(toolbar);
  const mountPanel = vi.fn(mount ?? (async (holder: HTMLElement) => {
    for (const label of ['Editor', 'Community']) {
      const button = document.createElement('button');
      button.textContent = label;
      button.dataset.real = '';
      button.onclick = () => opened.push(label);
      holder.append(button);
    }
    return { update };
  }));
  const lazy = mountLazyPanel({ toolbar, mount: mountPanel, onError, launchers: [{ label: 'Editor', className: 'entry' }, { label: 'Community' }] });
  const after = document.createElement('button');
  after.textContent = 'Later';
  toolbar.append(after);
  return { toolbar, opened, onError, update, mountPanel, lazy, labels: () => Array.from(toolbar.children, child => child.textContent) };
}
const flush = () => new Promise(resolve => setTimeout(resolve));

it('loads once on first use, keeps the toolbar order and opens the chosen panel', async () => {
  const h = harness();
  expect(h.mountPanel).not.toHaveBeenCalled();
  const community = h.toolbar.children[1] as HTMLButtonElement;
  community.focus();
  community.click();
  await flush();
  expect(h.opened).toEqual(['Community']);
  expect(h.labels()).toEqual(['Editor', 'Community', 'Later']);
  expect(h.toolbar.querySelectorAll('[data-real]')).toHaveLength(2);
  expect((document.activeElement as HTMLElement).textContent).toBe('Community');
  await h.lazy.open(0);
  expect(h.opened).toEqual(['Community', 'Editor']);
  expect(h.mountPanel).toHaveBeenCalledOnce();
});

it('honours the blocked state before and after loading', async () => {
  const h = harness();
  h.lazy.update({ blocked: true });
  expect((h.toolbar.children[0] as HTMLButtonElement).disabled).toBe(true);
  h.lazy.update({ blocked: false });
  const opening = h.lazy.open(0);
  h.lazy.update({ blocked: true });
  await opening;
  expect(h.opened).toEqual([]);
  h.lazy.update({ blocked: true });
  expect(h.update).toHaveBeenLastCalledWith({ blocked: true });
});

it('reports a failed download and lets the player try again', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const h = harness(async () => { throw new Error('offline'); });
  await h.lazy.open(0);
  await h.lazy.open(0);
  expect(h.onError).toHaveBeenCalledTimes(2);
  expect(h.mountPanel).toHaveBeenCalledTimes(2);
  expect(h.labels()).toEqual(['Editor', 'Community', 'Later']);
  log.mockRestore();
});

it('opens only the last panel chosen while several are still downloading', async () => {
  const arrivals: (() => void)[] = [], opened: string[] = [];
  const slowPanel = (label: string) => harness(async holder => {
    await new Promise<void>(resolve => arrivals.push(resolve));
    for (let index = 0; index < 2; index++) {
      const button = document.createElement('button');
      button.onclick = () => opened.push(label);
      holder.append(button);
    }
  });
  const first = slowPanel('first'), second = slowPanel('second');
  const opening = [first.lazy.open(0), second.lazy.open(0)];
  arrivals.reverse().forEach(arrive => arrive());
  await Promise.all(opening);
  expect(opened).toEqual(['second']);
});
