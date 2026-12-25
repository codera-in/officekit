// Opens a tool the way a person does in the new look: Tools shows one group at a time, so each group is looked through
// until the tool's tile shows. A name that only search lists (it opens another tool's page) is opened as a search
// result opens it, with a [data-tool] press.
export async function goTool(page, id) {
  await page.locator('.tbar [data-nav="tools"]').click();
  const groups = page.locator('#nav [data-cat]');
  await groups.first().waitFor();
  for (const cat of await groups.evaluateAll(all => all.map(b => b.dataset.cat))) {
    await page.locator(`#nav [data-cat="${cat}"]`).click();
    const tile = page.locator(`#v-tools .tl[data-tool="${id}"]`).first();
    if (await tile.count()) return tile.click();
  }
  await page.evaluate(tool => {
    const b = Object.assign(document.createElement('button'), { hidden: true });
    b.dataset.tool = tool; document.querySelector('#win').append(b); b.click(); b.remove();
  }, id);
}

// One group's page under Tools, by its name in the side list.
export async function goGroup(page, cat) {
  await page.locator('.tbar [data-nav="tools"]').click();
  await page.locator(`#nav [data-cat="${cat}"]`).click();
}

// Where the window says what the licence is: Settings › General. Its "License details" link opens the details.
export async function licenceRow(page) {
  await page.locator('.tbar [data-nav="settings"]').click();
  const row = page.locator('#v-settings .srow', { has: page.locator('[data-act="licence"]') });
  await row.waitFor();
  return row;
}

// Saved results and recent tools open from Activity.
export async function goHistory(page) {
  await page.locator('.tbar [data-nav="activity"]').click();
  await page.locator('#v-activity [data-nav="history"]').click();
}
