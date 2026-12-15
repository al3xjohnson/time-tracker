# Clockstitch website accessibility review

Reviewed 14 December 2026 against [WCAG 2.2, levels A and AA](https://www.w3.org/TR/WCAG22/). The scope covers the local [landing page](../site/index.html), including all download and FAQ states, plus the [error page](../site/404.html) and its recovery link. Both themes use the same markup. The installer, desktop application, other websites and deployed GitHub Pages service are outside this review.

**Result.** All 55 current A and AA criteria considered. No outstanding failures found in the tested states. The table records the evidence for each applicable criterion and explains exclusions. It omits obsolete 4.1.1. This is an engineering audit. Browser accessibility trees expose names, roles and states, but only a screen reader test can establish how a particular reader announces them. No formal conformance claim is made.

## Findings and changes

| Priority | Reproduction and effect                                                                                                                                                                                                                                            | Change and verification                                                                                                                                                                                                                                                       |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| High     | At widths up to 740 CSS px the entire navigation disappeared. Zoomed desktop users lost the direct links to How it works and FAQ.                                                                                                                                  | The navigation wraps in reading order. Both links work at 320 px. The desktop Download link survives zoom. See [reflow](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html).                                                                                             |
| High     | At 320 px, doubling the root font left the heading at 40.32 px and the dial labels at about 9.1 px. A horizontal overflow check alone passed.                                                                                                                      | The headline now grows from 40 to 80 px. Text uses relative font sizes, with a wrapping caption in place of the small floating labels when space runs out. See [text resizing](https://www.w3.org/WAI/WCAG22/Understanding/resize-text.html).                                 |
| Medium   | With focus on the timeline link, changing themes hid the focused anchor. Chromium and WebKit returned focus to the body. Firefox could retain a hidden target.                                                                                                     | A single named link updates its destination in place with scripting enabled. Both directions preserved visible focus in all three engines. The full-size action now has visible link text. With scripting disabled, static theme-specific links remain available.             |
| Medium   | The light orange ring reached only 1.51 to 1 against its track at one gradient endpoint. The header download border measured 1.77 in light and 2.66 in dark. Text already conveyed the information, so these were contrast risks rather than independent failures. | Added contrasting edges to both arcs. Strengthened the control border, set explicit focus styles on the error page and used border-drawn disclosure markers under forced colors. See [non-text contrast](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html). |
| Medium   | The screenshot hit area lacked a visible label. Navigation links were short and the open FAQ focus outline came close to the first response line.                                                                                                                  | Added **View full size**, made navigation and footer targets at least 32 px tall, and separated open answers from the outline. Verified pointer, keyboard and touch paths.                                                                                                    |

Mobile download policy is a product decision. Phones, tablets and browsers with scripting disabled get instructions instead of installer links. They retain the main navigation, tour, screenshot, FAQ and help links. Narrow Windows and Mac windows retain the desktop actions. The [website notes](website.md) explain the detection limits.

## Evidence and repeatability

- Run `node tests/site.mjs` after the [local prerequisites](website.md#check-locally). [Platform and content tests](../tests/site.mjs) and the [accessibility checks](../tests/site-accessibility.mjs) exercise the shipped HTML. The [Pages workflow](../.github/workflows/pages.yml) runs them before publication. Tests serve files locally under the expected project URL and never open installers.
- The final Playwright 1.66.0 run covered 27 browser cases. The Chromium suite used axe-core 4.14.1 with the additional target-size rule. It checked collapsed and expanded FAQs, automatic Mac and Windows selection, the manual picker before and after selection, phones and the 404. There were no axe violations or incomplete checks reported. Keyboard tests covered both directions, all seven disclosures, skip and section links, radio choices, visible focus, hit testing, reduced motion and emulated forced colors.
- Supplementary local checks used Chromium 160.0.8195.19, Firefox 162.0 and WebKit 27.2. Both themes were rendered at 25 widths from 320 to 1920 CSS px, including breakpoint neighbors, at five root font sizes from 100% through 200% and with [text spacing overrides](https://www.w3.org/WAI/WCAG22/Understanding/text-spacing.html). No page overflow or collisions of the checked sections were observed. The automated 320 × 256 CSS px viewport models the space available at 400% zoom on 1280 × 1024. These are layout simulations, not physical-device tests.
- Reviewed rendered light and dark pages, the DOM and browser accessibility trees. Verified the exposed platform description, disclosure state, heading order, dial description, timeline name and link purpose. Pointer checks in each engine covered cancelling a press, opening a disclosure, following the image link, tapping FAQ, rotating from 390 × 844 to 844 × 390 and closing the answer.
- Before a formal conformance statement, repeat the reading order, skip link, platform selection, requirements and warning, FAQ state changes and theme switch with VoiceOver and Safari on macOS and iOS, NVDA on Windows and TalkBack on Android. Confirm actual browser zoom and OS high contrast, particularly the native radio state. On a deployed copy, verify custom error routing and the external release destinations separately.

## Contrast

Ratios below use the WCAG relative luminance formula on the authored colors, rounded to two decimals. Borders and arc edges are measured against the adjacent background or unfilled track. Decorative shadows, minor ticks and separators carry no independent information.

| Pair                                  | Light |  Dark |
| ------------------------------------- | ----: | ----: |
| Body text on page                     | 16.49 | 17.18 |
| Secondary text on page                |  6.98 |  9.71 |
| Accent text and focus outline on page |  6.30 |  8.43 |
| Installer label on button             |  6.10 |  8.07 |
| Installer label on hover              |  8.01 | 10.04 |
| Navigation download border            |  3.44 |  4.23 |
| Outer dial edge                       |  5.12 |  4.73 |
| Inner dial edge                       |  4.31 |  6.93 |

## Criterion review

Each result applies to both themes. **Pass** means the tested implementation met the criterion in this review. **N/A** means the triggering content or behavior is absent. Section numbers refer to the [W3C recommendation](https://www.w3.org/TR/WCAG22/).

### Perceivable

| SC     | Level | Result | Evidence                                                                                                                                     |
| ------ | ----- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| 1.1.1  | A     | Pass   | The dial caption explains the 30 minutes within 45. The timeline has alt text and nearby totals. Repeated icons are decorative.              |
| 1.2.1  | A     | N/A    | No audio-only or video-only recording.                                                                                                       |
| 1.2.2  | A     | N/A    | No prerecorded synchronized audio.                                                                                                           |
| 1.2.3  | A     | N/A    | No prerecorded synchronized video.                                                                                                           |
| 1.2.4  | AA    | N/A    | No live broadcast.                                                                                                                           |
| 1.2.5  | AA    | N/A    | No video requiring description.                                                                                                              |
| 1.3.1  | A     | Pass   | Landmarks, one h1, section headings, figure, fieldset, legend, labels and native disclosures expose relationships.                           |
| 1.3.2  | A     | Pass   | The DOM follows the visual sequence from navigation to footer at desktop and stacked widths.                                                 |
| 1.3.3  | A     | Pass   | Instructions use names such as Add time and Adjust times. No step depends solely on position, shape or color.                                |
| 1.3.4  | AA    | Pass   | No orientation lock. Navigation and expanded questions survive rotation.                                                                     |
| 1.3.5  | AA    | N/A    | No request for personal information. The chooser asks which installer to use.                                                                |
| 1.4.1  | A     | Pass   | Links in prose are underlined. Text, markers and native checked states make color unnecessary.                                               |
| 1.4.2  | A     | N/A    | No sound.                                                                                                                                    |
| 1.4.3  | AA    | Pass   | Checked normal, secondary, link, button, hover, dial and error-page text. See contrast results above.                                        |
| 1.4.4  | AA    | Pass   | Headings and copy scale with the root font. Controls and explanations remain available through 200%.                                         |
| 1.4.5  | AA    | Pass   | Marketing and instructions are HTML. The product screenshot demonstrates its UI. The illustration has an equivalent text caption.            |
| 1.4.10 | AA    | Pass   | At 320 CSS px the layout stacks and navigation wraps. Both pages scroll in one direction.                                                    |
| 1.4.11 | AA    | Pass   | Focus indicators, disclosure markers and dial edges have distinguishable boundaries. The native radio has a label and visible checked state. |
| 1.4.12 | AA    | Pass   | Combined 1.5 line height, 2em paragraph spacing, 0.12em letter and 0.16em word spacing do not truncate content.                              |
| 1.4.13 | AA    | N/A    | Hover and focus reveal no additional popup content. The skip link itself becomes visible.                                                    |

### Operable

| SC     | Level | Result | Evidence                                                                                                                                                                                                                               |
| ------ | ----- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2.1.1  | A     | Pass   | Tab, Shift+Tab, Enter, Space and arrow keys operate navigation, links, radios and disclosures.                                                                                                                                         |
| 2.1.2  | A     | Pass   | The complete focus walk works forward and backward with answers open.                                                                                                                                                                  |
| 2.1.4  | A     | N/A    | No page shortcuts. The FAQ documents shortcuts in the app.                                                                                                                                                                             |
| 2.2.1  | A     | N/A    | No session deadline or timed interaction.                                                                                                                                                                                              |
| 2.2.2  | A     | N/A    | No auto-running clock, carousel or updating region. Reduced motion disables transitions and smooth scrolling.                                                                                                                          |
| 2.3.1  | A     | Pass   | No flashing content.                                                                                                                                                                                                                   |
| 2.4.1  | A     | Pass   | The first Tab reveals a skip link. Enter moves focus to main and the next Tab reaches the first available content link.                                                                                                                |
| 2.4.2  | A     | Pass   | Titles distinguish the tracker page and missing-page recovery.                                                                                                                                                                         |
| 2.4.3  | A     | Pass   | Focus follows source order. Section links land at their named target. The picker reveals one following installer. Theme switches preserve the active screenshot link with scripting.                                                   |
| 2.4.4  | A     | Pass   | Links name the destination, platform, checksum or action. The full-size link identifies the timeline.                                                                                                                                  |
| 2.4.5  | AA    | N/A    | One content page. The error response is a recovery path with a home link.                                                                                                                                                              |
| 2.4.6  | AA    | Pass   | Section names, FAQ questions and the chooser legend describe their content or purpose.                                                                                                                                                 |
| 2.4.7  | AA    | Pass   | Visible focus outlines were checked for every Tab stop, including in forced colors.                                                                                                                                                    |
| 2.4.11 | AA    | Pass   | No sticky overlay. The keyboard walk hit-tests visible fragments of each focused control. See [focus visibility](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html).                                         |
| 2.5.1  | A     | Pass   | All actions use a single pointer with no prescribed path.                                                                                                                                                                              |
| 2.5.2  | A     | Pass   | Native activation on release. Moving away before releasing a FAQ press cancelled the action.                                                                                                                                           |
| 2.5.3  | A     | Pass   | Visible labels are part of accessible names, including the full-size link, radios and platform-specific downloads.                                                                                                                     |
| 2.5.4  | A     | N/A    | No motion or sensor input.                                                                                                                                                                                                             |
| 2.5.7  | AA    | N/A    | No drag operation on the site.                                                                                                                                                                                                         |
| 2.5.8  | AA    | Pass   | Navigation targets are at least 32 px tall. Radio labels have a 44 px minimum height. Checked other targets with axe, accounting for [inline links and spacing](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html). |

### Understandable

| SC    | Level | Result | Evidence                                                                                                                   |
| ----- | ----- | ------ | -------------------------------------------------------------------------------------------------------------------------- |
| 3.1.1 | A     | Pass   | Both documents declare English.                                                                                            |
| 3.1.2 | AA    | N/A    | No passages in another language.                                                                                           |
| 3.2.1 | A     | Pass   | Focusing a link or control never activates it.                                                                             |
| 3.2.2 | A     | Pass   | Choosing a system changes the available link and explanatory text in place. It never starts a download or moves focus.     |
| 3.2.3 | AA    | N/A    | No repeated navigation set across content pages. The error page offers one return link.                                    |
| 3.2.4 | AA    | Pass   | Wordmarks link to the top. Matching download labels select the same file. Disclosure behavior is consistent.               |
| 3.2.6 | A     | N/A    | Help mechanisms do not repeat across multiple pages. On the landing page the guide and bug link retain their footer order. |
| 3.3.1 | A     | N/A    | No user input that can produce validation errors.                                                                          |
| 3.3.2 | A     | Pass   | The only input group has a visible question and two individually labeled choices.                                          |
| 3.3.3 | AA    | N/A    | No invalid entries or error suggestions.                                                                                   |
| 3.3.4 | AA    | N/A    | No commitments, stored user data modifications or test submissions.                                                        |
| 3.3.7 | A     | N/A    | No multi-step entry process.                                                                                               |
| 3.3.8 | AA    | N/A    | No authentication.                                                                                                         |

### Robust

| SC    | Level | Result | Evidence                                                                                                                                                                                                                                                       |
| ----- | ----- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 4.1.2 | A     | Pass   | Browser trees expose a named group, radio names and state, disclosure names and expansion, link names and installer descriptions including the relevant warning.                                                                                               |
| 4.1.3 | AA    | N/A    | No asynchronous status, progress, success or error message. A radio changes the available controls. The new link carries its requirements and warning by description. See [status messages](https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html). |
