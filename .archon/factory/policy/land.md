# Land policy: FantasyLife

The owner lets the factory merge on its own, so work continues overnight. Ask the owner only when a significant problem is left unfixed.

## A ready change lands without asking when all of these hold

- Both CI jobs (Ubuntu and Windows) pass at the change's head, and it merges cleanly into its landing branch.
- The checks approved it. Every acceptance line of its item, and every decision an operator made on the item, is met.
- Nothing left open breaks one of the PRD's invariants (`PRD.md`, "Invariants") or the rules in `engineering.md`. In particular: the AI never changes the record directly, death is final, facts are never silently lost, the story plan never reaches a player, and no test calls a real AI or needs a key.
- Nothing left open makes the game show the player something the record contradicts in ordinary play, loses or corrupts saved games, moves or flags, or leaves the player stuck with no way to go on.
- It does not change `.github/workflows/`, `.archon/`, `PRD.md` or `direction.md`.

What stays open after landing is fine when it is a note, a limit of the fake game master that a later planned issue covers, or a small wording or tidiness point. Name it in the land gate's result so the owner can read it in the morning.

## Ask the owner when

- any line above does not hold, or
- something left open is a product decision the PRD and `direction.md` do not settle (for example, what the player sees or may do after an event the item did not describe). Say the decision, the options and their cost.

## How

Merge as one squashed commit. After landing, main's CI must pass; when it does not, ask the owner and say which job failed.
