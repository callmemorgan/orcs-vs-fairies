/** Shared steps for browser checks that reach controls the interface keeps folded away. */

/** In a match, destinations such as Online and Tournaments sit behind "More tools". On the start screen they are already visible. */
export async function revealTools(page) {
  const more = page.locator('.session-toolbar .tool-more');
  if (await more.isVisible() && await more.getAttribute('aria-expanded') === 'false') await more.click();
}

/** Difficulty, team setup and mods live in the start screen's collapsed section. */
export async function openAdvancedOptions(page) {
  const section = page.locator('details.menu-advanced');
  if (await section.count() && await section.getAttribute('open') === null) await section.locator(':scope > summary').click();
}
