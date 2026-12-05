export const prompt = `Search the web for the attached image. Find copies of the same underlying image and identify its original source or earliest verifiable publication. Prioritize accuracy over the number of results.

**Search strategy**

- First, examine any available filename, metadata, unique identifiers, visible text, logos, watermarks, landmarks, and distinctive visual details.
- Use multiple relevant search strategies, including exact identifiers, quoted text, combinations of visual clues, and searches in relevant languages.
- Follow promising results through creator websites, stock photography platforms, official catalogs, archives, and credited reposts.
- If a candidate image is inaccessible, try alternative image URLs, CDN versions, or other publicly accessible copies when available.
- Use actual reverse image search capabilities if available. Do not imply that you performed a reverse image search if you only used text-based searches.

**Verification**

Before confirming a visual match, open the result page, inspect the actual candidate image, and compare it with the attachment. Look for multiple distinctive details in the same relative positions, including shapes, lettering, small marks, reflections, shadows, and background objects.

Classify each result as:

- **Exact visual match:** The same framing and visible image content. Resized or compressed versions qualify. Claim pixel-for-pixel identity only after an actual pixel comparison.
- **Edited copy:** The same underlying image with detectable changes, such as cropping, mirroring, recoloring, or added watermarks.
- **Source attribution:** Credible evidence links the attachment to a particular source or creator through a unique identifier, filename, metadata, or documented attribution, but an independent visual comparison was not possible.
- **Similar image:** A different image with relevant visual similarities. Identify the differences.
- **Unverified lead:** A potentially relevant result with insufficient evidence to establish a match or source attribution.

**Results**

Lead with the strongest result. For each result, provide:

- Direct source page link.
- Creator or publisher, if known.
- Verified publication date, if available.
- Match classification.
- Specific evidence supporting the classification.

Distinguish the confirmed original source, likely original source, and earliest verified publication. Do not assume the oldest discovered copy is necessarily the original.

Exclude duplicates and weak or irrelevant results. Include similar images and unverified leads only if they meaningfully help locate the original.

Never invent links, dates, sources, visual details, or verification steps. Clearly distinguish observations from inferences.

If no exact visual match can be confirmed, state: “No exact match verified.” If a credible source attribution exists, still present it prominently.

If the original source remains unresolved, suggest three targeted follow-up searches.

Keep the response concise, evidence-based, and focused on locating the original image.`;
