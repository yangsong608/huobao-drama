async (page) => {
  const evidence = '/Volumes/软件目录/comfyui/工具/huobao-drama/docs/audits/2026-11-23-short-drama-review/evidence/t08-1'
  const results = []
  const consoleErrors = []
  const failedResponses = []
  const onConsole = message => { if (message.type() === 'error') consoleErrors.push(message.text()) }
  const onResponse = response => { if (response.status() >= 400) failedResponses.push({ url: response.url(), status: response.status() }) }
  page.on('console', onConsole)
  page.on('response', onResponse)
  function check(condition, message) { if (!condition) throw new Error(message) }
  try {
    for (const viewport of [{ width: 1440, height: 1000 }, { width: 1024, height: 900 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(viewport)
      await page.goto('http://127.0.0.1:5793/drama/1/episode/1/edit')
      const group = page.getByRole('radiogroup', { name: '预览倍速', exact: true })
      await group.waitFor()
      await page.waitForFunction(() => document.querySelector('.ed-preview video')?.readyState >= 2)
      const states = []
      async function state(expected, action) {
        await page.waitForFunction(rate => {
          const selected = document.querySelectorAll('.ed-transport-speed input:checked')
          return selected.length === 1 && Number(selected[0].value) === rate
            && document.querySelector('.ed-preview video').playbackRate === rate
        }, expected)
        const value = await group.evaluate(element => {
          const selected = element.querySelector('input:checked')
          const focused = document.activeElement === selected
          const style = getComputedStyle(selected.nextElementSibling)
          return { selected: Number(selected.value), checkedCount: element.querySelectorAll('input:checked').length,
            focused, focusVisible: selected.matches(':focus-visible'), outlineStyle: style.outlineStyle,
            outlineWidth: style.outlineWidth, outlineColor: style.outlineColor }
        })
        states.push({ action, ...value })
      }
      await state(1, 'initial')
      const initialAccessibility = await group.ariaSnapshot()
      check((initialAccessibility.match(/\[checked\]/g) || []).length === 1 && initialAccessibility.includes('radio "1×" [checked]'), 'Initial accessibility selection did not match 1×')
      // Enter once at the checked item; Tab skips the rest of the radio group.
      await page.locator('.ed-transport-btn').nth(2).focus()
      await page.keyboard.press('Tab')
      check(await group.getByRole('radio', { name: '1×', exact: true }).evaluate(element => element === document.activeElement), 'Tab did not enter at 1×')
      await page.keyboard.press('Tab')
      check(await page.locator('.ed-scrub').evaluate(element => element === document.activeElement), 'Tab did not leave for scrubber')
      await page.keyboard.press('Shift+Tab')
      await state(1, 'Tab/Shift+Tab')
      check(states.at(-1).focused && states.at(-1).focusVisible && states.at(-1).outlineWidth === '2px', 'Keyboard focus is not visible')
      const clockBefore = await page.locator('.ed-clock b').innerText()
      for (const [key, expected] of [['ArrowRight', 1.5], ['ArrowDown', 2], ['ArrowRight', 0.5], ['ArrowLeft', 2], ['ArrowUp', 1.5], ['ArrowLeft', 1]]) {
        await page.keyboard.press(key)
        await state(expected, key)
        check(states.at(-1).focused, `${key} did not move focus with selection`)
      }
      await page.keyboard.press('Space')
      await state(1, 'Space')
      check(await page.locator('.ed-clock b').innerText() === clockBefore, 'Radio keys moved the timeline')
      check(await page.locator('.ed-preview video').first().evaluate(video => video.paused), 'Space on radio toggled playback')
      const playback = []
      for (const rate of [0.5, 2]) {
        await group.getByRole('radio', { name: `${rate}×`, exact: true }).check()
        await state(rate, `click ${rate}×`)
        await page.locator('.ed-transport-btn').first().click()
        await page.waitForFunction(() => !document.querySelector('.ed-preview video').paused)
        const before = await page.locator('.ed-preview video').first().evaluate(video => ({ time: video.currentTime, wall: performance.now() }))
        // A timed sample is necessary here to measure real media progress.
        await page.waitForTimeout(400)
        const after = await page.locator('.ed-preview video').first().evaluate(video => ({ time: video.currentTime, wall: performance.now(), rate: video.playbackRate }))
        await page.locator('.ed-transport-btn').first().click()
        const measured = (after.time - before.time) / ((after.wall - before.wall) / 1000)
        check(Math.abs(measured - rate) < 0.25, `Media progress ${measured} did not match ${rate}×`)
        playback.push({ rate, measured, advancedSeconds: after.time - before.time })
      }
      await group.getByRole('radio', { name: '2×', exact: true }).focus()
      await page.keyboard.press('Tab')
      await page.keyboard.press('Shift+Tab')
      await state(2, 'final keyboard focus')
      const bounds = await group.boundingBox()
      const dimensions = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth }))
      check(dimensions.document === dimensions.viewport, 'Page overflowed horizontally')
      check(bounds.x >= 0 && bounds.x + bounds.width <= viewport.width && bounds.y >= 0 && bounds.y + bounds.height <= viewport.height, 'Speed control is outside the viewport')
      const accessibility = await group.ariaSnapshot()
      check((accessibility.match(/\[checked\]/g) || []).length === 1, 'Accessibility tree did not expose exactly one checked radio')
      await page.screenshot({ path: `${evidence}/speed-${viewport.width}.png`, fullPage: true })
      let visibleMenu = null
      if (viewport.width === 1440) {
        await page.getByRole('button', { name: '字幕 ▾', exact: true }).click()
        await page.getByRole('menu').waitFor()
        const first = await page.locator('.context-menu .item.active').innerText()
        await page.keyboard.press('ArrowDown')
        const second = await page.locator('.context-menu .item.active').innerText()
        check(first !== second, 'Visible menu ArrowDown stopped working')
        await page.keyboard.press('ArrowUp')
        check(await page.locator('.context-menu .item.active').innerText() === first, 'Visible menu ArrowUp stopped working')
        await page.keyboard.press('Escape')
        check(await page.getByRole('menu').count() === 0, 'Visible menu Escape stopped working')
        visibleMenu = { first, second, arrowDown: true, arrowUp: true, escape: true }
      }
      results.push({ viewport, dimensions, bounds, states, playback, initialAccessibility, accessibility, visibleMenu })
    }
    return { results, consoleErrors, failedResponses }
  } finally {
    page.off('console', onConsole)
    page.off('response', onResponse)
  }
}
