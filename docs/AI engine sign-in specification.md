# Sign-in recovery for AI image search

When Claude, Gemini, or Perplexity requires sign-in during an image search, show the blocked engine and the next step beside the selected image. Each engine can continue independently. This applies to the Chrome extension on the Umami branch.

## Enabling an engine

In Settings, an unchecked Claude, Gemini, or Perplexity row says **Sign in to enable**. Selecting it opens the provider in the same Chrome profile. The checkbox stays off until the provider shows a signed-in account. Confirmation enables the engine automatically and returns the user to Settings if the provider tab is still active. Closing the verification tab leaves the engine off. Undoing a disable uses the same check.

On upgrade, users verify previously enabled gated engines once. Subsequent searches check the account again before changing a draft or uploading the selected image. The side panel recovery below handles sessions that expire after activation.

## Side panel

Show **Sign in to search** directly below the existing engine picker when at least one selected engine confirms that sign-in is required. Add one row per blocked engine, in the selected order. Each row has the engine name on the left and one action on the right. Use the existing system font, light and dark theme colors, subtle dividers, and lavender link style. Give each action an accessible name that includes the engine, such as **Open Claude** or **Retry · Claude**.

1. If the active tab is already on the provider’s site or sign-in page, show **Retry** and the hint **Sign in on this page, then retry.** The action updates when the active tab changes or navigates.
2. From another tab, show **Open** with the provider’s name. Focus the engine’s existing sign-in tab or open its official site in the same Chrome profile if that tab is gone.
3. **Retry** starts a fresh attempt for that engine using the current image selection. For a multi-image search, retry only the images whose attempts stopped at sign-in. Disable the row action while the attempt is in flight.
4. If the provider confirms submission, remove the resolved row. If it still requires sign-in, show the appropriate action for the active tab. Once all sign-in rows resolve, the section disappears. Other engines continue in their own tabs and their progress is visible there.

Keep the image preview in place while the user switches to a provider tab and back. During sign-in recovery, the actionable rows replace routine tab-opening and success messages. Announce new blockers and changes to row actions to assistive technology. After a focused row disappears, move focus to the next available action or **New search**. Localize the heading, hint, and accessible action labels through the existing locale catalogs.

For searches started from the right-click menu, use the existing browser notification to name the provider and tell the user to sign in in the opened tab, then repeat the right-click search for that engine. Reserve the inline retry flow for searches started from the side panel, where the extension already has the selected image.

## Detection and retry

- Set the sign-in state from a recognized provider login redirect, sign-in screen, or upload sign-in prompt. A slow page, an unexpected redirect, or a missing control follows the existing failure path. A plan or upload limit keeps its own message, even if a different engine in the same batch needs sign-in.
- Check for sign-in before changing a draft or handing the image to the upload control when the provider exposes the signal early. If the provider first shows sign-in during attachment handling, stop as soon as the prompt appears. Show retry only for attempts known to have stopped before submission. For an uncertain submission, use the existing failure message and direct the user to check the result tab.
- Tie each outcome to its originating panel search, engine, image, and attempt. Accept outcomes that arrive before the tab-opening response. Acknowledgment that a tab opened leaves any confirmed sign-in state in place. One **Retry** click can launch one attempt per eligible image for that engine. Duplicate messages, double clicks, and tab reloads cannot send the same attempt twice. The user's retry click authorizes submission after sign-in.
- Keep retry data with the active panel search. **New search** discards it and ignores late outcomes from the old search. If the panel’s image selection is no longer available, ask the user to select the image again. Normal tab switching keeps the retry available.
- Use the provider’s native sign-in and the existing search and failure tracking. Each retry that opens a new search counts as a search under the current Umami settings. Preserve the existing access failure stage for a confirmed sign-in block. Keep credentials, image contents, source URLs, and prompts out of telemetry.

## Stress test and acceptance criteria

| Scenario | Expected behavior |
|---|---|
| Claude opens a login page, Gemini shows a sign-in screen, or Perplexity shows a sign-in prompt during upload | Each confirmed signal creates one row for that provider. No prompt is submitted in the blocked attempt. |
| All four AI engines are selected and ChatGPT submits | Only Claude, Gemini, and Perplexity appear in the sign-in list. ChatGPT runs in its tab. |
| The user signs in to Gemini first | Retrying Gemini uses the original image, submits once, and removes only the Gemini row. The others can wait. |
| The user switches between a blocked provider and another tab | Show **Retry** on the provider tab and **Open** with the provider’s name elsewhere. |
| Sign-in is canceled, expires, or was completed in another profile | A retry that still encounters sign-in shows recovery again. The user can retry in the original profile. |
| The login tab is closed and the user clicks **Open** again | Open the provider’s official site. The current image is still available in the panel. |
| An engine reports sign-in before the panel receives the number of opened tabs | The sign-in row appears and stays actionable after the launch response arrives. |
| One of several images already submitted before another image hit a sign-in prompt | Retry only the blocked images for that provider. Existing conversations are never duplicated. |
| A user double-clicks **Retry**, reloads a provider tab, or starts a new image search while an old result is arriving | Create at most one attempt per eligible image for the click. A late outcome cannot change the new search. |
| The provider denies the upload or times out after Send | Use the applicable limit or submission message. An uncertain submission never enters the sign-in queue. |
| Search starts from the right-click menu or the user loses the panel’s image selection | The right-click notification names the engine and next step. A panel retry with a missing image asks for a fresh selection. |
| The user navigates by keyboard or uses a long translation on a narrow panel | Actions remain legible and keyboard reachable at 320 pixels. A screen reader announces the provider and next action. Check both themes. |

Use local provider fixtures to reproduce the timing and multi-image cases. Before release, verify one signed-out to signed-in recovery for each provider in the unpacked Chrome build with a test image.
