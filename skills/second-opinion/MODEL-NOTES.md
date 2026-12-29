<!-- amicus-shipped-notes: amicus replaces this file on every install and upgrade. Keep your own notes in model-notes.md in the amicus config folder (~/.config/amicus by default). -->
# Model notes

What we measured about named models on councils. One page on purpose. A note counts only for the model ID it names: an alias can move to another model. Reliability numbers come from `amicus council stats`.

## When seats read files (a review in a repository, or `--tools`)

- **`moonshotai/kimi-k3`: do not seat it.** Eight review runs, 2026-12-06, about 60 tool calls a seat: it lost four of eight first attempts and one seat outright, and cost several times the other two seats together. It is strong on briefings that hold all the material (below).
- **`z-ai/glm-5.3`: holds up.** The same eight runs with it in that seat: no lost seat, no timeout, about a third of the total cost, one false claim.
- **Put this in the briefing:** "This is your only turn. Your complete review must be in this response. If you run low on room, stop reading and write it from what you have." Seats have read everything and then ended without a review.

## When the briefing is long

- **`moonshotai/kimi-k3`:** a 21 KB briefing ran clean. Over about 60 KB its first words came after 281 and 324 seconds, at the 300-second limit for a silent seat.
- **`qwen/qwen3.8-27b`: not above about 200 KB.** Two rounds on a 245 KB briefing, 2026-12-07: it spent its whole output on reasoning and wrote no review.
- **`google/gemini-4-hydrogen`:** two rounds on briefings of about 240 KB, December 2026: no lost seat. It was the costliest seat of its bench in the first.

## Design and process documents (three councils on one spec, November 2026)

- **`moonshotai/kimi-k3`:** ranked first or tied first by every judge, with the deepest security findings. Two of its flat claims about how a platform works were wrong.
- **`google/gemini-3.1-pro-preview`: do not seat it.** Ranked last by every other seat in all three. It stated outdated platform facts with high confidence.
- **`z-ai/glm-5.3`:** one of the three. Ranked last, and one hosting-plan claim was wrong.
- **`openai/gpt-6.1-sol-pro` as chair:** clear and well organized all three times, but it let wrong platform claims stand.

## Web research (four task councils, 2026-12-28)

- **`google/gemini-3.5-flash-lite`:** cited 25 pages and opened none. Treat its sources as search results.
- **`openai/gpt-6-luna`, `meta/muse-ember-1.1`, `thinkingmachines/inkling-2-small`:** opened nearly every page they cited.

## Any council

- **Agreement is not proof.** In three councils in a row, a false claim about a platform or a hosting plan was confirmed by every judge. Check such claims, and published figures, against the vendor's own pages, whatever the vote.
- **Free-tier models** share a daily rate limit, so a run can fail halfway. Some need data sharing switched on at openrouter.ai/settings/privacy.
